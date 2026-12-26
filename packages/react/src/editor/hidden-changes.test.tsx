import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import { JSDOM } from 'jsdom'
import JSZip from 'jszip'
import type {
  DocumentEditOperation,
  DocumentModelWire,
} from '@scribo/contracts'
import {
  applyEditBatch,
  documentStory,
  emptyEditorState,
  emptyFormatDrafts,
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
const { useWorkingCopy } = await import('../use-working-copy')

const tracked = { author: 'Ann', date: '2026-01-01T00:00:00.000Z' }
const runOf = (model: DocumentModelWire, index: number) =>
  documentStory(model)?.paragraphs[index]?.runs[0]?.id ?? ''

/** "30" was replaced with "60" and saved; "Second" has been typed over since. */
async function open() {
  const start = await createSyntheticDocx([
    { text: 'Pay in 30 days.', paraId: '00000001' },
    { text: 'Second.', paraId: '00000002' },
  ])
  const first = (await parseDocx(start)).model
  const bytes = await applyEditBatch(start, {
    tracked,
    operations: [
      {
        type: 'replace_run_text',
        runId: runOf(first, 0),
        text: 'Pay in 60 days.',
      },
    ],
  })
  const { model } = await parseDocx(bytes)
  return {
    bytes,
    model,
    draft: {
      editor: {
        ...emptyEditorState(),
        drafts: { [runOf(model, 1)]: 'Next.' },
      },
      format: emptyFormatDrafts,
    },
  }
}

type Opened = Awaited<ReturnType<typeof open>>

const saved: DocumentEditOperation[][] = []
const print = mock()
win.print = print
let root: Root
let load: () => Promise<Uint8Array>

function Host({ opened, tracking }: { opened: Opened; tracking: boolean }) {
  const copy = useWorkingCopy(opened.model, () => load())
  return (
    <ScriboEditor
      model={copy.model ?? opened.model}
      workingCopy={copy}
      trackChanges={tracking}
      author="Bob"
      initialDraft={opened.draft}
      onApplyOperations={(operations) => saved.push(operations)}
    />
  )
}

beforeEach(() => {
  saved.length = 0
  print.mockClear()
  const host = document.createElement('div')
  document.body.replaceChildren(host)
  root = createRoot(host)
})
afterEach(() => act(() => root.unmount()))

function find(selector: string) {
  const element = document.querySelector<HTMLElement>(selector)
  if (!element) throw new Error(`missing ${selector}`)
  return element
}
const click = (element: Element) =>
  act(() => {
    element.dispatchEvent(new win.MouseEvent('click', { bubbles: true }))
  })
const toggle = () => find('[role="toolbar"] [aria-label="Show changes"]')
const note = () => find('[role="status"]').textContent
const page = () => find('[data-document-desk]')
const settled = async (done: () => boolean) => {
  for (let tries = 0; tries < 200 && !done(); tries += 1)
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)))
  expect(done()).toBe(true)
}
const hidden = () => /hidden/u.test(note() ?? '')

async function show(tracking = true, start = open()) {
  const opened = await start
  load = () => Promise.resolve(opened.bytes)
  act(() => root.render(<Host opened={opened} tracking={tracking} />))
  const review = [...document.querySelectorAll('[role="tab"]')].find(
    ({ textContent }) => textContent === 'Review',
  )
  if (!review) throw new Error('missing Review')
  click(review)
  return opened
}

describe('hiding changes', () => {
  it('shows them until the button is used, and puts everything back', async () => {
    const opened = await show()
    const bytes = opened.bytes.slice()
    const model = structuredClone(opened.model)
    const before = page().cloneNode(true)
    const operations = structuredClone(saved)
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    expect(toggle().hasAttribute('aria-haspopup')).toBe(false)
    expect(document.querySelectorAll('[role="deletion"]')).toHaveLength(1)

    click(toggle())
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    await settled(hidden)
    expect(note()).toStartWith('2 changes hidden.')
    expect(page().textContent).toContain('Pay in 60 days.')
    expect(page().textContent).toContain('Next.')
    expect(
      document.querySelectorAll('[role="deletion"], [role="insertion"]'),
    ).toHaveLength(0)

    click(find('[data-document-desk] [data-paragraph-id="para-w14-00000002"]'))
    click(toggle())
    expect(note()).toBe('')
    expect(page().isEqualNode(before)).toBe(true)
    expect(saved).toEqual(operations)
    expect(opened.bytes).toEqual(bytes)
    expect(opened.model).toEqual(model)
  })

  it('counts only what is tracked, but reads as all that was typed', async () => {
    await show(false)
    click(toggle())
    await settled(hidden)
    expect(note()).toStartWith('1 change hidden.')
    expect(page().textContent).toContain('Next.')
  })

  it('can’t be edited while they are hidden', async () => {
    await show()
    expect(page().querySelectorAll('textarea').length).toBeGreaterThan(0)
    const operations = saved.length
    click(toggle())
    await settled(hidden)
    expect(page().querySelectorAll('textarea')).toHaveLength(0)
    for (const label of ['Track changes', 'Accept all', 'Undo'])
      expect(
        [...document.querySelectorAll('button')].find((button) =>
          button.getAttribute('aria-label')?.startsWith(label),
        )?.disabled,
      ).toBe(true)
    for (const name of ['b', 'z', 'd'])
      act(() => {
        toggle().dispatchEvent(
          new win.KeyboardEvent('keydown', {
            key: name,
            ctrlKey: true,
            bubbles: true,
          }),
        )
      })
    expect(document.querySelector('.scribo-formatting-panel')).toBeNull()
    expect(saved).toHaveLength(operations)
  })

  it('waits for the clean page before printing it', async () => {
    const opened = await show()
    let ready: (bytes: Uint8Array) => void = () => undefined
    load = () => new Promise((resolve) => (ready = resolve))
    print.mockImplementation(() => {
      expect(document.querySelector('[role="deletion"]')).toBeNull()
    })
    click(toggle())
    act(() => {
      toggle().dispatchEvent(
        new win.KeyboardEvent('keydown', {
          key: 'p',
          ctrlKey: true,
          bubbles: true,
        }),
      )
    })
    expect(note()).toStartWith('Hiding changes…')
    expect(print).not.toHaveBeenCalled()
    ready(opened.bytes)
    await settled(hidden)
    expect(print).toHaveBeenCalledTimes(1)
  })

  it('says so and shows them again when they can’t be hidden', async () => {
    await show()
    load = () => Promise.reject(new Error('offline'))
    click(toggle())
    await settled(() => toggle().getAttribute('aria-pressed') === 'true')
    expect(document.body.textContent).toContain('couldn’t be hidden')
    expect(document.querySelectorAll('[role="deletion"]')).toHaveLength(1)
  })

  it('is off where the document can’t be worked on', async () => {
    const { model } = await show()
    act(() => root.render(<ScriboEditor model={model} />))
    const review = [...document.querySelectorAll('[role="tab"]')].at(-2)
    if (review) click(review)
    expect(toggle()).toHaveProperty('disabled', true)
  })
})

describe('deciding on changes', () => {
  const notice = () =>
    document.querySelector('.scribo-status-flag[role="status"]')?.textContent
  const press = (label: string, place = 0) => {
    const button = [
      ...document.querySelectorAll('.scribo-changes-panel button'),
    ].filter(({ textContent }) => textContent === label)[place]
    if (!button) throw new Error(`missing ${label}`)
    click(button)
  }

  it.each([
    [
      '<w:trPr><w:ins w:id="3" BY/></w:trPr><w:tc><w:p/></w:tc>',
      'Decide the table row after this paragraph first.',
    ],
    [
      '<w:tc><w:p><w:pPr><w:rPr><w:ins w:id="3" BY/></w:rPr></w:pPr></w:p></w:tc>',
      'Decide the paragraph break in the table cell first.',
    ],
    [
      '<w:tc><w:p><w:pPr><w:rPr><w:moveTo w:id="3" BY/></w:rPr></w:pPr></w:p></w:tc>',
      'Decide the move in the table after this first.',
    ],
  ])('says what to decide before a break: %s', async (row, message) => {
    const by = 'w:author="Ann" w:date="2026-01-01T00:00:00Z"'
    const zip = await JSZip.loadAsync(
      await createSyntheticDocx(['Goes.', 'Last.']),
    )
    const xml = (await zip.file('word/document.xml')?.async('string')) ?? ''
    zip.file(
      'word/document.xml',
      xml.replace(
        /<w:p>.*?<\/w:p>/u,
        `<w:p><w:pPr><w:rPr><w:del w:id="1" ${by}/></w:rPr></w:pPr><w:del w:id="2" ${by.replace('Ann', 'Bob')}><w:r><w:delText>Rent</w:delText></w:r></w:del></w:p><w:tbl><w:tr>${row.replace('BY', by.replace('Ann', 'Dan'))}</w:tr></w:tbl>`,
      ),
    )
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    const { model } = await parseDocx(bytes)
    const draft = { editor: emptyEditorState(), format: emptyFormatDrafts }
    await show(false, Promise.resolve({ bytes, model, draft }))
    click(find('[role="toolbar"] [aria-label^="Changes"]'))
    press('Accept')
    await settled(() => /first/u.test(notice() ?? ''))
    expect(notice()).toBe(message)
  })

  it('says what an accepted addition leaves, and why a break has to wait', async () => {
    const by = (author: string) =>
      `w:author="${author}" w:date="2026-01-01T00:00:00Z"`
    const zip = await JSZip.loadAsync(
      await createSyntheticDocx(['Waits.', 'First.']),
    )
    const xml = (await zip.file('word/document.xml')?.async('string')) ?? ''
    zip.file(
      'word/document.xml',
      xml.replace(
        /<w:p>(?!.*<w:p>).*?<\/w:p>/u,
        `<w:p><w:pPr><w:rPr><w:del w:id="1" ${by('Cal')}/></w:rPr></w:pPr><w:ins w:id="2" ${by('Ann')}><w:del w:id="3" ${by('Bob')}><w:r><w:delText>Rent</w:delText></w:r></w:del></w:ins></w:p>`,
      ),
    )
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    const { model } = await parseDocx(bytes)
    const draft = { editor: emptyEditorState(), format: emptyFormatDrafts }
    await show(false, Promise.resolve({ bytes, model, draft }))
    click(find('[role="toolbar"] [aria-label^="Changes"]'))
    press('Accept', 1)
    await settled(() => /new/u.test(notice() ?? ''))
    expect(notice()).toBe('1 new change needs a decision.')

    press('Accept')
    await settled(() => /first/u.test(notice() ?? ''))
    expect(notice()).toBe('Decide the other changes in this paragraph first.')

    press('Accept all')
    await settled(() =>
      /no tracked changes/u.test(
        find('.scribo-changes-panel').textContent ?? '',
      ),
    )
  })
})
