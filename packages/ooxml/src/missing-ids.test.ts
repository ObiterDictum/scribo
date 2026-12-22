import { describe, expect, it } from 'bun:test'
import type { DocumentEditOperation } from '@scribo/contracts'
import JSZip from 'jszip'

import {
  applyDocumentEdits,
  canonicaliseParagraphIdentities,
  createBlankDocx,
  fillMissingIds,
  isParagraphId,
  parseDocx,
  serialiseDocx,
} from './index'

const TAG = /<w:(?:p|tr)(?=[\s/>])[^>]*>/gu
const TEXT_PARTS = /^word\/(?:document|header\d*|footer\d*|footnotes)\.xml$/u

async function saved(
  bytes: Uint8Array,
  operations: readonly DocumentEditOperation[] = [],
) {
  const document = await parseDocx(bytes)
  if (operations.length > 0) applyDocumentEdits(document, operations)
  canonicaliseParagraphIdentities(document)
  fillMissingIds(document)
  return serialiseDocx(document)
}

const paragraphsOf = async (bytes: Uint8Array) =>
  (await parseDocx(bytes)).model.stories[0]!.paragraphs

/** The ids Word would read, and how many rows and paragraphs have none. */
async function idsIn(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes)
  const ids: string[] = []
  let missing = 0
  for (const name of Object.keys(zip.files)) {
    if (!TEXT_PARTS.test(name)) continue
    const xml = await zip.file(name)!.async('string')
    for (const [tag] of xml.matchAll(TAG)) {
      const id = /w14:paraId="([^"]*)"/u.exec(tag)?.[1]
      if (isParagraphId(id)) ids.push(id)
      else missing += 1
    }
    if (ids.length > 0) expect(xml).toContain('xmlns:w14=')
  }
  return { ids, missing }
}

async function withBody(body: string) {
  const zip = await JSZip.loadAsync(await createBlankDocx())
  const xml = await zip.file('word/document.xml')!.async('string')
  zip.file(
    'word/document.xml',
    xml.replace(/<w:body>[\s\S]*?(?=<w:sectPr|<\/w:body>)/u, `<w:body>${body}`),
  )
  return zip.generateAsync({ type: 'uint8array' })
}

const paragraph = (id: string, text: string) =>
  `<w:p${id && ` w14:paraId="${id}"`}><w:r><w:t>${text}</w:t></w:r></w:p>`
const row = (id: string, cell: string) =>
  `<w:tr${id && ` w14:paraId="${id}"`}><w:tc>${cell}</w:tc></w:tr>`
const table = (...rows: string[]) =>
  `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>${rows.join('')}</w:tbl>`

describe('ids that Word keeps', () => {
  it('are on every row and paragraph of a table that was put in and added to', async () => {
    const blank = await createBlankDocx()
    const [first] = await paragraphsOf(blank)
    const inserted = await saved(blank, [
      { type: 'insert_table', paragraphId: first!.id, rows: 2, columns: 2 },
    ])
    const one = await idsIn(inserted)
    expect(one.missing).toBe(0)
    expect(new Set(one.ids).size).toBe(one.ids.length)

    const cell = (await paragraphsOf(inserted)).at(-2)!
    const grown = await idsIn(
      await saved(inserted, [
        { type: 'insert_table_row', paragraphId: cell.id, position: 'after' },
      ]),
    )
    expect(grown.missing).toBe(0)
    expect(grown.ids).toEqual(expect.arrayContaining(one.ids))
    expect(grown.ids.length).toBe(one.ids.length + 3)
    expect(new Set(grown.ids).size).toBe(grown.ids.length)
  })

  it('replace only those Word would not read', async () => {
    const file = await withBody(
      paragraph('00000001', 'One') +
        paragraph('E6000001', 'Two') +
        table(
          row('', paragraph('00000003', 'Three')),
          row('00000004', paragraph('00000005', 'Four')),
        ) +
        paragraph('00000006', 'Five'),
    )
    const { ids, missing } = await idsIn(await saved(file))
    expect(missing).toBe(0)
    expect(ids).toHaveLength(7)
    expect(new Set(ids).size).toBe(7)
    for (const kept of [1, 3, 4, 5, 6]) expect(ids).toContain(`0000000${kept}`)
    // Made again, as when a working copy is saved, they are the same.
    expect((await idsIn(await saved(file))).ids).toEqual(ids)
  })

  it('leave a file alone that has them all', async () => {
    const file = await saved(
      await withBody(
        paragraph('', 'One') + table(row('', paragraph('', 'Two'))),
      ),
    )
    const again = await saved(file)
    expect((await idsIn(again)).ids).toEqual((await idsIn(file)).ids)
  })
})
