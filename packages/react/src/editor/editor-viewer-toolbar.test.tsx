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
      paragraphs: [
        {
          id: 'p1',
          runs: [
            {
              id: 'p1-run',
              text: 'Synthetic clause text.',
              preservedXmlFragments: [],
            },
          ],
          preservedXmlFragments: [],
        },
      ],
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

type ResizeCallback = (entries: readonly unknown[]) => void

class TestResizeObserver {
  readonly callback: ResizeCallback
  constructor(callback: ResizeCallback) {
    this.callback = callback
  }
  observe() {}
  unobserve() {}
  disconnect() {}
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

let root: Root

beforeEach(() => {
  win.localStorage.clear()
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

function find<T extends Element = HTMLElement>(selector: string) {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`missing ${selector}`)
  return element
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

function labels(): readonly string[] {
  return [...document.querySelectorAll<HTMLElement>('[aria-label]')].map(
    (element) => element.getAttribute('aria-label') ?? '',
  )
}

describe('read-only viewer toolbar', () => {
  it('shows zoom, Find and download with nothing to edit', () => {
    render(
      <ScriboEditor
        model={model}
        title="Synthetic copy"
        readOnly
        viewerToolbar
        onDownload={() => {}}
      />,
    )
    expect(document.querySelectorAll('[role=tab]').length).toBe(0)
    expect(document.querySelectorAll('.scribo-ribbon-tabs').length).toBe(0)
    const shown = labels()
    for (const label of [
      'Save',
      'Undo',
      'Redo',
      'Bold',
      'Italic',
      'Underline',
    ]) {
      expect(shown).not.toContain(label)
    }
    for (const label of [
      'Zoom out',
      'Zoom in',
      'Fit width',
      'Find',
      'Download .docx',
    ]) {
      expect(shown).toContain(label)
    }
    expect(find('[data-scribo-editor]').textContent).toContain(
      'Synthetic clause text.',
    )
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('keeps the editing toolbar for a host that does not ask for this one', () => {
    render(<ScriboEditor model={model} readOnly />)
    expect(document.querySelectorAll('[role=tab]').length).toBeGreaterThan(0)
    const shown = labels()
    for (const label of ['Save', 'Undo', 'Redo']) {
      expect(shown).toContain(label)
    }
  })

  it('ignores a saved layout that hides the ribbon, and leaves it saved', () => {
    win.localStorage.setItem('scribo.editor.toolbar-layout', 'hidden')
    render(
      <ScriboEditor
        model={model}
        readOnly
        viewerToolbar
        onDownload={() => {}}
      />,
    )
    expect(labels()).toContain('Find')
    expect(win.localStorage.getItem('scribo.editor.toolbar-layout')).toBe(
      'hidden',
    )
  })

  it('does nothing when a shortcut for a hidden command is pressed', () => {
    const applied: unknown[] = []
    render(
      <ScriboEditor
        model={model}
        readOnly
        viewerToolbar
        onDownload={() => {}}
        onApplyOperations={(operations) => applied.push(operations)}
      />,
    )
    const editor = find('[data-scribo-editor]')
    const before = editor.textContent
    const appliedOnMount = applied.length
    for (const [name, init] of [
      ['b', { ctrlKey: true }],
      ['i', { ctrlKey: true }],
      ['u', { ctrlKey: true }],
      ['d', { ctrlKey: true }],
      ['k', { ctrlKey: true }],
      ['z', { ctrlKey: true }],
      ['y', { ctrlKey: true }],
      ['z', { ctrlKey: true, shiftKey: true }],
      ['p', { ctrlKey: true, shiftKey: true }],
      ['f', { ctrlKey: true, altKey: true }],
      ['m', { ctrlKey: true, altKey: true }],
    ] as const) {
      keyClick(editor, name, init)
    }
    expect(document.querySelector('.scribo-dialog--palette')).toBeNull()
    expect(document.querySelectorAll('[role=dialog]').length).toBe(0)
    expect(document.querySelector('[data-document-find]')).toBeNull()
    expect(applied.length).toBe(appliedOnMount)
    expect(find('[data-scribo-editor]').textContent).toBe(before)
  })

  it('fits a phone page below the editing zoom floor, and stops there', () => {
    const zooms: number[] = []
    render(
      <ScriboEditor
        model={model}
        readOnly
        viewerToolbar
        zoom={30}
        onZoomChange={(next) => zooms.push(next)}
      />,
    )
    expect(labels()).toContain('30%')
    click(find('[aria-label="Zoom out"]'))
    expect(zooms.at(-1)).toBe(25)
  })

  it('keeps the editing zoom floor for an editor that is not a viewer', () => {
    render(<ScriboEditor model={model} zoom={30} />)
    expect(find('[data-scribo-editor]').textContent).toContain('50%')
  })

  it('opens Find and closes it again, and downloads from the keyboard', () => {
    let downloads = 0
    render(
      <ScriboEditor
        model={model}
        readOnly
        viewerToolbar
        onDownload={() => {
          downloads += 1
        }}
      />,
    )
    const editor = find('[data-scribo-editor]')
    keyClick(editor, 'f', { ctrlKey: true })
    expect(document.getElementById('document-find')).not.toBeNull()
    keyClick(editor, 'Escape')
    expect(document.getElementById('document-find')).toBeNull()
    keyClick(editor, 's', { ctrlKey: true, altKey: true })
    expect(downloads).toBe(1)
  })
})
