import { act, StrictMode, type ReactNode } from 'react'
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
      paragraphs: ['p1', 'p2'].map((id) => ({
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

function find(selector: string, within: ParentNode = document) {
  const element = within.querySelector<HTMLElement>(selector)
  if (!element) throw new Error(`missing ${selector}`)
  return element
}

const panels = (within: ParentNode = document) =>
  within.querySelectorAll('.scribo-formatting-panel').length
const opener = (within?: ParentNode) =>
  find('[aria-label="More formatting"]', within)

function press(target: Element, type = 'pointerdown') {
  act(() => {
    target.dispatchEvent(
      new win.MouseEvent(type, { bubbles: true, cancelable: true }),
    )
  })
}

function key(name: string, init: KeyboardEventInit = {}) {
  const event = new win.KeyboardEvent('keydown', {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  act(() => {
    document.activeElement?.dispatchEvent(event)
  })
  return event
}

function click(target: Element) {
  press(target)
  press(target, 'click')
}

function openByKeyboard() {
  act(() => opener().focus())
  press(opener(), 'click')
}

const position = () => {
  const { left, top } = find('.scribo-popover-positioner').style
  return [Number.parseInt(left), Number.parseInt(top)]
}

describe('formatting panel', () => {
  it('opens and closes from the same button', () => {
    render(<ScriboEditor model={model} />)
    expect(opener().getAttribute('aria-expanded')).toBe('false')
    click(opener())
    expect(opener().getAttribute('aria-expanded')).toBe('true')
    expect(panels()).toBe(1)
    click(opener())
    expect(opener().getAttribute('aria-expanded')).toBe('false')
    expect(panels()).toBe(0)
  })

  it('stays open while the document is used and leaves Escape there alone', () => {
    render(<ScriboEditor model={model} />)
    click(opener())
    const paragraph = find('[data-paragraph-id="p2"]')
    click(paragraph)
    expect(panels()).toBe(1)
    act(() => find('.scribo-ribbon-tab').focus())
    expect(key('Escape').defaultPrevented).toBe(false)
    expect(panels()).toBe(1)
  })

  it('is a named dialog that does not claim to be modal', () => {
    render(<ScriboEditor model={model} />)
    click(opener())
    const panel = find('.scribo-formatting-panel')
    expect(panel.getAttribute('role')).toBe('dialog')
    expect(panel.hasAttribute('aria-modal')).toBe(false)
    const name = panel.getAttribute('aria-labelledby') ?? ''
    expect(document.getElementById(name)?.textContent).toBe(
      'Font, paragraph and page',
    )
  })

  it('takes focus from the keyboard and gives it back on Escape', () => {
    render(<ScriboEditor model={model} />)
    openByKeyboard()
    const panel = find('.scribo-formatting-panel')
    expect(document.activeElement === panel).toBe(true)
    expect(key('Escape').defaultPrevented).toBe(true)
    expect(panels()).toBe(0)
    expect(document.activeElement === opener()).toBe(true)
  })

  it('gives focus back when its close button is used', () => {
    render(<ScriboEditor model={model} />)
    openByKeyboard()
    const close = find('[aria-label="Close formatting panel"]')
    act(() => close.focus())
    press(close, 'click')
    expect(panels()).toBe(0)
    expect(document.activeElement === opener()).toBe(true)
  })

  it('opens with the Word font shortcut, except when read only', () => {
    render(<ScriboEditor model={model} />)
    act(() => find('.scribo-ribbon-tab').focus())
    expect(key('d', { ctrlKey: true }).defaultPrevented).toBe(true)
    expect(panels()).toBe(1)
    key('d', { ctrlKey: true })
    expect(panels()).toBe(0)
    render(<ScriboEditor model={model} readOnly />)
    act(() => find('.scribo-ribbon-tab').focus())
    expect(key('d', { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(panels()).toBe(0)
  })

  it('moves with the arrow keys, remembers the place and resets', () => {
    render(<ScriboEditor model={model} />)
    const editor = find('[data-scribo-editor]')
    editor.getBoundingClientRect = () => new win.DOMRect(0, 0, 1000, 700)
    openByKeyboard()
    const start = position()
    act(() => find('[aria-label="Move panel"]').focus())
    key('ArrowRight')
    key('ArrowDown', { shiftKey: true })
    const moved = position()
    expect(moved).toEqual([start[0] + 16, start[1] + 64])

    key('Escape')
    openByKeyboard()
    expect(position()).toEqual(moved)

    act(() => find('[aria-label="Reset panel position"]').focus())
    press(find('[aria-label="Reset panel position"]'), 'click')
    expect(position()).toEqual(start)
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Move panel',
    )
    key('ArrowRight')
    key('Home')
    expect(position()).toEqual(start)
  })

  it('stays open when another editor is removed, whichever opened first', () => {
    const view = (ids: string[]) => (
      <StrictMode>
        {ids.map((id) => (
          <div key={id} id={id}>
            <ScriboEditor model={model} />
          </div>
        ))}
      </StrictMode>
    )
    for (const order of [
      ['one', 'two'],
      ['two', 'one'],
    ]) {
      render(view(['one', 'two']))
      for (const id of order) click(opener(find(`#${id}`)))
      expect(panels()).toBe(2)
      render(view(['two']))
      expect(panels(find('#two'))).toBe(1)
      render(null)
    }
  })
})
