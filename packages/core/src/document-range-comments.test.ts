import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import { createSyntheticDocx } from '@scribo/ooxml'

import { reviewItems, stageDecision } from './change-review'
import { commentSegments, commentThreads } from './document-comments'
import { emptyFormatDrafts } from './document-format-types'
import {
  nextParagraphJoin,
  stageInsertion,
  stageTyped,
  type InsertionDraft,
} from './document-insertions'
import { documentStory } from './document-model-text'
import {
  applyPasteOverDocumentRange,
  applyReplaceDocumentRange,
  applySplitOverDocumentRange,
  applyUnjoinedDocumentRange,
  documentRangeRefusal,
} from './document-range-edits'
import { emptyEditorState, type EditorState } from './document-word-edits'
import {
  editWorkingCopy,
  openWorkingCopy,
  type EditBatch,
} from './document-working-copy'

const tracked = { author: 'Ann', date: '2026-01-01T00:00:00.000Z' }
type Place = [paragraph: number, offset: number]

/** Four paragraphs, with a comment from one place to another. */
async function commented(start: Place, end: Place) {
  const first = await openWorkingCopy(
    await createSyntheticDocx([
      { text: 'First one.', paraId: '1AAAAAAA' },
      { text: 'Second one.', paraId: '1BBBBBBB' },
      { text: 'Third one.', paraId: '1CCCCCCC' },
      { text: 'Fourth one.', paraId: '1DDDDDDD' },
    ]),
  )
  const ids = documentStory(first.model)?.paragraphs.map(({ id }) => id) ?? []
  const at = ([paragraph, offset]: Place) => ({
    paragraphId: ids[paragraph] ?? '',
    offset,
  })
  const copy = await editWorkingCopy(first, {
    comment: 'add',
    anchor: {
      paragraphId: at(start).paragraphId,
      startOffset: start[1],
      ...(start[0] === end[0] ? {} : { endParagraphId: at(end).paragraphId }),
      endOffset: end[1],
    },
    body: 'Why?',
    author: 'Ann',
    date: '2026-01-01T00:00:00Z',
  })
  const copies = new Map([[copy.model, copy]])
  const stage = async (model: DocumentModelWire, batch: EditBatch) => {
    const from = copies.get(model)
    if (!from) throw new Error('Unknown document.')
    const next = await editWorkingCopy(from, batch)
    copies.set(next.model, next)
    return next.model
  }
  const draft = (state: EditorState): InsertionDraft => ({
    model: copy.model,
    state,
    format: emptyFormatDrafts,
  })
  return { model: copy.model, at, stage, draft }
}

const texts = (model: DocumentModelWire) =>
  documentStory(model)?.paragraphs.map((paragraph) =>
    paragraph.runs.map((run) => run.text).join(''),
  )
const quotes = (model: DocumentModelWire) =>
  commentThreads(model).map(({ quote }) => quote)

/** Deletes from the middle of the first paragraph to the middle of another. */
async function deleteTo(
  { model, at, stage, draft }: Awaited<ReturnType<typeof commented>>,
  to: Place,
  insert = '',
  by?: typeof tracked,
) {
  const state = emptyEditorState()
  const from = at([0, 6])
  const apart = applyUnjoinedDocumentRange(model, state, from, at(to), insert)
  if (!apart) {
    const joined = applyReplaceDocumentRange(model, state, from, at(to), insert)
    if (!joined) throw new Error('The range could not be deleted.')
    return stageTyped(draft(joined.state), stage, by)
  }
  return (
    await stageInsertion(
      draft(apart.state),
      apart.caret,
      nextParagraphJoin(),
      stage,
      [],
      by,
    )
  ).model
}

describe('deleting across paragraphs that hold a comment', () => {
  it.each([
    ['in a paragraph between', [1, 0], [1, 6]],
    ['in the last paragraph, before the end', [2, 0], [2, 5]],
    ['over several of them', [0, 7], [2, 4]],
  ] as const)('takes the comment too: %s', async (_, start, end) => {
    const open = await commented([...start], [...end])
    const after = await deleteTo(open, [2, 6], 'and ')
    expect(texts(after)).toEqual(['First and one.', 'Fourth one.'])
    expect(after.comments).toEqual([])
  })

  it.each([
    ['starting before', [0, 0], [1, 6], 'First '],
    ['ending after', [1, 0], [2, 9], 'one'],
    ['starting and ending outside', [0, 0], [3, 6], 'First one. Fourth'],
    ['wholly after', [2, 6], [2, 9], 'one'],
  ] as const)(
    'keeps a comment on the words it has left: %s',
    async (_, start, end, quote) => {
      const open = await commented([...start], [...end])
      const after = await deleteTo(open, [2, 6])
      expect(texts(after)).toEqual(['First one.', 'Fourth one.'])
      expect(quotes(after)).toEqual([quote])
    },
  )

  it('says so before it is part of the document', async () => {
    const { model, at } = await commented([1, 0], [3, 6])
    const deleted = applyReplaceDocumentRange(
      model,
      emptyEditorState(),
      at([0, 0]),
      at([2, 0]),
      '',
    )
    const anchor = model.comments[0]?.anchor
    if (!deleted || !anchor) throw new Error('Nothing was deleted.')
    expect(commentSegments(model, deleted.state, anchor)[0]).toEqual({
      paragraphId: at([2, 0]).paragraphId,
      from: 0,
      to: 10,
    })
  })

  it('records it when changes are tracked, and keeps the comment until then', async () => {
    const open = await commented([2, 0], [2, 5])
    const recorded = await deleteTo(open, [2, 6], '', tracked)
    expect(recorded.comments).toHaveLength(1)
    const decide = async (decision: 'accept' | 'reject') =>
      (
        await stageDecision(
          { ...open.draft(emptyEditorState()), model: recorded },
          null,
          {
            decision,
            changeIds: reviewItems(recorded).flatMap((item) => item.changeIds),
          },
          open.stage,
        )
      ).model
    const accepted = await decide('accept')
    expect(texts(accepted)).toEqual(['First one.', 'Fourth one.'])
    expect(accepted.comments).toEqual([])
    const rejected = await decide('reject')
    expect(texts(rejected)).toEqual([
      'First one.',
      'Second one.',
      'Third one.',
      'Fourth one.',
    ])
    expect(quotes(rejected)).toEqual(['Third'])
  })

  it('presses Enter or pastes lines over it without a join', async () => {
    const { model, at, stage, draft } = await commented([2, 0], [2, 5])
    const [state, from, to] = [emptyEditorState(), at([0, 6]), at([2, 6])]
    expect(documentRangeRefusal(model, state, from, to)).toBe('join-formatting')
    const split = applySplitOverDocumentRange(model, state, from, to, 'new')
    let count = 0
    const pasted = applyPasteOverDocumentRange(
      model,
      state,
      from,
      to,
      'a\nb\nc ',
      () => `new-${count++}`,
    )
    if (!split || !pasted) throw new Error('The range could not be replaced.')
    const entered = await stageTyped(draft(split.state), stage)
    expect(texts(entered)).toEqual(['First ', 'one.', 'Fourth one.'])
    expect(entered.comments).toEqual([])
    const lines = await stageTyped(draft(pasted.state), stage)
    expect(texts(lines)).toEqual(['First a', 'b', 'c one.', 'Fourth one.'])
    expect(pasted.caret).toEqual({ ...to, offset: 2 })
  })
})
