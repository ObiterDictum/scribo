import { describe, expect, it } from 'bun:test'
import type { DocumentEditOperation } from '@scribo/contracts'
import JSZip from 'jszip'

import {
  applyDocumentEdits,
  createSyntheticDocx,
  decideTrackedChanges,
  movesAsEdits,
  parseDocx,
  serialiseDocx,
} from './index'

const W =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const by = 'w:author="Ann" w:date="2026-01-01T00:00:00Z"'
const tracked = { author: 'Ann', date: '2026-01-01T00:00:00.000Z' }

async function open(body: string) {
  const zip = await JSZip.loadAsync(await createSyntheticDocx([{ text: 'x' }]))
  zip.file(
    'word/document.xml',
    `<w:document ${W}><w:body>${body}</w:body></w:document>`,
  )
  return parseDocx(await zip.generateAsync({ type: 'uint8array' }))
}
type Doc = Awaited<ReturnType<typeof open>>

async function saved(document: Doc) {
  const bytes = await serialiseDocx(document)
  const xml =
    (await (
      await JSZip.loadAsync(bytes)
    )
      .file('word/document.xml')
      ?.async('string')) ?? ''
  return { xml, document: await parseDocx(bytes) }
}

const main = (document: Doc) =>
  document.model.stories.find(({ kind }) => kind === 'document')?.paragraphs ??
  []
const texts = (document: Doc) =>
  main(document).map(({ runs }) => runs.map(({ text }) => text).join(''))

async function decide(document: Doc, action: 'accept' | 'reject') {
  const { changeIds } = movesAsEdits(
    document,
    document.model.changes.map(({ id }) => id),
  )
  const plain = (await saved(document)).document
  decideTrackedChanges(plain, changeIds, action)
  return saved(plain)
}

const p = (text: string, properties = '', mark = '') =>
  `<w:p>${
    properties || mark
      ? `<w:pPr>${properties}${mark && `<w:rPr>${mark}</w:rPr>`}</w:pPr>`
      : ''
  }${text}</w:p>`
const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
const ins = (id: number, inner = '') =>
  inner
    ? `<w:ins w:id="${id}" ${by}>${inner}</w:ins>`
    : `<w:ins w:id="${id}" ${by}/>`

async function insertAfter(body: string, at: number, styled?: string) {
  const document = await open(body)
  const operation: DocumentEditOperation = {
    type: 'insert_paragraph_after',
    paragraphId: main(document)[at]?.id ?? '',
    text: 'New',
    ...(styled ? { alignment: 'center' } : {}),
  }
  applyDocumentEdits(document, [operation], tracked)
  return saved(document)
}

describe('added paragraph marks', () => {
  it('records the mark of a paragraph added between others', async () => {
    const { xml, document } = await insertAfter(p(run('A')) + p(run('B')), 0)
    expect(xml).toMatch(
      /A<\/w:t><\/w:r><\/w:p><w:p><w:pPr><w:rPr><w:ins [^>]*\/><\/w:rPr><\/w:pPr><w:ins /u,
    )
    const rejected = await decide(document, 'reject')
    expect(texts(rejected.document)).toEqual(['A', 'B'])
  })

  it('records the mark before a paragraph added at the end', async () => {
    const { xml, document } = await insertAfter(p(run('A')), 0)
    expect(xml).toMatch(
      /<w:p><w:pPr><w:rPr><w:ins [^>]*\/><\/w:rPr><\/w:pPr><w:r><w:t>A/u,
    )
    expect(xml).not.toContain('pPrChange')
    const rejected = await decide(document, 'reject')
    expect(texts(rejected.document)).toEqual(['A'])
    expect(rejected.xml).not.toContain('w:ins')
    const accepted = await decide(
      (await insertAfter(p(run('A')), 0)).document,
      'accept',
    )
    expect(accepted.document.model.changes).toEqual([])
    expect(accepted.xml.match(/<w:p>/gu)).toHaveLength(2)
  })

  it('gives back the look of the last paragraph', async () => {
    const heading = '<w:keepNext/><w:jc w:val="right"/>'
    const { xml, document } = await insertAfter(p(run('A'), heading), 0, 'yes')
    expect(xml).toContain(`<w:pPr>${heading}</w:pPr></w:pPrChange>`)
    const { xml: rejected } = await decide(document, 'reject')
    expect(rejected).toContain(heading)
    expect(rejected).not.toContain('center')
  })

  it('leaves the end of a section and the end of a table cell alone', async () => {
    const section = await insertAfter(
      p(run('A'), '<w:sectPr/>') +
        '<w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>',
      0,
    )
    expect(section.xml).toContain('<w:pPr><w:sectPr/></w:pPr>')
    const cell = await insertAfter(
      `<w:tbl><w:tr><w:tc>${p(run('A'))}</w:tc></w:tr></w:tbl>${p(run('B'))}`,
      0,
    )
    const { document } = await decide(cell.document, 'reject')
    expect(texts(document)).toEqual(['A', 'B'])
  })

  it('takes back what Word records when Enter is pressed', async () => {
    const cases: [string, string[]][] = [
      // In the middle of a paragraph.
      [p(run('Hello'), '', ins(1)) + p(run(' world')), ['Hello world']],
      // Twice.
      [
        p(run('Hello'), '', ins(1)) + p('', '', ins(2)) + p(run(' world')),
        ['Hello world'],
      ],
      // At the end, with nothing typed.
      [p(run('A'), '', ins(1)) + p('') + p(run('B')), ['A', 'B']],
      // Before a paragraph that was always blank.
      [p(run('A')) + p(ins(2, run('N')), '', ins(1)) + p(''), ['A', '']],
    ]
    for (const [body, expected] of cases) {
      const { document } = await decide(await open(body), 'reject')
      expect(texts(document)).toEqual(expected)
    }
  })

  it('keeps the section when a paragraph that ends one is joined', async () => {
    const { xml } = await decide(
      await open(p(run('A'), '', ins(1)) + p('', '<w:sectPr/>') + p(run('B'))),
      'reject',
    )
    expect(xml).toMatch(/<w:pPr><w:sectPr\/><\/w:pPr><w:r><w:t>A/u)
  })
})

describe('moved paragraphs', () => {
  const from = (id: number, inner = '') =>
    inner
      ? `<w:moveFrom w:id="${id}" ${by}>${inner}</w:moveFrom>`
      : `<w:moveFrom w:id="${id}" ${by}/>`
  const to = (id: number, inner = '') =>
    from(id, inner).replaceAll('moveFrom', 'moveTo')
  const range = (side: 'From' | 'To', id: number) =>
    `<w:move${side}RangeStart w:id="${id}" w:name="move1" ${by}/>`
  const end = (side: 'From' | 'To', id: number) =>
    `<w:move${side}RangeEnd w:id="${id}"/>`
  /** Two clauses moved below a third, as Word writes it. */
  const clauses =
    p(range('From', 20) + from(2, run('One')), '', from(1)) +
    p(from(4, run('Two')), '', from(3)) +
    end('From', 20) +
    p(run('Three')) +
    p(range('To', 21) + to(6, run('One')), '', to(5)) +
    p(to(8, run('Two')), '', to(7)) +
    end('To', 21) +
    p(run('Four'))

  it('decides a move of whole paragraphs at once', async () => {
    const document = await open(clauses)
    expect(
      new Set(document.model.changes.map(({ moveId }) => moveId)).size,
    ).toBe(1)
    // Choosing one part of it is choosing all of it.
    const [first] = document.model.changes
    expect(movesAsEdits(document, [first?.id ?? '']).changeIds).toHaveLength(8)

    const accepted = await decide(await open(clauses), 'accept')
    expect(texts(accepted.document)).toEqual(['Three', 'One', 'Two', 'Four'])
    const rejected = await decide(await open(clauses), 'reject')
    expect(texts(rejected.document)).toEqual(['One', 'Two', 'Three', 'Four'])
    for (const { xml } of [accepted, rejected])
      expect(xml).not.toMatch(/w:(move|ins|del)/u)
  })

  it('decides a move that has lost its other side', async () => {
    const body = p(run('Keep') + from(1, run(' gone')))
    expect(texts((await decide(await open(body), 'accept')).document)).toEqual([
      'Keep',
    ])
    expect(texts((await decide(await open(body), 'reject')).document)).toEqual([
      'Keep gone',
    ])
  })

  it('keeps both ends of a bookmark that reaches past the moved words', async () => {
    const body =
      p(
        range('From', 20) +
          from(1, `<w:bookmarkStart w:id="7" w:name="b"/>${run('One')}`) +
          end('From', 20) +
          run('Rest') +
          '<w:bookmarkEnd w:id="7"/>',
      ) + p(range('To', 21) + to(2, run('One')) + end('To', 21))
    const { xml, document } = await decide(await open(body), 'accept')
    expect(texts(document)).toEqual(['Rest', 'One'])
    expect(xml).toContain('bookmarkStart')
    expect(xml).toContain('bookmarkEnd')
  })
})

describe('join_paragraph and split_paragraph', () => {
  const comment = `<w:commentRangeStart w:id="0"/>${run('Two')}<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>`

  it('joins with everything that is in both, keeping the first look', async () => {
    const document = await open(
      p(run('One '), '<w:jc w:val="right"/>') +
        p(comment + ins(3, run('!')), '<w:jc w:val="center"/>') +
        p(run('Three')),
    )
    applyDocumentEdits(document, [
      { type: 'join_paragraph', paragraphId: main(document)[1]?.id ?? '' },
    ])
    const { xml, document: next } = await saved(document)
    expect(texts(next)).toEqual(['One Two', 'Three'])
    expect(xml).toContain(comment)
    expect(xml).toContain('<w:ins ')
    expect(xml).toContain('right')
    expect(xml).not.toContain('center')
  })

  it('refuses a join across a table or a section', async () => {
    for (const between of [
      '<w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>',
      '',
    ]) {
      const document = await open(
        p(run('A'), between ? '' : '<w:sectPr/>') + between + p(run('B')),
      )
      const paragraphId = main(document).at(-1)?.id ?? ''
      expect(() =>
        applyDocumentEdits(document, [{ type: 'join_paragraph', paragraphId }]),
      ).toThrow()
    }
  })

  it('records a join and a split that can be taken back', async () => {
    const body = p(run('One ')) + p(comment)
    const joined = await open(body)
    applyDocumentEdits(
      joined,
      [{ type: 'join_paragraph', paragraphId: main(joined)[1]?.id ?? '' }],
      tracked,
    )
    const marked = (await saved(joined)).document
    expect(texts(marked)).toEqual(['One ', 'Two'])
    // Backspace again changes nothing more.
    applyDocumentEdits(
      marked,
      [{ type: 'join_paragraph', paragraphId: main(marked)[1]?.id ?? '' }],
      tracked,
    )
    expect((await saved(marked)).xml.match(/<w:del /gu)).toHaveLength(1)
    expect(texts((await decide(marked, 'accept')).document)).toEqual([
      'One Two',
    ])

    const split = await open(p(comment))
    applyDocumentEdits(
      split,
      [
        {
          type: 'split_paragraph',
          paragraphId: main(split)[0]?.id ?? '',
          offset: 1,
        },
      ],
      tracked,
    )
    const halves = (await saved(split)).document
    expect(texts(halves)).toEqual(['T', 'wo'])
    const back = await decide(halves, 'reject')
    expect(texts(back.document)).toEqual(['Two'])
    expect(back.xml).toContain('commentRangeEnd')
  })
})
