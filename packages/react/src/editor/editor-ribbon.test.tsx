import { act, type ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { JSDOM } from 'jsdom'
import type { DocumentModelWire } from '@scribo/contracts'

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
    for (const label of [
      'Save',
      'Undo',
      'Redo',
      'Hide panel',
      'All commands',
    ]) {
      expect(actions.querySelector(`[aria-label="${label}"]`)).not.toBeNull()
    }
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

  for (const width of [320, 390, 600]) {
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
      // The viewport is still wider than 700px; only the editor pane is narrow.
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
          return !button.disabled && (element.tabIndex ?? 0) >= 0
        })
        .map((element) =>
          element.getAttribute('role') === 'tab'
            ? element.textContent?.trim()
            : element.getAttribute('aria-label'),
        )
      expect(focusable.slice(0, 3)).toEqual([
        'Save',
        'Hide panel',
        'All commands',
      ])
      expect(focusable[3]).toBe('Format')
      expect(focusable.slice(4)).toContain('Font family')
      expect(
        focusable
          .slice(4)
          .some((label) =>
            ['Save', 'Hide panel', 'All commands'].includes(label ?? ''),
          ),
      ).toBe(false)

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

  it('keeps focus on Save and the selected tab when crossing 700px', () => {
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

    setRibbonWidth(600)
    const saveNarrow = find('[aria-label="Save"]')
    expect(document.activeElement).toBe(saveNarrow)
    setRibbonWidth(800)
    expect(document.activeElement).toBe(find('[aria-label="Save"]'))

    const formatWide = find('#ribbon-tab-format')
    act(() => formatWide.focus())
    setRibbonWidth(600)
    expect(document.activeElement?.id).toBe('ribbon-tab-format')
    setRibbonWidth(800)
    expect(document.activeElement?.id).toBe('ribbon-tab-format')

    key(document.activeElement!, 'ArrowRight')
    expect(document.activeElement?.id).toBe('ribbon-tab-review')
    setRibbonWidth(600)
    expect(document.activeElement?.id).toBe('ribbon-tab-review')
    expect(find('#ribbon-tab-review').getAttribute('aria-selected')).toBe(
      'true',
    )
    setRibbonWidth(800)
    expect(document.activeElement?.id).toBe('ribbon-tab-review')
  })

  it('keeps the wide row and reorders in the DOM when the pane crosses 700px', () => {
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

    setRibbonWidth(600)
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
