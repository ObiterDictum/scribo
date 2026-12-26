import { describe, expect, it } from 'bun:test'
import type {
  DocumentEditOperation,
  DocumentModelWire,
} from '@scribo/contracts'
import { createSyntheticDocx, parseDocx, serialiseDocx } from '@scribo/ooxml'

import {
  canDecide,
  changesLeftForWord,
  decidableChanges,
  reviewItems,
  stageDecision,
  type ReviewItem,
} from './change-review'
import { emptyFormatDrafts } from './document-format-types'
import { documentStory } from './document-model-text'
import { emptyEditorState, holdsTrackedChanges } from './document-word-edits'
import {
  applyEditBatch,
  editWorkingCopy,
  openWorkingCopy,
  type EditBatch,
  type WorkingCopy,
} from './document-working-copy'
import { trackedDocx } from './tracked-docx-test-support'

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
  it('takes back a paragraph typed at the end as one change', async () => {
    const { copy } = await edited((paragraphs) => [
      {
        type: 'insert_paragraph_after',
        paragraphId: paragraphs[2]?.id ?? '',
        text: 'Fourth.',
        alignment: 'center',
      },
    ])
    expect(summary(copy.model)).toEqual([['added', 'Fourth.', undefined]])
    // The paragraph before it can still be edited as a whole.
    const third = documentStory(copy.model)?.paragraphs[2]?.id ?? ''
    expect(holdsTrackedChanges(copy.model, third)).toBe(false)
    const rejected = await decide(copy, 'reject')
    expect(texts(rejected)?.[2]).toBe('Third.')
    expect(documentStory(rejected)?.paragraphs[2]?.id).toBe(third)
    expect(texts(rejected)).toHaveLength(3)
    expect(reviewItems(rejected)).toEqual([])
    expect(texts(await decide(copy, 'accept'))?.at(-1)).toBe('Fourth.')
  })

  it('shows a moved paragraph once and decides all of it', async () => {
    const by = 'w:author="Ann" w:date="2026-01-01T00:00:00Z"'
    const side = (name: 'From' | 'To', id: number) =>
      `<w:p><w:pPr><w:rPr><w:move${name} w:id="${id}" ${by}/></w:rPr></w:pPr><w:move${name}RangeStart w:id="${id + 1}" w:name="m" ${by}/><w:move${name} w:id="${id + 2}" ${by}><w:r><w:t>Second.</w:t></w:r></w:move${name}></w:p><w:move${name}RangeEnd w:id="${id + 1}"/>`
    const kept = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`
    const document = await parseDocx(await createSyntheticDocx([{ text: '' }]))
    const part = document.sourceParts.get('word/document.xml')
    if (!part) throw new Error('No document part.')
    part.overlay = {
      source: `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${kept('First.')}${side('From', 1)}${kept('Third.')}${side('To', 11)}${kept('Fourth.')}</w:body></w:document>`,
      replacements: new Map(),
    }
    part.dirty = true
    const copy = await openWorkingCopy(await serialiseDocx(document))
    expect(summary(copy.model)).toEqual([['moved', 'Second.', undefined]])
    expect(reviewItems(copy.model)[0]?.undecidable).toBe(false)
    expect(texts(await decide(copy, 'accept'))).toEqual([
      'First.',
      'Third.',
      'Second.',
      'Fourth.',
    ])
    expect(texts(await decide(copy, 'reject'))).toEqual([
      'First.',
      'Second.',
      'Third.',
      'Fourth.',
    ])
  })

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

// The app also decides changes where there is no browser to read tables with.
describe('changes in a document with a table', () => {
  it('are decided, and an emptied cell keeps its paragraph', async () => {
    const start = await editWorkingCopy(
      await openWorkingCopy(
        await createSyntheticDocx([
          { text: 'Before.', paraId: '1AAAAAAA' },
          { table: { rows: 1, columns: 1 } },
          { text: 'After.', paraId: '1BBBBBBB' },
        ]),
      ),
      [],
    )
    const [before = '', cell = ''] =
      documentStory(start.model)?.paragraphs.map(({ id }) => id) ?? []
    const typed = await editWorkingCopy(start, {
      tracked,
      operations: [
        { type: 'insert_paragraph_after', paragraphId: cell, text: 'In it.' },
        { type: 'delete_paragraph', paragraphId: before },
      ],
    })
    expect(typed.model.changes).not.toEqual([])
    expect(texts(await decide(typed, 'reject'))).toEqual([
      'Before.',
      '',
      'After.',
    ])
  })
})

describe('tracked rows', () => {
  const by = 'w:author="Alice" w:date="2026-01-01T00:00:00Z"'
  const paragraph = (id: string, inner: string) =>
    `<w:p w14:paraId="${id}">${inner}</w:p>`
  const row = (id: string, text: string, properties: string) =>
    `<w:tr><w:trPr>${properties}</w:trPr><w:tc><w:tcPr/>${paragraph(id, `<w:r><w:t>${text}</w:t></w:r>`)}</w:tc></w:tr>`
  const open = async () =>
    openWorkingCopy(
      await trackedDocx(
        `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/></w:tblGrid>${
          row('00000001', 'Kept', '') +
          row('00000002', 'Old', `<w:del w:id="1" ${by}/>`) +
          row('00000003', 'New', `<w:ins w:id="2" ${by}/>`)
        }</w:tbl>${paragraph('00000004', `<w:ins w:id="3" ${by}><w:r><w:t>After</w:t></w:r></w:ins>`)}`,
      ),
    )

  it('are named as rows, each on its own', async () => {
    const { model } = await open()
    expect(
      reviewItems(model).map(({ kind, text, subject, subjectText }) => [
        kind,
        text,
        subject,
        subjectText,
      ]),
    ).toEqual([
      ['deleted', '', 'table-row', 'Old'],
      ['added', '', 'table-row', 'New'],
      ['added', 'After', undefined, undefined],
    ])
  })

  it('go or stay with what was decided, one at a time or together', async () => {
    const start = await open()
    expect(texts(await decide(start, 'accept'))).toEqual([
      'Kept',
      'New',
      'After',
    ])
    expect(texts(await decide(start, 'reject'))?.slice(0, 2)).toEqual([
      'Kept',
      'Old',
    ])
    const accepted = await decide(start, 'accept', ([first]) =>
      first ? [first] : [],
    )
    expect(texts(accepted)).toEqual(['Kept', 'New', ''])
    expect(reviewItems(accepted)).toHaveLength(2)
    expect(texts(start.model)).toEqual(['Kept', 'Old', 'New', ''])
  })
})

describe('changes that can’t all be decided', () => {
  const by = 'w:author="Bob" w:date="2026-01-01T00:00:00Z"'
  const words = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
  const paragraph = (inner: string) => `<w:p>${inner}</w:p>`
  const cell = (text: string, properties = '') =>
    `<w:tc><w:tcPr>${properties}</w:tcPr>${paragraph(words(text))}</w:tc>`
  const row = (cells: string, marks = '') =>
    `<w:tr><w:trPr>${marks}</w:trPr>${cells}</w:tr>`
  const table = (...rows: string[]) => `<w:tbl>${rows.join('')}</w:tbl>`
  const del = (id: number) => `<w:del w:id="${id}" ${by}/>`
  const ins = (id: number, inner = '') =>
    inner
      ? `<w:ins w:id="${id}" ${by}>${inner}</w:ins>`
      : `<w:ins w:id="${id}" ${by}/>`
  const open = async (body: string) => openWorkingCopy(await trackedDocx(body))

  it('still lists the deleted cell once every other change is accepted', async () => {
    const copy = await open(
      table(
        row(cell('Kept') + cell('Cell', `<w:cellDel w:id="1" ${by}/>`)),
        row(cell('Gone') + cell('Too'), del(2)),
      ) + paragraph(''),
    )
    const model = await decide(copy, 'accept')
    expect(texts(model)).toEqual(['Kept', 'Cell', ''])
    expect(reviewItems(model)).toEqual([])
    expect(changesLeftForWord(model)).toEqual([
      { reason: 'table-cell', author: 'Bob', count: 1 },
    ])
  })

  it('says which decision a paragraph break before a table refuses', async () => {
    const { model } = await open(
      `<w:p><w:pPr><w:rPr>${del(1)}</w:rPr></w:pPr>${words('A')}</w:p>` +
        table(row(cell('B'))) +
        paragraph(''),
    )
    const [item] = reviewItems(model)
    expect(item).toMatchObject({ undecidable: false, refuses: 'accept' })
    expect(item && canDecide(item, 'accept')).toBe(false)
    expect(item && canDecide(item, 'reject')).toBe(true)
  })

  it.each([
    ['accept', ['Kept new', 'Bold', 'Moved']],
    ['reject', ['Kept ', 'Bold']],
  ] as const)(
    'can %s everything beside formatting whose earlier state is missing',
    async (decision, expected) => {
      const bytes = await trackedDocx(
        paragraph(words('Kept ') + ins(1, words('new'))) +
          paragraph(
            `<w:r><w:rPr><w:b/><w:rPrChange w:id="2" ${by}><w:pPr/></w:rPrChange></w:rPr><w:t>Bold</w:t></w:r>`,
          ) +
          paragraph(`<w:moveTo w:id="3" ${by}>${words('Moved')}</w:moveTo>`) +
          paragraph(words('End')),
      )
      const { model } = await openWorkingCopy(bytes)
      expect(model.changes.map(({ undecidable }) => undecidable)).toEqual([
        undefined,
        'missing-property-snapshot',
        'unsupported-move',
      ])
      const decided = await applyEditBatch(bytes, {
        decision,
        changeIds: decidableChanges(model, decision),
      })
      const after = (await openWorkingCopy(decided)).model
      expect(texts(after)).toEqual([...expected, 'End'])
      expect(after.changes.map(({ undecidable }) => undecidable)).toEqual([
        'missing-property-snapshot',
      ])
    },
  )

  const others = (count: number) =>
    paragraph(
      Array.from({ length: count }, (_, index) =>
        ins(index + 100, words('+')),
      ).join(''),
    )
  const nested = (id: number, text: string) =>
    ins(
      id,
      `<w:del w:id="${id + 1}" ${by}><w:r><w:delText>${text}</w:delText></w:r></w:del>`,
    )
  const broken = (id: number, inner: string, kind = 'del') =>
    `<w:p><w:pPr><w:rPr><w:${kind} w:id="${id}" ${by}/></w:rPr></w:pPr>${inner}</w:p>`
  const shapes = {
    'a table':
      broken(1, words('Live') + nested(2, 'One')) +
      paragraph(words('Next')) +
      broken(4, nested(5, 'Two') + nested(7, 'Three')) +
      table(row(cell('Cell'))),
    'a paragraph':
      broken(1, nested(2, 'One')) +
      broken(4, nested(5, 'Two') + nested(7, 'Three')) +
      paragraph(words('Next')),
    'added breaks':
      broken(1, words('Live') + nested(2, 'One'), 'ins') +
      broken(4, nested(5, 'Two') + nested(7, 'Three'), 'ins') +
      paragraph(words('Next')),
    'a deleted break with only formatting before it':
      broken(1, words('Live'), 'ins') +
      `<w:p><w:pPr><w:rPr>${ins(2)}${del(3)}</w:rPr></w:pPr>${[4, 5].map((id) => `<w:r><w:rPr><w:rPrChange w:id="${id}" ${by}><w:rPr/></w:rPrChange></w:rPr></w:r>`).join('')}</w:p>` +
      broken(6, nested(7, 'One')) +
      paragraph(words('Next')),
    'an added row':
      broken(1, nested(2, 'One')) +
      broken(4, nested(5, 'Two')) +
      table(row(cell('Added'), ins(7)), row(cell('Cell'))),
    'a deleted row':
      broken(1, nested(2, 'One')) +
      broken(4, nested(5, 'Two')) +
      table(row(cell('Gone'), del(7)), row(cell('Cell'))),
    'a row that goes':
      broken(1, words('Live') + nested(2, 'One')) +
      `<w:tbl><w:tr><w:trPr>${ins(4)}${del(5)}</w:trPr>${cell('Cell')}</w:tr></w:tbl>` +
      broken(6, nested(7, 'Two'), 'ins') +
      paragraph(ins(9, words('Next'))),
  }

  it.each(
    Object.entries(shapes).flatMap(([name, body]) =>
      (['accept', 'reject'] as const).map(
        (decision) => [decision, name, body] as const,
      ),
    ),
  )(
    'comes to the same to %s everything in batches before %s',
    async (decision, _name, body) => {
      const outcome = (model: DocumentModelWire) => ({
        texts: texts(model)?.filter((text) => !text.startsWith('+')),
        left: model.changes.map(({ ooxmlId, text }) => [ooxmlId, text]),
      })
      const whole = outcome(
        await decide(await open(body + others(1)), decision),
      )
      // Leave six, four, two or no slots in the first batch. These cover
      // the distinct splits between the row, the breaks and their words.
      for (const count of [494, 496, 498, 500])
        expect([
          count,
          outcome(await decide(await open(body + others(count)), decision)),
        ]).toEqual([count, whole])
    },
    60_000,
  )

  it.each(['accept', 'reject'] as const)(
    'can %s a run of joined paragraphs longer than a batch',
    async (decision) => {
      const joined = (count: number) =>
        Array.from({ length: count }, (_, index) =>
          broken(
            index * 4 + 1,
            index === 1
              ? nested(index * 4 + 2, 'Kept')
              : `<w:del w:id="${index * 4 + 2}" ${by}><w:r><w:delText>-</w:delText></w:r></w:del>`,
          ),
        ).join('') + table(row(cell('Cell')))
      const outcome = async (count: number) => {
        const model = await decide(await open(joined(count)), decision)
        return {
          texts: texts(model)?.filter((text) => text !== '-'),
          left: model.changes.map(({ ooxmlId, text }) => [ooxmlId, text]),
        }
      }
      expect(await outcome(260)).toEqual(await outcome(4))
    },
    60_000,
  )

  describe('a deletion before a break and a tracked row', () => {
    const deleted = `<w:del w:id="2" ${by}><w:r><w:delText>Original</w:delText></w:r></w:del>`
    const openWith = (mark: string) =>
      open(
        paragraph(words('Start')) +
          broken(1, deleted) +
          table(row(cell('Row'), mark), row(cell('Cell'))) +
          paragraph(words('End')),
      )
    const choose = async (
      copy: WorkingCopy,
      decision: 'accept' | 'reject',
      everything = false,
      ...sourceIds: string[]
    ) => {
      const staged = stager(copy)
      const { undecidedIds } = await stageDecision(
        {
          model: copy.model,
          state: emptyEditorState(),
          format: emptyFormatDrafts,
        },
        null,
        {
          decision,
          changeIds: copy.model.changes
            .filter(
              ({ ooxmlId }) =>
                sourceIds.length === 0 || sourceIds.includes(ooxmlId ?? ''),
            )
            .map(({ id }) => id),
          everything,
        },
        staged.stage,
      )
      return { copy: staged.last(), undecidedIds }
    }

    it.each([
      ['added', ins(3)],
      ['deleted', del(3)],
    ])(
      'keeps the words when the break is tried before the %s row',
      async (_name, mark) => {
        const copy = await openWith(mark)
        for (const everything of [true, false]) {
          await expect(
            choose(copy, 'accept', everything, '1'),
          ).rejects.toMatchObject({
            code: 'invalid-tracked-change-decision',
            reason: 'undecided-table-row',
          })
          const rejected = await choose(copy, 'reject', everything)
          expect(texts(rejected.copy.model)).toContain('Original')
          expect(rejected.copy.model.changes).toEqual([])
          const accepted = await choose(copy, 'accept', everything)
          expect(texts(accepted.copy.model)).toEqual(
            mark === ins(3)
              ? ['Start', 'Row', 'Cell', 'End']
              : ['Start', 'Cell', 'End'],
          )
          expect(accepted.copy.model.changes).toEqual([])
          expect(accepted.undecidedIds).toEqual([])
        }
        for (const row of ['accept', 'reject'] as const) {
          const decided = await choose(copy, row, false, '3')
          const joined = await choose(decided.copy, 'accept', false, '1')
          expect(
            joined.copy.model.changes.map(({ ooxmlId }) => ooxmlId),
          ).toEqual(['2'])
          const after = await choose(joined.copy, 'reject', true)
          expect(texts(after.copy.model)?.join('|')).toContain('Original')
        }
      },
    )

    it('lists the break when it has to wait for the row', async () => {
      const copy = await open(
        broken(1, nested(2, 'One')) +
          table(row(cell('Row'), ins(4)), row(cell('Cell'))) +
          paragraph(words('End')),
      )
      for (const everything of [true, false]) {
        const { copy: after, undecidedIds } = await choose(
          copy,
          'accept',
          everything,
          '1',
          '2',
        )
        const left = after.model.changes.filter(({ id }) =>
          undecidedIds.includes(id),
        )
        expect(left.map(({ ooxmlId }) => ooxmlId).sort()).toEqual(
          everything ? [] : ['1', '3'],
        )
        expect(after.model.changes.map(({ ooxmlId }) => ooxmlId)).toContain('4')
      }
    })
  })

  it('lists what a decision leaves that was not chosen or known before', async () => {
    const copy = await open(
      paragraph(ins(4, words('Other'))) + broken(1, nested(2, 'One')),
    )
    const { stage } = stager(copy)
    const chosen = copy.model.changes.filter(({ ooxmlId }) => ooxmlId !== '4')
    const { model, undecidedIds } = await stageDecision(
      {
        model: copy.model,
        state: emptyEditorState(),
        format: emptyFormatDrafts,
      },
      null,
      { decision: 'accept', changeIds: chosen.map(({ id }) => id) },
      stage,
    )
    const left = model.changes.filter(({ id }) => undecidedIds.includes(id))
    expect(left.map(({ ooxmlId }) => ooxmlId).sort()).toEqual(['1', '3'])
    expect(model.changes).toHaveLength(3)
  })

  it.each([
    ['a paragraph', paragraph(words('Beta')), ['Start', 'Beta', 'End']],
    ['a table', table(row(cell('Cell'))), ['Start', 'Cell', 'End']],
  ])(
    'takes a deletion inside an addition too, as Word’s Accept All does, before %s',
    async (_name, after, expected) => {
      const copy = await open(
        paragraph(words('Start')) +
          broken(1, nested(2, 'One')) +
          after +
          paragraph(words('End')),
      )
      const accept = (everything: boolean) =>
        stageDecision(
          {
            model: copy.model,
            state: emptyEditorState(),
            format: emptyFormatDrafts,
          },
          null,
          {
            decision: 'accept',
            changeIds: copy.model.changes.map(({ id }) => id),
            everything,
          },
          stager(copy).stage,
        )
      const all = await accept(true)
      expect(texts(all.model)).toEqual(expected)
      expect(all.model.changes).toEqual([])
      expect(all.undecidedIds).toEqual([])
      const chosen = await accept(false)
      expect(chosen.model.changes.map(({ ooxmlId }) => ooxmlId)).toEqual(['3'])
      expect(chosen.undecidedIds).toHaveLength(1)
    },
  )

  it('leaves what wasn’t chosen when it accepts everything it was given', async () => {
    const copy = await open(
      paragraph(nested(2, 'One') + ins(4, words('Other'))),
    )
    const { model, undecidedIds } = await stageDecision(
      {
        model: copy.model,
        state: emptyEditorState(),
        format: emptyFormatDrafts,
      },
      null,
      {
        decision: 'accept',
        changeIds: copy.model.changes
          .filter(({ ooxmlId }) => ooxmlId === '2')
          .map(({ id }) => id),
        everything: true,
      },
      stager(copy).stage,
    )
    expect(model.changes.map(({ ooxmlId }) => ooxmlId)).toEqual(['4'])
    expect(undecidedIds).toEqual([])
  })

  it('can accept more than one batch when it starts between a break and its words', async () => {
    const added = Array.from({ length: 499 }, (_, index) =>
      paragraph(words('K') + ins(index + 10, words('+'))),
    ).join('')
    const copy = await open(
      paragraph(words('First')) +
        `<w:p><w:pPr><w:rPr>${del(1)}</w:rPr></w:pPr><w:del w:id="2" ${by}><w:r><w:delText>Gone</w:delText></w:r></w:del></w:p>` +
        table(row(cell('Kept'))) +
        added,
    )
    const model = await decide(copy, 'accept')
    expect(model.changes).toEqual([])
    expect(texts(model)?.slice(0, 3)).toEqual(['First', 'Kept', 'K+'])
  })

  it.each(['accept', 'reject'] as const)(
    'can %s more than one batch when it starts between a row’s two marks',
    async (decision) => {
      const others = Array.from({ length: 499 }, (_, index) =>
        paragraph(words('K') + ins(index + 10, words('+'))),
      ).join('')
      const copy = await open(
        table(
          row(cell('Kept')),
          row(cell('Gone'), ins(1) + `<w:del w:id="2" ${by}/>`),
        ) + others,
      )
      expect(copy.model.changes).toHaveLength(501)
      const model = await decide(copy, decision)
      expect(model.changes).toEqual([])
      expect(texts(model)?.slice(0, 2)).toEqual([
        'Kept',
        decision === 'accept' ? 'K+' : 'K',
      ])
    },
  )

  it('keeps rows apart from what is beside them in the same paragraph', async () => {
    const box = (...rows: string[]) =>
      `<w:r><w:pict><w:txbxContent>${table(...rows, row(cell('Kept')))}${paragraph('')}</w:txbxContent></w:pict></w:r>`
    const { model } = await open(
      paragraph(
        `<w:pPr><w:rPr>${del(9)}</w:rPr></w:pPr>` +
          box(row(cell('One'), del(1)), row(cell('Two'), del(2))) +
          `<w:del w:id="3" ${by}><w:r><w:delText>words</w:delText></w:r></w:del>` +
          box(row(cell('Three'), del(4))),
      ),
    )
    expect(
      new Set(model.changes.map(({ paragraphId }) => paragraphId)).size,
    ).toBe(1)
    expect(
      reviewItems(model).map(({ text, subjectText, changeIds }) => [
        subjectText ?? text,
        changeIds.length,
      ]),
    ).toEqual([
      ['', 1],
      ['One', 1],
      ['Two', 1],
      ['words', 1],
      ['Three', 1],
    ])
  })
})
