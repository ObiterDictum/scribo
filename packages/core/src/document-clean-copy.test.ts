import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import { createSyntheticDocx, parseDocx } from '@scribo/ooxml'

import { cleanCopy, paragraphInCleanCopy } from './document-clean-copy'
import { emptyFormatDrafts } from './document-format-types'
import { documentStory } from './document-model-text'
import { layoutDocument } from './document-page-engine'
import { documentNoteNumbers, documentNotes } from './document-page-notes'
import { emptyEditorState } from './document-word-edits'
import { trackedDocx } from './tracked-docx-test-support'

const by = 'w:author="Ann" w:date="2026-01-01T00:00:00Z"'
const words = (text: string) =>
  `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`
const gone = (text: string, id = 1) =>
  `<w:del w:id="${id}" ${by}><w:r><w:delText xml:space="preserve">${text}</w:delText></w:r></w:del>`
const added = (text: string, id = 2) =>
  `<w:ins w:id="${id}" ${by}>${words(text)}</w:ins>`
const paragraph = (id: string, inner: string, properties = '') =>
  `<w:p w14:paraId="${id}"><w:pPr>${properties}</w:pPr>${inner}</w:p>`
const deletedMark = `<w:rPr><w:del w:id="9" ${by}/></w:rPr>`
const cell = (inner: string, properties = '') =>
  `<w:tc><w:tcPr>${properties}</w:tcPr>${inner}</w:tc>`
const row = (cells: string, properties = '') =>
  `<w:tr><w:trPr>${properties}</w:trPr>${cells}</w:tr>`
const table = (rows: string) =>
  `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>${rows}</w:tbl>`

const texts = (model: DocumentModelWire) =>
  documentStory(model)?.paragraphs.map(({ runs }) =>
    runs.map(({ text }) => text).join(''),
  )

async function clean(body: string, footnotes?: string) {
  const bytes = await trackedDocx(body, footnotes)
  const before = bytes.slice()
  const copy = await cleanCopy(bytes, [])
  expect(bytes).toEqual(before)
  return copy
}

const reading = async (body: string) => {
  const { model, hidden, stillShown } = await clean(body)
  return { texts: texts(model), hidden, stillShown }
}

describe('a document with its changes hidden', () => {
  it('leaves out deleted words and keeps added ones', async () => {
    expect(
      await reading(
        paragraph('00000001', words('Pay in ') + gone('30') + added('60')),
      ),
    ).toEqual({ texts: ['Pay in 60'], hidden: 1, stillShown: 0 })
  })

  it('leaves out deleted paragraphs and joins those run together', async () => {
    const { model, hidden } = await clean(
      paragraph('00000001', words('First, ')) +
        paragraph('00000002', gone('Not this.'), deletedMark) +
        paragraph('00000003', words('one '), deletedMark) +
        paragraph('00000004', words('and two.')),
    )
    expect(texts(model)).toEqual(['First, ', 'one and two.'])
    expect(hidden).toBe(2)
  })

  it('shows moved words only where they went', async () => {
    const move = (kind: 'From' | 'To', id: number) =>
      `<w:move${kind}RangeStart w:id="${id}" w:name="m1" ${by}/><w:move${kind} w:id="${id + 1}" ${by}>${words('Moved.')}</w:move${kind}><w:move${kind}RangeEnd w:id="${id}"/>`
    expect(
      await reading(
        paragraph('00000001', words('A. ') + move('From', 10)) +
          paragraph('00000002', words('B. ') + move('To', 20)),
      ),
    ).toEqual({ texts: ['A. ', 'B. Moved.'], hidden: 1, stillShown: 0 })
  })

  it('shows formatting as it is now, even with no record of it before', async () => {
    const { model, hidden, stillShown } = await clean(
      paragraph(
        '00000001',
        `<w:r><w:rPr><w:b/><w:rPrChange w:id="1" ${by}><w:rPr/></w:rPrChange></w:rPr><w:t>Bold</w:t></w:r>`,
        `<w:jc w:val="center"/><w:pPrChange w:id="2" ${by}><w:pPr/></w:pPrChange>`,
      ) +
        paragraph(
          '00000002',
          `<w:r><w:rPr><w:i/><w:rPrChange w:id="3" ${by}><w:b/></w:rPrChange></w:rPr><w:t>Italic</w:t></w:r>`,
        ),
    )
    const [first, second] = documentStory(model)?.paragraphs ?? []
    expect(first?.preservedXmlFragments.join('')).toContain('w:val="center"')
    expect(first?.runs[0]?.preservedXmlFragments.join('')).toContain('<w:b/>')
    expect(second?.runs[0]?.preservedXmlFragments.join('')).toContain('<w:i/>')
    expect([hidden, stillShown]).toEqual([3, 0])
  })

  it('leaves out deleted rows and cells, and tables with none left', async () => {
    const deletedRow = (id: string) =>
      row(
        cell(paragraph(id, gone('Old row'), deletedMark)),
        `<w:del w:id="5" ${by}/>`,
      )
    const { model, stillShown } = await clean(
      table(
        row(
          cell(paragraph('00000001', words('Kept'))) +
            cell(
              paragraph('00000002', words('Old cell')),
              `<w:cellDel w:id="6" ${by}/>`,
            ),
        ) +
          deletedRow('00000003') +
          row(
            cell(paragraph('00000004', added('New row'))),
            `<w:ins w:id="7" ${by}/>`,
          ),
      ) +
        paragraph('00000005', words('Between')) +
        table(deletedRow('00000006')) +
        paragraph('00000007', words('After')),
    )
    expect(texts(model)).toEqual(['Kept', 'New row', 'Between', 'After'])
    const xml = documentStory(model)?.preservedXmlFragments.join('') ?? ''
    expect(xml.match(/<w:tbl>/gu)).toHaveLength(1)
    expect(xml.match(/<w:tr\b/gu)).toHaveLength(2)
    expect(stillShown).toBe(0)
  })

  it('keeps a deleted row that accepting would refuse', async () => {
    const field = (type: string) =>
      `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`
    const body =
      table(
        row(cell(paragraph('00000001', words('Kept')))) +
          row(
            cell(
              paragraph(
                '00000002',
                words('Half a field') + field('begin') + field('separate'),
              ),
            ),
            `<w:del w:id="5" ${by}/>`,
          ) +
          row(
            cell(paragraph('00000003', words('Gone'))),
            `<w:del w:id="6" ${by}/>`,
          ),
      ) + paragraph('00000004', words('After') + field('end'))
    expect(await reading(body)).toEqual({
      texts: ['Kept', 'Half a field', 'After'],
      hidden: 1,
      stillShown: 1,
    })
  })

  it('leaves out what one person deleted from another’s addition', async () => {
    const { model } = await clean(
      paragraph(
        '00000001',
        words('A') +
          `<w:ins w:id="1" ${by}>${words(' new')}<w:del w:id="2" w:author="Bob"><w:r><w:delText> very</w:delText></w:r></w:del></w:ins>`,
      ),
    )
    expect(texts(model)).toEqual(['A new'])
    expect(model.changes).toEqual([])
  })

  it('keeps an empty page when everything was deleted', async () => {
    const { model, hidden, stillShown } = await clean(
      paragraph('00000001', gone('One.'), deletedMark) +
        paragraph('00000002', gone('Two.'), deletedMark),
    )
    expect(texts(model)?.join('')).toBe('')
    expect(layoutDocument(model, {}, [])).toHaveLength(1)
    expect([hidden, stillShown]).toEqual([2, 0])
  })

  it('says when a change can’t be worked out, and hides the others', async () => {
    const field = (type: string) =>
      `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`
    const { model, hidden, stillShown } = await clean(
      paragraph('00000001', gone('Old. ') + words('Kept.')) +
        paragraph(
          '00000002',
          `${field('begin')}<w:r><w:instrText>PAGE</w:instrText></w:r><w:del w:id="3" ${by}>${field('separate')}<w:r><w:delText>1</w:delText></w:r></w:del>${words('2')}${field('end')}`,
        ) +
        paragraph('00000003', words('End') + added('ing')) +
        table(
          row(
            cell(
              paragraph('00000004', words('Merged')),
              `<w:cellMerge w:id="8" ${by} w:vMerge="cont"/>`,
            ),
          ),
        ) +
        paragraph('00000005', ''),
    )
    expect(texts(model)?.[0]).toBe('Kept.')
    expect(texts(model)?.[2]).toBe('Ending')
    expect([hidden, stillShown]).toEqual([2, 2])
  })

  it('hides more changes than can be decided at once', async () => {
    const { model, hidden } = await clean(
      Array.from({ length: 510 }, (_, index) =>
        paragraph(
          (index + 1).toString(16).padStart(8, '0'),
          words('Kept') + gone(' old', index + 100),
        ),
      ).join(''),
    )
    expect(hidden).toBe(510)
    expect(new Set(texts(model))).toEqual(new Set(['Kept']))
  })

  it('counts and hides edits that have not been saved', async () => {
    const saved = await createSyntheticDocx([
      { text: 'Pay in 30 days.', paraId: '00000001' },
      { text: 'Not this.', paraId: '00000002' },
      { text: 'End.', paraId: '00000003' },
    ])
    const { model } = await parseDocx(saved)
    const [first, second] = documentStory(model)?.paragraphs ?? []
    const operations = [
      {
        type: 'replace_run_text' as const,
        runId: first?.runs[0]?.id ?? '',
        text: 'Pay in 60 days.',
      },
      { type: 'delete_paragraph' as const, paragraphId: second?.id ?? '' },
    ]
    const tracked = { author: 'Ann', date: '2026-01-01T00:00:00.000Z' }
    const recorded = await cleanCopy(saved, { tracked, operations })
    expect(texts(recorded.model)).toEqual(['Pay in 60 days.', 'End.'])
    expect(recorded.hidden).toBe(2)
    const plain = await cleanCopy(saved, operations)
    expect(texts(plain.model)).toEqual(['Pay in 60 days.', 'End.'])
    expect(plain.hidden).toBe(0)
    const draft = {
      model,
      state: emptyEditorState(),
      format: emptyFormatDrafts,
    }
    expect(paragraphInCleanCopy(draft, recorded, second?.id ?? '')).toBe(
      'para-w14-00000003',
    )
  })

  it('lays the pages out again without deleted text or its footnotes', async () => {
    const note = (id: number) =>
      `<w:r><w:footnoteReference w:id="${id}"/></w:r>`
    const long = 'Deleted words that fill the page. '.repeat(40)
    const deletedParagraphs = Array.from({ length: 12 }, (_, index) =>
      paragraph(
        (index + 16).toString(16).padStart(8, '0'),
        gone(long, index + 100),
        deletedMark,
      ),
    ).join('')
    const { before, model, stillShown } = await clean(
      paragraph(
        '00000001',
        words('First') +
          `<w:del w:id="1" ${by}>${note(1)}</w:del>` +
          words(' end'),
      ) +
        deletedParagraphs +
        paragraph('00000002', words('Last') + note(2)),
      [1, 2]
        .map(
          (id) =>
            `<w:footnote w:id="${id}"><w:p w14:paraId="000000A${id}"><w:r><w:footnoteRef/></w:r>${words(`Note ${id}`)}${gone(' formerly', id + 50)}</w:p></w:footnote>`,
        )
        .join(''),
    )
    const pagesOf = (of: DocumentModelWire) => layoutDocument(of, {}, [])
    expect(stillShown).toBe(0)
    expect(pagesOf(before).length).toBeGreaterThan(1)
    expect(pagesOf(model)).toHaveLength(1)
    expect(documentNotes(model).map(({ noteId }) => noteId)).toEqual(['2'])
    expect(documentNoteNumbers(model).get('footnote:2')).toBe('1')
    const notes = JSON.stringify(pagesOf(model)[0]?.footnotes)
    expect(notes).toContain('Note 2')
    expect(notes).not.toContain('Note 1')
    expect(notes).not.toContain('formerly')
  })
})
