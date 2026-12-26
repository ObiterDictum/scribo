import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import { parseDocx } from '@scribo/ooxml'
import JSZip from 'jszip'

import { decidableChanges } from './change-review'
import { cleanCopy } from './document-clean-copy'
import { applyEditBatch } from './document-working-copy'
import { trackedDocx } from './tracked-docx-test-support'

const by = (id: number) =>
  `w:id="${String(id)}" w:author="Alice" w:date="2026-01-01T00:00:00Z"`
const words = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
const gone = `<w:del ${by(1)}><w:r><w:delText>old</w:delText></w:r></w:del>`
const equation = '<m:oMath><m:r><m:t>x=1</m:t></m:r></m:oMath>'
const paragraph = (id: string, inner: string, properties = '') =>
  `<w:p w14:paraId="${id}"><w:pPr>${properties}</w:pPr>${inner}</w:p>`

async function decide(
  first: string,
  decision: 'accept' | 'reject',
  properties = '',
) {
  const bytes = await trackedDocx(
    (
      paragraph('00000001', first, properties) +
      paragraph('00000002', words('After'))
    ).replaceAll(
      '<m:oMath>',
      '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">',
    ),
  )
  const { model } = await parseDocx(bytes)
  const zip = await JSZip.loadAsync(
    await applyEditBatch(bytes, {
      decision,
      changeIds: model.changes.map(({ id }) => id),
    }),
  )
  return (await zip.file('word/document.xml')?.async('string')) ?? ''
}

describe('a paragraph with no words left', () => {
  it.each([
    ['an equation', equation, 'x=1'],
    ['a content control', '<w:sdt><w:sdtContent/></w:sdt>', 'w:sdt'],
    [
      'a bookmark',
      '<w:bookmarkStart w:id="5" w:name="clause"/><w:bookmarkEnd w:id="5"/>',
      'w:bookmarkStart',
    ],
    [
      'the start of a comment',
      '<w:commentRangeStart w:id="5"/>',
      'w:commentRangeStart',
    ],
    ['the start of a permission', '<w:permStart w:id="5"/>', 'w:permStart'],
    ['a field', '<w:fldSimple w:instr="PAGE"/>', 'w:fldSimple'],
    ['a drawing', '<w:r><w:drawing/></w:r>', 'w:drawing'],
    ['an embedded object', '<w:r><w:object/></w:r>', 'w:object'],
    ['a page break', '<w:r><w:br w:type="page"/></w:r>', 'w:br'],
  ])('stays while it holds %s', async (_name, kept, expected) => {
    const xml = await decide(kept + gone, 'accept')
    expect(xml).toContain('w14:paraId="00000001"')
    expect(xml).toContain(expected)
    expect(xml).not.toContain('old')
  })

  const numbering = `<w:numPr><w:numId w:val="1"/><w:ins ${by(2)}/></w:numPr>`
  const addedMark = `<w:rPr><w:ins ${by(3)}/></w:rPr>`
  it.each([
    [
      'accepting an added equation',
      `<w:ins ${by(1)}>${equation}</w:ins>`,
      'accept',
      '',
    ],
    ['accepting an added paragraph mark', equation, 'accept', addedMark],
    ['accepting numbering', equation, 'accept', numbering],
    ['rejecting numbering', equation, 'reject', numbering],
    ['accepting numbering on a blank line', '', 'accept', numbering],
    ['rejecting numbering on a blank line', '', 'reject', numbering],
    ['accepting an added blank line', '', 'accept', addedMark],
  ] as const)('stays after %s', async (_name, inner, decision, properties) => {
    const xml = await decide(inner, decision, properties)
    expect(xml).toContain('w14:paraId="00000001"')
    if (inner) expect(xml).toContain('x=1')
  })

  it('goes when the decision took everything in it', async () => {
    expect(await decide(gone, 'accept')).not.toContain('00000001')
    expect(
      await decide(`<w:hyperlink w:anchor="a">${gone}</w:hyperlink>`, 'accept'),
    ).not.toContain('00000001')
  })
})

describe('words and a paragraph break deleted by different people', () => {
  const removed = `<w:del ${by(1)}><w:r><w:delText>Alpha</w:delText></w:r></w:del>`
  const mark = `<w:del ${by(2).replace('Alice', 'Bob')}/>`
  const body =
    paragraph('00000001', removed, `<w:rPr>${mark}</w:rPr>`) +
    paragraph('00000002', words('Beta')) +
    paragraph('00000003', words('End'))
  const pending = async (bytes: Uint8Array) =>
    (await parseDocx(bytes)).model.changes.map(({ author, text }) => [
      author,
      text,
    ])

  it.each([
    ['accept', 'Bob', [['Alice', 'Alpha']], ['00000002', '00000003']],
    ['accept', 'Alice', [['Bob', '']], ['00000001', '00000002', '00000003']],
    [
      'reject',
      'Bob',
      [['Alice', 'Alpha']],
      ['00000001', '00000002', '00000003'],
    ],
    ['reject', 'Alice', [['Bob', '']], ['00000001', '00000002', '00000003']],
  ] as const)(
    'can %s only what %s deleted, then the rest',
    async (decision, author, left, paragraphs) => {
      const bytes = await trackedDocx(body)
      const choose = async (from: Uint8Array, who?: string) =>
        applyEditBatch(from, {
          decision,
          changeIds: (await parseDocx(from)).model.changes
            .filter((change) => !who || change.author === who)
            .map(({ id }) => id),
        })
      const first = await choose(bytes, author)
      expect(await pending(first)).toEqual(left.map((item) => [...item]))
      const zip = await JSZip.loadAsync(first)
      const xml = (await zip.file('word/document.xml')?.async('string')) ?? ''
      expect(
        [...xml.matchAll(/w14:paraId="(\w+)"/gu)].map(([, id]) => id),
      ).toEqual([...paragraphs])
      expect(xml.includes(removed)).toBe(author === 'Bob')
      expect(xml.includes(mark)).toBe(author === 'Alice')
      const last = await choose(first)
      expect(await pending(last)).toEqual([])
      const whole = await choose(bytes)
      const texts = async (copy: Uint8Array) =>
        (await parseDocx(copy)).model.stories[0]?.paragraphs.map(({ runs }) =>
          runs.map(({ text }) => text).join(''),
        )
      expect(await texts(last)).toEqual(await texts(whole))
    },
  )
})

describe('accepting everything around a deletion inside an addition', () => {
  const inside = `<w:del ${by(3).replace('Alice', 'Bob')}><w:r><w:delText>Alpha</w:delText></w:r></w:del>`
  const added = paragraph(
    '00000002',
    `<w:ins ${by(1)}>${inside}</w:ins>`,
    `<w:rPr><w:del ${by(2).replace('Alice', 'Carol')}/></w:rPr>`,
  )
  const table = `<w:tbl><w:tr><w:tc>${paragraph('00000003', words('Cell'))}</w:tc></w:tr></w:tbl>`
  const everything = async (bytes: Uint8Array) => {
    const { model } = await parseDocx(bytes)
    const decided = await applyEditBatch(bytes, {
      decision: 'accept',
      changeIds: decidableChanges(model, 'accept'),
    })
    return { decided, after: (await parseDocx(decided)).model }
  }
  const texts = (model: DocumentModelWire) =>
    model.stories[0]?.paragraphs.map(({ runs }) =>
      runs.map(({ text }) => text).join(''),
    )

  it.each([
    [
      'a paragraph',
      paragraph('00000003', words('Beta')),
      [['Bob', 'Alpha']],
      ['Start', 'Beta', 'End'],
    ],
    [
      'a table',
      table,
      [
        ['Carol', ''],
        ['Bob', 'Alpha'],
      ],
      ['Start', 'Cell', 'End'],
    ],
  ])(
    'leaves it to be decided before %s',
    async (_name, following, left, expected) => {
      const bytes = await trackedDocx(
        paragraph('00000001', words('Start')) +
          added +
          following +
          paragraph('00000004', words('End')),
      )
      const first = await everything(bytes)
      expect(
        first.after.changes.map(({ author, text }) => [author, text]),
      ).toEqual(left)
      const zip = await JSZip.loadAsync(first.decided)
      expect(await zip.file('word/document.xml')?.async('string')).toContain(
        inside,
      )
      const second = await everything(first.decided)
      expect(second.after.changes).toEqual([])
      expect(texts(second.after)).toEqual(expected)
      const copy = await cleanCopy(bytes, [])
      expect(texts(copy.model)).toEqual(expected)
      expect(copy.stillShown).toBe(0)
    },
  )
})
