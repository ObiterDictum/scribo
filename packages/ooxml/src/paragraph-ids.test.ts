import { describe, expect, it } from 'bun:test'
import type { DocumentEditOperation } from '@scribo/contracts'

import {
  applyDocumentEdits,
  canonicaliseParagraphIdentities,
  createSyntheticDocx,
  parseDocx,
  serialiseDocx,
} from './index'

type Clause = { text: string; paraId?: string }
type Edit = (ids: string[]) => DocumentEditOperation[]

const main = async (bytes: Uint8Array) =>
  (await parseDocx(bytes)).model.stories.find(({ kind }) => kind === 'document')
    ?.paragraphs ?? []
const idsByText = async (bytes: Uint8Array) =>
  Object.fromEntries(
    (await main(bytes)).map((paragraph) => [
      paragraph.runs.map(({ text }) => text).join(''),
      paragraph.sourceParaId ?? '',
    ]),
  )

async function edited(bytes: Uint8Array, edit?: Edit) {
  const document = await parseDocx(bytes)
  if (edit) {
    const ids = (await main(bytes)).map(({ id }) => id)
    applyDocumentEdits(document, edit(ids))
  }
  canonicaliseParagraphIdentities(document)
  return serialiseDocx(document)
}

const clauses: Clause[] = [
  { text: 'Payment is due.' },
  { text: 'Goods are delivered.' },
  { text: 'Terms are secret.' },
]
const addAfter =
  (at: number, text: string): Edit =>
  (ids) => [
    { type: 'insert_paragraph_after', paragraphId: ids[at] ?? '', text },
  ]

describe('ids for paragraphs that have none', () => {
  it('are the same in two copies that were edited differently', async () => {
    const file = await createSyntheticDocx(clauses)
    const untouched = await idsByText(await edited(file))
    const one = await idsByText(await edited(file, addAfter(0, 'Interest.')))
    const other = await idsByText(
      await edited(file, (ids) => [
        { type: 'delete_paragraph', paragraphId: ids[0] ?? '' },
      ]),
    )
    expect(one).toMatchObject(untouched)
    expect(untouched).toMatchObject(other)
  })

  it('differ for clauses added to two copies, however they were added', async () => {
    const file = await edited(await createSyntheticDocx(clauses))
    const added: Edit[] = [
      addAfter(0, 'Interest.'),
      addAfter(0, 'Arbitration.'),
      addAfter(2, 'Interest.'),
      (ids) => [
        { type: 'split_paragraph', paragraphId: ids[0] ?? '', offset: 8 },
      ],
      (ids) => [
        { type: 'split_paragraph', paragraphId: ids[1] ?? '', offset: 6 },
      ],
    ]
    const before = new Set(Object.values(await idsByText(file)))
    const fresh: string[] = []
    for (const edit of added) {
      const after = Object.values(await idsByText(await edited(file, edit)))
      fresh.push(...after.filter((id) => !before.has(id)))
    }
    expect(fresh).toHaveLength(added.length)
    expect(new Set(fresh).size).toBe(added.length)
  })

  it('are not those of a clause that was deleted', async () => {
    const file = await edited(await createSyntheticDocx(clauses))
    const gone = await edited(file, (ids) => [
      { type: 'delete_paragraph', paragraphId: ids[1] ?? '' },
    ])
    const after = await idsByText(await edited(gone, addAfter(1, 'Notices.')))
    expect(Object.values(await idsByText(file))).not.toContain(
      after['Notices.'],
    )
  })

  it('come out the same when the same edits are applied again', async () => {
    const file = await createSyntheticDocx(clauses)
    const edit = addAfter(1, 'Notices.')
    expect(await idsByText(await edited(file, edit))).toEqual(
      await idsByText(await edited(file, edit)),
    )
  })

  it('tell equal paragraphs apart, and are ones that Word accepts', async () => {
    const file = await edited(
      await createSyntheticDocx(Array.from({ length: 40 }, () => 'Same.')),
    )
    const ids = (await main(file)).map(({ sourceParaId }) => sourceParaId ?? '')
    expect(new Set(ids).size).toBe(40)
    for (const id of ids) {
      const value = Number.parseInt(id, 16)
      expect(value > 0 && value < 0x80000000).toBe(true)
    }
  })
})
