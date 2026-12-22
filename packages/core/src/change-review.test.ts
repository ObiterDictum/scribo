import { describe, expect, it } from 'bun:test'
import type {
  DocumentEditOperation,
  DocumentModelWire,
} from '@scribo/contracts'
import { createSyntheticDocx } from '@scribo/ooxml'

import { reviewItems, stageDecision, type ReviewItem } from './change-review'
import { emptyFormatDrafts } from './document-format-types'
import { documentStory } from './document-model-text'
import { emptyEditorState } from './document-word-edits'
import {
  applyEditBatch,
  editWorkingCopy,
  openWorkingCopy,
  type EditBatch,
  type WorkingCopy,
} from './document-working-copy'

const tracked = { author: 'Ann', date: '2026-01-01T00:00:00.000Z' }

const texts = (model: DocumentModelWire) =>
  documentStory(model)?.paragraphs.map((paragraph) =>
    paragraph.runs.map((run) => run.text).join(''),
  )

const summary = (model: DocumentModelWire) =>
  reviewItems(model).map(({ kind, text, replaced }) => [kind, text, replaced])

/** A lease of three paragraphs with some tracked edits made to it. */
async function edited(
  edits: (
    paragraphs: { id: string; runId: string }[],
  ) => DocumentEditOperation[],
) {
  const saved = await createSyntheticDocx([
    { text: 'Pay within 30 days of notice.', paraId: '1AAAAAAA' },
    { text: 'Second.', paraId: '1BBBBBBB' },
    { text: 'Third.', paraId: '1CCCCCCC' },
  ])
  const copy = await openWorkingCopy(saved)
  const paragraphs = (documentStory(copy.model)?.paragraphs ?? []).map(
    ({ id, runs }) => ({ id, runId: runs[0]?.id ?? '' }),
  )
  return {
    saved,
    copy: await editWorkingCopy(copy, {
      tracked,
      operations: edits(paragraphs),
    }),
  }
}

function stager(start: WorkingCopy) {
  const copies = new Map([[start.model, start]])
  let last = start
  return {
    stage: async (model: DocumentModelWire, batch: EditBatch) => {
      const copy = copies.get(model)
      if (!copy) throw new Error('Unknown document.')
      last = await editWorkingCopy(copy, batch)
      copies.set(last.model, last)
      return last.model
    },
    last: () => last,
  }
}

async function decide(
  copy: WorkingCopy,
  decision: 'accept' | 'reject',
  pick: (items: ReviewItem[]) => ReviewItem[] = (items) => items,
) {
  const { stage } = stager(copy)
  const changeIds = pick(reviewItems(copy.model)).flatMap(
    (item) => item.changeIds,
  )
  const { model } = await stageDecision(
    { model: copy.model, state: emptyEditorState(), format: emptyFormatDrafts },
    null,
    { decision, changeIds },
    stage,
  )
  return model
}

const replaceDays = ([first]: { runId: string }[]): DocumentEditOperation[] => [
  {
    type: 'replace_run_text',
    runId: first?.runId ?? '',
    text: 'Pay within 60 days of notice.',
  },
]

describe('the changes to review', () => {
  it('shows words typed over others as one change', async () => {
    const { copy } = await edited(replaceDays)
    expect(summary(copy.model)).toEqual([['replaced', '60', '30']])
    expect(texts(await decide(copy, 'accept'))?.[0]).toContain('60 days')
    expect(texts(await decide(copy, 'reject'))?.[0]).toContain('30 days')
  })

  it('keeps changes to different paragraphs apart', async () => {
    const { copy } = await edited((paragraphs) => [
      ...replaceDays(paragraphs),
      {
        type: 'replace_run_text',
        runId: paragraphs[2]?.runId ?? '',
        text: 'Third and last.',
      },
      {
        type: 'set_paragraph_format',
        paragraphId: paragraphs[1]?.id ?? '',
        alignment: 'center',
      },
    ])
    expect(summary(copy.model).map(([kind]) => kind)).toEqual([
      'replaced',
      'formatted',
      'added',
    ])
    const model = await decide(copy, 'reject', (items) => items.slice(2))
    expect(texts(model)?.[2]).toBe('Third.')
    expect(reviewItems(model)).toHaveLength(2)
  })
})

describe('deciding on a change', () => {
  it('leaves no empty paragraph behind', async () => {
    const added = await edited(([first]) => [
      {
        type: 'insert_paragraph_after',
        paragraphId: first?.id ?? '',
        text: 'New clause.',
      },
    ])
    expect(texts(await decide(added.copy, 'reject'))).toHaveLength(3)
    expect(texts(await decide(added.copy, 'accept'))).toHaveLength(4)

    const deleted = await edited((paragraphs) => [
      { type: 'delete_paragraph', paragraphId: paragraphs[1]?.id ?? '' },
    ])
    expect(texts(await decide(deleted.copy, 'accept'))).toEqual([
      'Pay within 30 days of notice.',
      'Third.',
    ])
    expect(texts(await decide(deleted.copy, 'reject'))).toHaveLength(3)
  })

  it('keeps what has been typed since, tracked if asked', async () => {
    const { copy } = await edited(replaceDays)
    const third = documentStory(copy.model)?.paragraphs[2]
    const run = third?.runs[0]
    if (!third || !run) throw new Error('No third paragraph.')
    const state = {
      ...emptyEditorState(),
      drafts: { [run.id]: 'Third, typed.' },
    }
    for (const by of [undefined, { ...tracked, author: 'Ben' }]) {
      const { stage } = stager(copy)
      const { model, caret } = await stageDecision(
        { model: copy.model, state, format: emptyFormatDrafts },
        { paragraphId: third.id, offset: 4 },
        {
          decision: 'accept',
          changeIds: reviewItems(copy.model).flatMap((item) => item.changeIds),
        },
        stage,
        by,
      )
      expect(caret).toEqual({ paragraphId: third.id, offset: 4 })
      expect(texts(model)?.[0]).toContain('60 days')
      expect(reviewItems(model).map((item) => item.author)).toEqual(
        by ? ['Ben'] : [],
      )
    }
  })

  it('comes to the same document when it is saved', async () => {
    const { saved, copy } = await edited((paragraphs) => [
      ...replaceDays(paragraphs),
      { type: 'delete_paragraph', paragraphId: paragraphs[1]?.id ?? '' },
    ])
    const { stage, last } = stager(copy)
    await stageDecision(
      {
        model: copy.model,
        state: emptyEditorState(),
        format: emptyFormatDrafts,
      },
      null,
      {
        decision: 'accept',
        changeIds: reviewItems(copy.model).flatMap((item) => item.changeIds),
      },
      stage,
    )
    let bytes = saved
    for (const batch of last().batches)
      bytes = await applyEditBatch(bytes, batch)
    const again = await openWorkingCopy(bytes)
    expect(again.model).toEqual(last().model)
    expect(reviewItems(again.model)).toEqual([])
  })
})
