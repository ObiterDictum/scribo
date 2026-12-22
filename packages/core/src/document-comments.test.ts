import { describe, expect, it } from 'bun:test'
import type { CommentEdit, DocumentModelWire } from '@scribo/contracts'
import { createSyntheticDocx } from '@scribo/ooxml'

import {
  commentAnchor,
  commentSegments,
  commentThreads,
  movedOffset,
  stageComment,
} from './document-comments'
import { emptyFormatDrafts } from './document-format-types'
import { documentStory } from './document-model-text'
import { applyWordEdit, emptyEditorState } from './document-word-edits'
import {
  applyEditBatch,
  editWorkingCopy,
  openWorkingCopy,
  type EditBatch,
  type WorkingCopy,
} from './document-working-copy'

const by = (author: string) => ({ author, date: '2026-01-01T00:00:00Z' })

const open = async () => {
  const saved = await createSyntheticDocx([
    { text: 'Pay within 30 days of notice.', paraId: '1AAAAAAA' },
    { text: 'Second.', paraId: '1BBBBBBB' },
    { text: 'Third.', paraId: '1CCCCCCC' },
  ])
  return { saved, copy: await openWorkingCopy(saved) }
}

const ids = (model: DocumentModelWire) =>
  (documentStory(model)?.paragraphs ?? []).map(({ id }) => id)

const add = (
  model: DocumentModelWire,
  [from, to]: [number, number],
  body = 'Too short?',
): CommentEdit => ({
  comment: 'add',
  anchor: {
    paragraphId: ids(model)[0] ?? '',
    startOffset: from,
    endOffset: to,
  },
  body,
  ...by('Ann'),
})

async function apply(start: WorkingCopy, ...edits: CommentEdit[]) {
  let copy = start
  for (const edit of edits) copy = await editWorkingCopy(copy, edit)
  return copy
}

const summary = (model: DocumentModelWire) =>
  commentThreads(model).map(({ comment, replies, quote }) => ({
    quote,
    says: `${comment.author}: ${comment.body}`,
    resolved: comment.resolved,
    replies: replies.map(({ author, body }) => `${author}: ${body}`),
  }))

describe('comments', () => {
  it('adds, answers, resolves, reopens and deletes them', async () => {
    const { copy } = await open()
    let next = await apply(copy, add(copy.model, [11, 18]))
    const id = next.model.comments[0]?.id ?? ''
    next = await apply(
      next,
      { comment: 'reply', commentId: id, body: 'Yes.', ...by('Ben') },
      add(next.model, [0, 3], 'Pay whom?\nThe landlord?'),
    )
    const answer = next.model.comments.find(({ body }) => body === 'Yes.')
    // Answering a reply answers the comment it belongs to.
    next = await apply(next, {
      comment: 'reply',
      commentId: answer?.id ?? '',
      body: 'Changed.',
      ...by('Ann'),
    })
    const all = [
      {
        quote: 'Pay',
        says: 'Ann: Pay whom?\nThe landlord?',
        resolved: false,
        replies: [],
      },
      {
        quote: '30 days',
        says: 'Ann: Too short?',
        resolved: false,
        replies: ['Ben: Yes.', 'Ann: Changed.'],
      },
    ]
    expect(summary(next.model)).toEqual(all)

    next = await apply(next, {
      comment: 'resolve',
      commentId: id,
      resolved: true,
    })
    expect(summary(next.model).map((item) => item.resolved)).toEqual([
      false,
      true,
    ])
    next = await apply(next, {
      comment: 'resolve',
      commentId: id,
      resolved: false,
    })
    expect(summary(next.model)).toEqual(all)

    next = await apply(next, {
      comment: 'delete',
      commentId: answer?.id ?? '',
    })
    expect(summary(next.model)[1]?.replies).toEqual(['Ann: Changed.'])
    next = await apply(next, { comment: 'delete', commentId: id })
    expect(summary(next.model)).toEqual([all[0]])
    expect(
      documentStory(next.model)
        ?.paragraphs[0]?.runs.map((run) => run.text)
        .join(''),
    ).toBe('Pay within 30 days of notice.')
  })

  it('places a new comment after what was typed, and saves the same', async () => {
    const { saved, copy } = await open()
    const [first = '', second = ''] = ids(copy.model)
    const typed = applyWordEdit(
      copy.model,
      emptyEditorState(),
      {
        type: 'replace',
        paragraphId: first,
        offset: 0,
        from: 0,
        to: 0,
        insert: 'Please ',
      },
      'new-1',
    )
    if (!typed) throw new Error('Not typed.')
    const anchor = commentAnchor(copy.model, typed.state, [
      { paragraphId: first, from: 7, to: 36 },
      { paragraphId: second, from: 0, to: 6 },
    ])
    if (!anchor) throw new Error('No anchor.')
    const batches: EditBatch[] = []
    const copies = new Map([[copy.model, copy]])
    const staged = await stageComment(
      { model: copy.model, state: typed.state, format: emptyFormatDrafts },
      { paragraphId: first, offset: 3 },
      { comment: 'add', anchor, body: 'Both?', ...by('Ann') },
      async (model, batch) => {
        const from = copies.get(model)
        if (!from) throw new Error('Unknown document.')
        const next = await editWorkingCopy(from, batch)
        copies.set(next.model, next)
        batches.push(batch)
        return next.model
      },
    )
    expect(summary(staged.model)[0]?.quote).toBe(
      'Pay within 30 days of notice. Second',
    )
    expect(staged.caret).toEqual({ paragraphId: first, offset: 3 })

    let bytes: Uint8Array = saved
    for (const batch of batches) bytes = await applyEditBatch(bytes, batch)
    expect((await openWorkingCopy(bytes)).model.comments).toEqual(
      staged.model.comments,
    )
  })

  it('follows the words as they are typed around', async () => {
    const { copy } = await open()
    const { model } = await apply(copy, add(copy.model, [11, 18]))
    const [first = ''] = ids(model)
    const anchor = model.comments[0]?.anchor
    if (!anchor) throw new Error('No anchor.')
    const typed = applyWordEdit(
      model,
      emptyEditorState(),
      {
        type: 'replace',
        paragraphId: first,
        offset: 0,
        from: 0,
        to: 3,
        insert: 'Payment due',
      },
      'new-1',
    )
    expect(typed && commentSegments(model, typed.state, anchor)).toEqual([
      { paragraphId: first, from: 19, to: 26 },
    ])
    expect(movedOffset('one two three', 'one three', 6)).toBe(5)
  })
})
