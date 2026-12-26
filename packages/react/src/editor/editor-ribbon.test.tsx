import { act, type ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { JSDOM } from 'jsdom'
import type {
  DocumentImportedComment,
  DocumentModelWire,
} from '@scribo/contracts'
import { emptyEditorState, emptyFormatDrafts } from '@scribo/core'

const model: DocumentModelWire = {
  version: 1,
  stories: [
    {
      partName: 'word/document.xml',
      kind: 'document',
      paragraphs: ['p1'].map((id) => ({
        id,
        runs: [
          {
            id: `${id}-run`,
            text: 'Synthetic clause text.',
            preservedXmlFragments: [],
          },
        ],
        preservedXmlFragments: [],
      })),
      preservedXmlFragments: [],
      fields: [],
      unanchoredFieldParagraphIds: [],
    },
  ],
  styles: [],
  numbering: [],
  relationships: [],
  preservedXmlFragments: [],
  changes: [],
  comments: [],
  trackRevisions: false,
  markings: {
    documentKind: null,
    draft: false,
    privileged: false,
    withoutPrejudice: false,
  },
}

const dom = new JSDOM('<!doctype html><body></body>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
})
const win = dom.window

type ResizeEntry = { target: Element; contentRect: { width: number } }
type ResizeCallback = (entries: readonly ResizeEntry[]) => void
const resizeObservers = new Set<{
  callback: ResizeCallback
  targets: Set<Element>
}>()

class TestResizeObserver {
  readonly callback: ResizeCallback
  readonly targets = new Set<Element>()
  constructor(callback: ResizeCallback) {
    this.callback = callback
    resizeObservers.add(this)
  }
  observe(target: Element) {
    this.targets.add(target)
  }
  unobserve(target: Element) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
    resizeObservers.delete(this)
  }
}

function setRibbonWidth(width: number) {
  act(() => {
    for (const observer of resizeObservers) {
      const targets = [...observer.targets].filter(
        (target) =>
          target.isConnected && target.classList.contains('scribo-ribbon'),
      )
      if (targets.length === 0) continue
      observer.callback(
        targets.map(
          (target) =>
            ({
              target,
              contentRect: { width },
            }) as unknown as ResizeObserverEntry,
        ),
      )
    }
  })
}

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  window: win,
  document: win.document,
  navigator: win.navigator,
  Node: win.Node,
  Text: win.Text,
  Range: win.Range,
  Element: win.Element,
  HTMLElement: win.HTMLElement,
  HTMLButtonElement: win.HTMLButtonElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement,
  MutationObserver: win.MutationObserver,
  ResizeObserver: TestResizeObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
})
const { createRoot } = await import('react-dom/client')
const { ScriboEditor } = await import('./scribo-editor')
const { useComments } = await import('./use-comments')

let root: Root

beforeEach(() => {
  const host = document.createElement('div')
  document.body.replaceChildren(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
})

function render(content: ReactNode) {
  act(() => root.render(content))
}

function renderAtWidth(width: number, content: ReactNode) {
  render(content)
  setRibbonWidth(width)
}

function find<T extends Element = HTMLElement>(
  selector: string,
  within: ParentNode = document,
) {
  const element = within.querySelector<T>(selector)
  if (!element) throw new Error(`missing ${selector}`)
  return element
}

function click(target: Element) {
  act(() => {
    target.dispatchEvent(
      new win.MouseEvent('pointerdown', { bubbles: true, cancelable: true }),
    )
    target.dispatchEvent(
      new win.MouseEvent('click', { bubbles: true, cancelable: true }),
    )
  })
}

function key(target: Element, name: string) {
  act(() => {
    target.dispatchEvent(
      new win.KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
}

function keyClick(target: Element, name: string, init: KeyboardEventInit = {}) {
  act(() => {
    target.dispatchEvent(
      new win.KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    )
  })
}

describe('ribbon tabs and actions', () => {
  it('keeps File as a tab and every command in the ribbon row', () => {
    render(
      <ScriboEditor
        model={model}
        title="Synthetic draft"
        versionLabel="v3"
        onSave={() => {}}
        onToggleSidePanel={() => {}}
      />,
    )
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')]
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'File',
      'Edit',
      'Insert',
      'Format',
      'Review',
      'View',
    ])
    const actions = find('.scribo-ribbon-actions')
    expect(actions.querySelector('.scribo-version-pill')?.textContent).toBe(
      'v3',
    )
    for (const label of ['Save', 'Undo', 'Redo', 'Hide panel']) {
      expect(actions.querySelector(`[aria-label="${label}"]`)).not.toBeNull()
    }
    expect(actions.querySelector('[aria-label="All commands"]')).toBeNull()
  })

  it('puts save, undo and redo first in File on a phone', () => {
    let saves = 0
    const editor = (canSave: boolean) => (
      <ScriboEditor
        model={model}
        canSave={canSave}
        onSave={() => {
          saves += 1
        }}
      />
    )
    renderAtWidth(390, editor(false))
    click(find('[role=tab]'))
    const labels = () =>
      [
        ...find('[role=tabpanel]').querySelectorAll<HTMLButtonElement>(
          'button',
        ),
      ].map((button) => button.getAttribute('aria-label'))
    const inPanel = (label: string) =>
      find<HTMLButtonElement>(`[role=tabpanel] [aria-label="${label}"]`)
    expect(labels().slice(0, 3)).toEqual(['Save', 'Undo', 'Redo'])
    for (const label of ['Save', 'Undo', 'Redo']) {
      const desktop = find<HTMLButtonElement>(
        `.scribo-ribbon-actions [aria-label="${label}"]`,
      )
      expect(inPanel(label).outerHTML).toBe(desktop.outerHTML)
      expect(inPanel(label).disabled).toBe(true)
    }
    render(editor(true))
    click(inPanel('Save'))
    expect(saves).toBe(1)
    setRibbonWidth(1440)
    expect(labels()).not.toContain('Save')
  })

  it('marks File on a phone only while changes are unsaved', () => {
    const editor = (unsaved: boolean) => (
      <ScriboEditor model={model} unsaved={unsaved} />
    )
    const marked = () =>
      [...document.querySelectorAll('[role=tab]')]
        .map((tab) => tab.textContent)
        .filter((name) => name?.includes('unsaved'))
    renderAtWidth(390, editor(true))
    expect(marked()).toEqual(['File, unsaved changes'])
    render(editor(false))
    expect(marked()).toEqual([])
    render(editor(true))
    setRibbonWidth(1440)
    expect(marked()).toEqual([])
  })

  it('hits Format rather than Save when the Format tab is used', () => {
    let saves = 0
    render(
      <ScriboEditor
        model={model}
        title="Synthetic draft"
        versionLabel="v3"
        onSave={() => {
          saves += 1
        }}
      />,
    )
    const format = [
      ...document.querySelectorAll<HTMLButtonElement>('[role=tab]'),
    ].find((tab) => tab.textContent === 'Format')
    expect(format).toBeDefined()
    expect(format?.getAttribute('aria-selected')).toBe('true')
    // Switch away and back by pointer, as a tap on the Format tab does.
    click(find('[role=tab]', document))
    click(format!)
    expect(format?.getAttribute('aria-selected')).toBe('true')
    const panel = find('[role=tabpanel]')
    expect(panel.getAttribute('aria-labelledby')).toBe(format!.id)
    expect(
      document.querySelector('.scribo-ribbon-actions [aria-label="Save"]'),
    ).not.toBeNull()
    expect(saves).toBe(0)
  })

  it('reaches every tab with the arrow keys', () => {
    render(<ScriboEditor model={model} title="Synthetic draft" />)
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')]
    const format = tabs[3]
    act(() => format?.focus())
    key(format!, 'ArrowRight')
    expect(tabs[4]?.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tabs[4])
    key(tabs[4]!, 'End')
    expect(tabs[5]?.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tabs[5])
    key(tabs[5]!, 'Home')
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tabs[0])
  })

  for (const width of [320, 390, 520]) {
    it(`orders actions, tabs and the open tab tools in the DOM at ${width}px`, () => {
      renderAtWidth(
        width,
        <ScriboEditor
          model={model}
          title="Synthetic draft"
          versionLabel="v3"
          onSave={() => {}}
          onToggleSidePanel={() => {}}
        />,
      )
      expect(win.innerWidth).toBeGreaterThan(700)
      const ribbon = find('.scribo-ribbon')
      expect(ribbon.getAttribute('data-ribbon-narrow')).toBe('true')
      const [actions, tabs, panel] = [...ribbon.children]
      expect(actions?.classList.contains('scribo-ribbon-actions')).toBe(true)
      expect(tabs?.classList.contains('scribo-ribbon-tabs')).toBe(true)
      expect(panel?.classList.contains('scribo-ribbon-panel-row')).toBe(true)
      expect(
        actions!.compareDocumentPosition(tabs!) &
          win.Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(
        tabs!.compareDocumentPosition(panel!) &
          win.Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()

      const focusable = [
        ...ribbon.querySelectorAll<HTMLElement>('button, select'),
      ]
        .filter((element) => {
          const button = element as HTMLButtonElement
          return (
            !button.disabled &&
            (element.tabIndex ?? 0) >= 0 &&
            !element.closest('.scribo-ribbon-actions')
          )
        })
        .map((element) =>
          element.getAttribute('role') === 'tab'
            ? element.textContent?.trim()
            : element.getAttribute('aria-label'),
        )
      expect(focusable[0]).toBe('Format')
      expect(focusable.slice(1)).toContain('Font family')
      expect(
        focusable.some((label) =>
          ['Save', 'Hide panel', 'All commands'].includes(label ?? ''),
        ),
      ).toBe(false)
      expect(ribbon.querySelector('[aria-label="All commands"]')).toBeNull()

      const insert = [
        ...ribbon.querySelectorAll<HTMLButtonElement>('[role=tab]'),
      ].find((tab) => tab.textContent === 'Insert')
      expect(insert).toBeDefined()
      click(insert!)
      expect(find('[role=tabpanel]').getAttribute('aria-labelledby')).toBe(
        insert!.id,
      )
      const childrenAfterClick = [...ribbon.children]
      expect(childrenAfterClick[0]).toBe(actions)
      expect(childrenAfterClick[1]).toBe(tabs)
      expect(childrenAfterClick[2]).toBe(panel)
    })
  }

  it('keeps focus on Save and the selected tab when crossing 560px', () => {
    render(
      <ScriboEditor
        model={model}
        title="Synthetic draft"
        versionLabel="v3"
        onSave={() => {}}
        onToggleSidePanel={() => {}}
      />,
    )
    setRibbonWidth(800)
    const saveWide = find('[aria-label="Save"]')
    act(() => saveWide.focus())
    expect(document.activeElement).toBe(saveWide)

    setRibbonWidth(500)
    const saveNarrow = find('[aria-label="Save"]')
    expect(document.activeElement).toBe(saveNarrow)
    setRibbonWidth(800)
    expect(document.activeElement).toBe(find('[aria-label="Save"]'))

    const formatWide = find('#ribbon-tab-format')
    act(() => formatWide.focus())
    setRibbonWidth(500)
    expect(document.activeElement?.id).toBe('ribbon-tab-format')
    setRibbonWidth(800)
    expect(document.activeElement?.id).toBe('ribbon-tab-format')

    key(document.activeElement!, 'ArrowRight')
    expect(document.activeElement?.id).toBe('ribbon-tab-review')
    setRibbonWidth(500)
    expect(document.activeElement?.id).toBe('ribbon-tab-review')
    expect(find('#ribbon-tab-review').getAttribute('aria-selected')).toBe(
      'true',
    )
    setRibbonWidth(800)
    expect(document.activeElement?.id).toBe('ribbon-tab-review')
  })

  it('keeps the wide row and reorders in the DOM when the pane crosses 560px', () => {
    render(
      <ScriboEditor
        model={model}
        title="Synthetic draft"
        versionLabel="v3"
        onSave={() => {}}
      />,
    )
    const ribbon = find('.scribo-ribbon')
    expect(ribbon.getAttribute('data-ribbon-narrow')).toBeNull()
    const wideChildren = [...ribbon.children]
    expect(wideChildren[0]?.classList.contains('scribo-ribbon-tabs-row')).toBe(
      true,
    )
    expect(
      [...wideChildren[0]!.children].map((child) =>
        child.classList.contains('scribo-ribbon-tabs') ? 'tabs' : 'actions',
      ),
    ).toEqual(['tabs', 'actions'])

    setRibbonWidth(500)
    expect(ribbon.getAttribute('data-ribbon-narrow')).toBe('true')
    expect(
      [...ribbon.children].slice(0, 2).map((child) => child.className),
    ).toEqual([
      expect.stringContaining('scribo-ribbon-actions'),
      expect.stringContaining('scribo-ribbon-tabs'),
    ])

    setRibbonWidth(1440)
    expect(ribbon.getAttribute('data-ribbon-narrow')).toBeNull()
    expect(
      [...ribbon.children][0]?.classList.contains('scribo-ribbon-tabs-row'),
    ).toBe(true)
  })
})

const changedModel: DocumentModelWire = {
  ...model,
  stories: [
    {
      ...model.stories[0]!,
      paragraphs: [
        {
          id: 'p1',
          runs: [
            { id: 'r1', text: 'Pay in ', preservedXmlFragments: [] },
            { id: 'r2', text: ' days.', preservedXmlFragments: [] },
          ],
          preservedXmlFragments: [],
        },
        {
          id: 'p2',
          runs: [{ id: 'r3', text: 'Second.', preservedXmlFragments: [] }],
          preservedXmlFragments: [],
        },
      ],
    },
  ],
  changes: [
    {
      id: 'change-del',
      ooxmlId: '0',
      author: 'Sam Example',
      date: '2026-12-24T15:40:00.000Z',
      storyPartName: 'word/document.xml',
      paragraphId: 'p1',
      text: '30',
      kind: 'delete',
      elementName: 'del',
      inlinePosition: {
        beforeRunId: 'r2',
        segments: [{ text: '30', deleted: true, author: 'Sam Example' }],
      },
    },
    {
      id: 'change-ins',
      ooxmlId: '1',
      author: 'Sam Example',
      date: '2026-12-24T15:40:00.000Z',
      storyPartName: 'word/document.xml',
      paragraphId: 'p1',
      text: '60',
      kind: 'insert',
      elementName: 'ins',
      inlinePosition: {
        beforeRunId: 'r2',
        segments: [{ text: '60', deleted: false, author: 'Sam Example' }],
      },
    },
  ],
}

describe('host review controls', () => {
  it('renders the host review tools in the Review tab without an overflow menu', () => {
    render(
      <ScriboEditor
        model={model}
        reviewTools={[
          <button type="button">Show changes</button>,
          <button type="button">Add comment</button>,
        ]}
      />,
    )
    click(find('#ribbon-tab-review'))
    const panel = find('#ribbon-panel-review')
    expect(panel.textContent).toBe('Show changesAdd comment')
    expect(document.querySelector('[data-ribbon-more]')).toBeNull()
    setRibbonWidth(360)
    expect(document.querySelector('[data-ribbon-more]')).toBeNull()
    expect(panel.textContent).toBe('Show changesAdd comment')
  })

  it('starts in the web layout when the host asks for it', () => {
    render(
      <ScriboEditor model={model} title="Synthetic draft" initialView="web" />,
    )
    expect(find('.scribo-status-flag').textContent).toBe('Web layout')
  })

  it('insets the web layout page and places the caret inside it on click', async () => {
    const seen: (import('./editor-selection').EditorSelection | null)[] = []
    render(
      <ScriboEditor
        model={model}
        title="Synthetic draft"
        initialView="web"
        onSelectionChange={(selection) => seen.push(selection)}
      />,
    )
    const body = find('[aria-label="Document body"]')
    expect(body.style.marginLeft).toBe('18px')
    expect(body.style.marginTop).toBe('18px')
    expect(body.style.width).toBe('312px')
    const line = find('[data-paragraph-id="p1"] [data-line-from]')
    const textNode = (parent: Node): Text | undefined => {
      if (parent.nodeType === 3) return parent as Text
      for (const child of parent.childNodes) {
        const found = textNode(child)
        if (found) return found
      }
      return undefined
    }
    const node = textNode(line)
    if (!node) throw new Error('Missing painted text')
    const doc = document as Document & {
      caretRangeFromPoint?: ((x: number, y: number) => Range | null) | undefined
    }
    const original = doc.caretRangeFromPoint
    doc.caretRangeFromPoint = () =>
      ({ startContainer: node, startOffset: 3 }) as unknown as Range
    try {
      act(() => {
        find('[data-paragraph-id="p1"]').dispatchEvent(
          new win.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            clientX: 60,
            clientY: 80,
          }),
        )
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(seen.at(-1)?.caret).toEqual({ paragraphId: 'p1', offset: 3 })
    } finally {
      if (original) doc.caretRangeFromPoint = original
      else Reflect.deleteProperty(document, 'caretRangeFromPoint')
    }
  })

  it('keeps the page centred and the same size when the desk has a scrollbar', () => {
    const deskWith = (scrollbarWidth: number) => {
      const isDesk = (element: HTMLElement) =>
        element.hasAttribute('data-document-desk')
      const prototype = win.HTMLElement.prototype as unknown as HTMLElement
      const widths = {
        offsetWidth: 700,
        clientWidth: 700 - scrollbarWidth,
      }
      for (const [name, width] of Object.entries(widths)) {
        Object.defineProperty(prototype, name, {
          configurable: true,
          get(this: HTMLElement) {
            return isDesk(this) ? width : 0
          },
        })
      }
      try {
        render(
          <ScriboEditor
            key={scrollbarWidth}
            model={model}
            title="Synthetic draft"
          />,
        )
        const padded = find('[data-document-desk] > div')
        return {
          left: Number.parseFloat(padded.style.paddingLeft),
          right: Number.parseFloat(padded.style.paddingRight) + scrollbarWidth,
          zoom: find('[data-page-zoom]').getAttribute('data-page-zoom'),
        }
      } finally {
        Reflect.deleteProperty(prototype, 'offsetWidth')
        Reflect.deleteProperty(prototype, 'clientWidth')
      }
    }
    const hidden = deskWith(0)
    expect(hidden.left).toBe(24)
    expect(hidden.right).toBe(24)
    expect(Number(hidden.zoom)).toBeLessThan(100)
    expect(deskWith(14)).toEqual(hidden)
  })

  it('keeps rulers off until View turns them on', () => {
    render(<ScriboEditor model={model} title="Synthetic draft" />)
    expect(document.querySelector('[data-document-ruler]')).toBeNull()
    const view = [
      ...document.querySelectorAll<HTMLButtonElement>('[role=tab]'),
    ].find((tab) => tab.textContent === 'View')
    if (!view) throw new Error('Missing View tab')
    click(view)
    click(find('[aria-label="Ruler"]'))
    expect(document.querySelector('[data-document-ruler]')).not.toBeNull()
  })

  it('opens the command palette with Ctrl+K on other platforms and Meta+K on a Mac', () => {
    render(<ScriboEditor model={model} title="Synthetic draft" />)
    expect(document.querySelector('[aria-label="All commands"]')).toBeNull()
    const editor = find('[data-scribo-editor]')
    keyClick(editor, 'k', { ctrlKey: true })
    expect(document.querySelector('.scribo-dialog--palette')).not.toBeNull()
    act(() => {
      const escape = new win.KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
      document.dispatchEvent(escape)
    })
    const original = Object.getOwnPropertyDescriptor(
      win.navigator,
      'userAgentData',
    )
    Object.defineProperty(win.navigator, 'userAgentData', {
      configurable: true,
      value: { platform: 'macOS' },
    })
    try {
      keyClick(editor, 'k', { metaKey: true })
      expect(document.querySelector('.scribo-dialog--palette')).not.toBeNull()
    } finally {
      if (original)
        Object.defineProperty(win.navigator, 'userAgentData', original)
      else delete (win.navigator as { userAgentData?: unknown }).userAgentData
    }
  })

  it('marks the host changes as active and reports a chosen inline change to the host', () => {
    const chosen: string[] = []
    render(
      <ScriboEditor
        model={changedModel}
        activeChangeIds={['change-del', 'change-ins']}
        onSelectChange={(id) => chosen.push(id)}
      />,
    )
    const spans = [
      ...document.querySelectorAll<HTMLElement>('[data-inline-change]'),
    ]
    expect(spans.map((span) => span.getAttribute('aria-current'))).toEqual([
      'true',
      'true',
    ])
    click(find('[data-inline-change="change-del"]'))
    expect(chosen).toEqual(['change-del'])
    expect(document.querySelector('[aria-label="Side panel"]')).toBeNull()
  })

  it('shows the host review counts in the status bar', () => {
    render(
      <ScriboEditor
        model={changedModel}
        reviewCounts={{ changes: 3, comments: 2 }}
      />,
    )
    expect(find('.scribo-status-item--changes').textContent).toBe('3 changes')
    expect(find('.scribo-status-item--comments').textContent).toBe('2 comments')
  })

  it('opens the host review from the status-bar counts', () => {
    const opened: string[] = []
    render(
      <ScriboEditor
        model={changedModel}
        reviewCounts={{ changes: 6, comments: 2 }}
        onOpenReview={(kind) => opened.push(kind)}
      />,
    )
    const counts = [
      ...find('.scribo-status-bar').querySelectorAll<HTMLButtonElement>(
        'button',
      ),
    ]
    expect(counts.map((count) => count.textContent)).toEqual([
      '6 changes',
      '2 comments',
    ])
    counts.forEach(click)
    expect(opened).toEqual(['change', 'comment'])
  })

  it('keeps the status-bar counts as text without a host review', () => {
    render(<ScriboEditor model={changedModel} />)
    expect(find('.scribo-status-bar').querySelector('button')).toBeNull()
  })

  it('reveals a selection that spans paragraphs', () => {
    let handle: import('./editor-selection').ScriboEditorHandle | null = null
    const seen: (import('./editor-selection').EditorSelection | null)[] = []
    render(
      <ScriboEditor
        model={changedModel}
        ref={(node) => {
          handle = node
        }}
        onSelectionChange={(selection) => {
          seen.push(selection)
        }}
      />,
    )
    act(() => {
      expect(
        handle?.reveal({
          paragraphId: 'p1',
          from: 1,
          to: 3,
          endParagraphId: 'p2',
          endOffset: 2,
        }),
      ).toBe(true)
    })
    expect(seen.at(-1)?.ranges).toHaveLength(2)
    expect(seen.at(-1)?.text).toBe('ay in  days.\nSe')
  })
})

function ExternalCommentsProbe({
  comments,
  activeCommentId,
}: {
  comments: DocumentImportedComment[]
  activeCommentId?: string
}) {
  const marks = useComments({
    model,
    editorState: emptyEditorState(),
    formatDrafts: emptyFormatDrafts,
    workingCopy: undefined,
    readOnly: true,
    author: 'Sam Example',
    trackChanges: false,
    caret: null,
    chosen: [],
    onStaged: () => undefined,
    onNotice: () => undefined,
    onOpen: () => undefined,
    externalComments: comments,
    activeCommentId,
  }).marks
  return <pre data-marks>{JSON.stringify(marks)}</pre>
}

const externalComment: DocumentImportedComment = {
  id: 'comment-1',
  ooxmlId: null,
  author: 'Alex Example',
  createdAt: '2026-01-01T00:00:00Z',
  body: 'Check this wording',
  bodyTruncated: false,
  paraId: 'p1',
  anchor: { paragraphId: 'p1', startOffset: 0, endOffset: 8 },
  resolved: false,
  parentId: null,
}

describe('external comment marks', () => {
  it('marks open host comments and marks the chosen one active', () => {
    render(
      <ExternalCommentsProbe
        comments={[
          externalComment,
          {
            ...externalComment,
            id: 'comment-resolved',
            anchor: { paragraphId: 'p1', startOffset: 8, endOffset: 15 },
            resolved: true,
          },
        ]}
      />,
    )
    const marks = JSON.parse(find('[data-marks]').textContent ?? '[]') as {
      id: string
      active: boolean
    }[]
    expect(marks.map((mark) => [mark.id, mark.active])).toEqual([
      ['comment-1', false],
    ])
    render(
      <ExternalCommentsProbe
        comments={[externalComment]}
        activeCommentId="comment-1"
      />,
    )
    expect(
      JSON.parse(find('[data-marks]').textContent ?? '[]').map(
        (mark: { id: string; active: boolean }) => [mark.id, mark.active],
      ),
    ).toEqual([['comment-1', true]])
  })
})
