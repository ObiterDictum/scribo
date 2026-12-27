import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { JSDOM } from 'jsdom'
import type {
  DocumentEditOperation,
  DocumentModelWire,
} from '@scribo/contracts'
import {
  applyEditBatch,
  emptyEditorState,
  emptyFormatDrafts,
  rebaseDraft,
  type EditorDraft,
} from '@scribo/core'
import { createSyntheticDocx, parseDocx } from '@scribo/ooxml'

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
  CSS: { escape: (value: string) => value },
  DOMParser: win.DOMParser,
  Node: win.Node,
  Element: win.Element,
  HTMLElement: win.HTMLElement,
  HTMLButtonElement: win.HTMLButtonElement,
  HTMLInputElement: win.HTMLInputElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement,
  MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
})
win.HTMLElement.prototype.scrollIntoView = () => undefined
const { createRoot } = await import('react-dom/client')
const { ScriboEditor } = await import('./scribo-editor')

type Saved = { bytes: Uint8Array; model: DocumentModelWire }
const nothing: EditorDraft = {
  editor: emptyEditorState(),
  format: emptyFormatDrafts,
}
let root: Root
let shown: Saved
let live: { operations: DocumentEditOperation[]; draft: EditorDraft }

const render = (carried?: EditorDraft) =>
  act(() =>
    root.render(
      <>
        <input aria-label="Comment" />
        <button>Host</button>
        <ScriboEditor
          model={shown.model}
          replacementDraft={carried}
          onApplyOperations={(operations, draft) => {
            live = { operations, draft }
          }}
        />
      </>,
    ),
  )

beforeEach(async () => {
  // Without stored ids, the first save gives every paragraph a new one.
  const bytes = await createSyntheticDocx([{ text: 'One.' }, { text: 'Two.' }])
  shown = { bytes, model: (await parseDocx(bytes)).model }
  live = { operations: [], draft: nothing }
  document.body.innerHTML = '<div></div>'
  root = createRoot(document.body.children[0]!)
  render()
})
afterEach(() => act(() => root.unmount()))

function field() {
  const element = document.activeElement
  if (!(element instanceof win.HTMLTextAreaElement))
    throw new Error('the document does not have the keyboard')
  return element
}
const change = (value: string, caret: number) =>
  act(() => {
    const node = field()
    Object.getOwnPropertyDescriptor(
      win.HTMLTextAreaElement.prototype,
      'value',
    )?.set?.call(node, value)
    node.setSelectionRange(caret, caret)
    node.dispatchEvent(new win.Event('input', { bubbles: true }))
  })
const type = (text: string) => {
  const { value, selectionStart } = field()
  change(
    value.slice(0, selectionStart) + text + value.slice(selectionStart),
    selectionStart + text.length,
  )
}

/** Starts a save. The result is called when the saved document arrives. */
async function save() {
  const { operations, draft } = live
  const from = shown
  const bytes = await applyEditBatch(from.bytes, operations)
  const saved = { bytes, model: (await parseDocx(bytes)).model }
  return () => {
    const carried = rebaseDraft(from.model, draft, live.draft, saved.model)
    shown = saved
    render(carried)
  }
}

describe('typing while a save is under way', () => {
  it('keeps it, and the caret, when the saved document arrives', async () => {
    type('A ')
    const arrive = await save()
    type('bold ')
    const typing = field()
    arrive()
    expect(field() === typing).toBe(true)
    type('start: ')
    expect(field().value).toBe('A bold start: One.')
    ;(await save())()
    expect(
      shown.model.stories[0]?.paragraphs.map(({ runs }) =>
        runs.map(({ text }) => text).join(''),
      ),
    ).toEqual(['A bold start: One.', 'Two.'])
    expect(live.operations).toEqual([])
  })

  for (const place of ['input', 'button'])
    it(`leaves the keyboard in a host’s ${place}`, async () => {
      type('A ')
      const arrive = await save()
      type('bold ')
      const moved = document.querySelector<HTMLElement>(`body > div > ${place}`)
      act(() => moved?.focus())
      arrive()
      expect(document.activeElement === moved).toBe(true)
    })

  it('takes words as an input method composes them', () => {
    const compose = (name: string) =>
      act(() =>
        field().dispatchEvent(
          new win.CompositionEvent(name, { bubbles: true }),
        ),
      )
    compose('compositionstart')
    change('にOne.', 1)
    change('日One.', 1)
    compose('compositionend')
    expect(field().value).toBe('日One.')
    expect(live.operations).toMatchObject([{ text: '日One.' }])
  })
})
