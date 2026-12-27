import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import { createSyntheticDocx, parseDocx } from '@scribo/ooxml'
import JSZip from 'jszip'
import {
  applyDeleteBackward,
  applyEditBatch,
  applyInsertText,
  applySplitParagraph,
  blockText,
  collectEditOperations,
  documentStory,
  emptyEditorState,
  emptyFormatDrafts,
  rebaseDraft,
  runPropertiesFromFragments,
  storyFlowParagraphIds,
  type EditorDraft,
  type EditorState,
} from './index'

const tracked = { author: 'Ann', date: '2026-01-01T00:00:00.000Z' }
const nothing: EditorDraft = {
  editor: emptyEditorState(),
  format: emptyFormatDrafts,
}
const draftOf = (editor: EditorState, format = {}): EditorDraft => ({
  editor,
  format: { ...emptyFormatDrafts, ...format },
})

const flow = (model: DocumentModelWire, { editor }: EditorDraft) =>
  storyFlowParagraphIds(
    documentStory(model),
    editor.inserts,
    editor.deletedParagraphIds,
  )
const texts = (model: DocumentModelWire, draft: EditorDraft) =>
  flow(model, draft).map((id) => blockText(model, draft.editor, id))

/** The document as each letter shows, with whether it is bold. */
const boldness = (model: DocumentModelWire) =>
  (documentStory(model)?.paragraphs ?? []).map((paragraph) =>
    paragraph.runs
      .map((run) =>
        runPropertiesFromFragments(run.preservedXmlFragments).bold
          ? run.text.toUpperCase()
          : run.text,
      )
      .join(''),
  )

/** Each paragraph as it reads with every tracked change accepted. */
async function accepted(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes)
  const xml = (await zip.file('word/document.xml')?.async('string')) ?? ''
  return [...xml.matchAll(/<w:p [\s\S]*?<\/w:p>/gu)].map(([paragraph]) =>
    [...paragraph.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/gu)]
      .map(([, text]) => text)
      .join(''),
  )
}

async function start(lines: string[], ids = true) {
  const bytes = await createSyntheticDocx(
    lines.map((text, index) =>
      ids ? { text, paraId: `0000000${String(index + 1)}` } : { text },
    ),
  )
  return { bytes, model: (await parseDocx(bytes)).model }
}

async function save(
  bytes: Uint8Array,
  model: DocumentModelWire,
  { editor, format }: EditorDraft,
  tracked?: { author: string; date: string },
) {
  const operations = collectEditOperations(
    model,
    editor.drafts,
    editor.inserts,
    editor.deletedParagraphIds,
    editor.extraRuns,
    format,
  )
  if (operations.length === 0) return { bytes, model }
  const saved = await applyEditBatch(
    bytes,
    tracked ? { tracked, operations } : operations,
  )
  return { bytes: saved, model: (await parseDocx(saved)).model }
}

function type(
  model: DocumentModelWire,
  state: EditorState,
  index: number,
  offset: number,
  text: string,
) {
  const paragraphId = flow(model, draftOf(state))[index] ?? ''
  const result = applyInsertText(model, state, { paragraphId, offset }, text)
  if (!result) throw new Error('not typed')
  return result.state
}
function enter(
  model: DocumentModelWire,
  state: EditorState,
  index: number,
  offset: number,
  id: string,
) {
  const paragraphId = flow(model, draftOf(state))[index] ?? ''
  const result = applySplitParagraph(model, state, { paragraphId, offset }, id)
  if (!result) throw new Error('not split')
  return result.state
}
function backspace(
  model: DocumentModelWire,
  state: EditorState,
  index: number,
  offset: number,
) {
  const paragraphId = flow(model, draftOf(state))[index] ?? ''
  const result = applyDeleteBackward(model, state, { paragraphId, offset })
  if (!result) throw new Error('not deleted')
  return result.state
}

describe('rebaseDraft', () => {
  it('has nothing left when nothing was typed during the save', async () => {
    const { bytes, model } = await start(['One.', 'Two.'])
    let state = type(model, emptyEditorState(), 0, 4, ' More.')
    state = enter(model, state, 0, 4, 'new')
    const draft = draftOf(state)
    const saved = await save(bytes, model, draft)
    expect(rebaseDraft(model, draft, draft, saved.model)).toEqual(nothing)
  })

  it('keeps words typed into a paragraph the same save added', async () => {
    const { bytes, model } = await start(['One.', 'Two.'], false)
    const sent = type(
      model,
      enter(model, emptyEditorState(), 0, 4, 'new'),
      1,
      0,
      'Added',
    )
    const later = type(model, sent, 1, 5, ' later')
    const saved = await save(bytes, model, draftOf(sent))
    const draft = rebaseDraft(model, draftOf(sent), draftOf(later), saved.model)
    if (!draft) throw new Error('not rebased')
    expect(draft.editor.inserts).toEqual([])
    expect(texts(saved.model, draft)).toEqual(['One.', 'Added later', 'Two.'])
    const again = await save(saved.bytes, saved.model, draft)
    expect(texts(again.model, nothing)).toEqual(['One.', 'Added later', 'Two.'])
  })

  it('keeps formatting chosen during the save on its words', async () => {
    const { bytes, model } = await start(['One two three.'])
    const [id = ''] = flow(model, nothing)
    const sent = draftOf(type(model, emptyEditorState(), 0, 3, ' and'))
    const later = draftOf(type(model, sent.editor, 0, 0, 'Say '), {
      emphasis: [{ paragraphId: id, from: 12, to: 15, bold: true }],
    })
    const saved = await save(bytes, model, sent)
    const draft = rebaseDraft(model, sent, later, saved.model)
    if (!draft) throw new Error('not rebased')
    const again = await save(saved.bytes, saved.model, draft)
    expect(boldness(again.model)).toEqual(['Say One and TWO three.'])
  })

  it('puts back a paragraph whose deletion was saved, then undone', async () => {
    const { bytes, model } = await start(['One.', 'Two.', 'Three.'])
    const [, id = ''] = flow(model, nothing)
    const sent = draftOf({ ...emptyEditorState(), deletedParagraphIds: [id] })
    const saved = await save(bytes, model, sent)
    const draft = rebaseDraft(model, sent, nothing, saved.model)
    if (!draft) throw new Error('not rebased')
    expect(texts(saved.model, draft)).toEqual(['One.', 'Two.', 'Three.'])
  })

  it('moves typing past text another change removed before it', async () => {
    const { model } = await start(['Pay in thirty (30) days.'])
    const changed = structuredClone(model)
    const run = documentStory(changed)?.paragraphs[0]?.runs[0]
    if (run) run.text = 'Pay in thirty days.'
    const typed = draftOf(type(model, emptyEditorState(), 0, 23, ' flat'))
    const draft = rebaseDraft(model, nothing, typed, changed)
    if (!draft) throw new Error('not rebased')
    expect(texts(changed, draft)).toEqual(['Pay in thirty days flat.'])
  })

  it('leaves the draft alone when its place is gone', async () => {
    const { model } = await start(['One.', 'Two.', 'Three.'])
    const changed = structuredClone(model)
    documentStory(changed)?.paragraphs.splice(1, 1)
    const typed = draftOf(type(model, emptyEditorState(), 1, 4, ' More.'))
    expect(rebaseDraft(model, nothing, typed, changed)).toBeUndefined()
  })

  it('keeps typing in order beside words just recorded as a change', async () => {
    const { bytes, model } = await start(['Pay in 30 days.'])
    const sent = draftOf(type(model, emptyEditorState(), 0, 10, 'work'))
    const later = draftOf(type(model, sent.editor, 0, 14, 'ing '))
    const saved = await save(bytes, model, sent, tracked)
    const draft = rebaseDraft(model, sent, later, saved.model)
    if (!draft) throw new Error('not rebased')
    const again = await save(saved.bytes, saved.model, draft, tracked)
    expect(await accepted(again.bytes)).toEqual(['Pay in 30 working days.'])
  })

  for (const tracking of [undefined, tracked])
    it(`gives what was on screen, whatever was typed, ${tracking ? 'recorded as changes' : 'saved plainly'}`, async () => {
      let seed = 7
      const random = (below: number) => {
        seed = (seed * 1103515245 + 12345) % 2147483648
        return Math.floor((seed / 2147483648) * below)
      }
      let made = 0
      const edit = (model: DocumentModelWire, { editor }: EditorDraft) => {
        for (let step = 0; step < 5; step += 1) {
          const ids = flow(model, draftOf(editor))
          const index = random(ids.length)
          const length = blockText(model, editor, ids[index] ?? '').length
          const offset = random(length + 1)
          const kind = random(5)
          made += 1
          if (kind < 2)
            editor = type(model, editor, index, offset, `w${String(made)} `)
          else if (kind === 2)
            editor = enter(model, editor, index, offset, `new-${String(made)}`)
          else if (index + offset > 0)
            editor = backspace(model, editor, index, offset)
        }
        return draftOf(editor)
      }
      let carried = 0
      for (let round = 0; round < 60; round += 1) {
        const { bytes, model } = await start(
          ['Alpha one', 'Bravo two', '', 'Charlie three'],
          round % 2 === 0,
        )
        const sent = edit(model, nothing)
        const later = edit(model, sent)
        const saved = await save(bytes, model, sent, tracking)
        const draft = rebaseDraft(model, sent, later, saved.model)
        if (!draft) continue
        carried += 1
        const again = await save(saved.bytes, saved.model, draft, tracking)
        const read = (await accepted(again.bytes)).filter(Boolean)
        expect(read).toEqual(texts(model, later).filter(Boolean))
      }
      // Words recorded as changes can't be edited, so some drafts are refused.
      if (!tracking) expect(carried).toBe(60)
      else expect(carried).toBeGreaterThan(0)
    }, 30_000)
})
