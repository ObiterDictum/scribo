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
})
