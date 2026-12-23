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

  it('removes an added paragraph rather than joining it on', async () => {
    const { document } = await insertAfter(p(run('A')) + p(run('B')), 0)
    const added = main(document)[1]?.id ?? ''
    decideTrackedChanges(
      document,
      document.model.changes.map(({ id }) => id),
      'reject',
      [added],
    )
    const rejected = await saved(document)
    expect(texts(rejected.document)).toEqual(['A', 'B'])
    expect(rejected.xml).not.toContain('w:ins')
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

// Each expected look is what Word 16 gives for the same join.
describe('the look of paragraphs joined with changes tracked', () => {
  const right = '<w:jc w:val="right"/>'
  const center = '<w:jc w:val="center"/>'
  const heading = '<w:pStyle w:val="Heading1"/>'
  const looks = ({ xml }: { xml: string }) =>
    [...xml.matchAll(/<w:p[ >].*?<\/w:p>/gsu)].map(([paragraph]) => [
      [...paragraph.matchAll(/<w:t[ >][^<]*/gu)]
        .map(([text]) => text.slice(text.indexOf('>') + 1))
        .join(''),
      /<w:(?:jc|pStyle) w:val="(\w+)"/u.exec(paragraph)?.[1] ?? '',
    ])
  /** Joins the paragraphs at these places onto the ones before them. */
  const join = async (body: string, ...at: number[]) => {
    let next = await open(body)
    for (const index of at) {
      const paragraphId = main(next)[index]?.id ?? ''
      applyDocumentEdits(
        next,
        [{ type: 'join_paragraph', paragraphId }],
        tracked,
      )
      next = (await saved(next)).document
    }
    return next
  }
  const three = p(run('One '), right) + p(run('Two'), center) + p(run('Three'))

  it.each([
    [
      'the first',
      three,
      [1],
      [
        ['One Two', 'right'],
        ['Three', ''],
      ],
    ],
    [
      'the second, when the first is empty',
      p('', right) + p(run('Two'), center) + p(run('Three')),
      [1],
      [
        ['Two', 'center'],
        ['Three', ''],
      ],
    ],
    [
      'the first, when the second is empty',
      p(run('One '), right) + p('', center) + p(run('Three')),
      [1],
      [
        ['One ', 'right'],
        ['Three', ''],
      ],
    ],
    [
      'a heading',
      p(run('One '), heading) + p(run('Two')),
      [1],
      [['One Two', 'Heading1']],
    ],
    [
      'plain text before a heading',
      p(run('One ')) + p(run('Two'), heading),
      [1],
      [['One Two', '']],
    ],
    ['the first of several', three, [1, 2], [['One TwoThree', 'right']]],
    [
      'the first, past a deleted paragraph',
      p(run('One '), right) +
        p(
          `<w:del w:id="8" ${by}>${run('Two').replaceAll('w:t>', 'w:delText>')}</w:del>`,
          center,
          `<w:del w:id="9" ${by}/>`,
        ) +
        p(run('Three')),
      [1],
      [['One Three', 'right']],
    ],
  ] as [string, string, number[], string[][]][])(
    'is that of %s',
    async (_, body, at, accepted) => {
      const before = await open(body)
      const original = looks(
        before.model.changes.length > 0
          ? await decide(before, 'reject')
          : await saved(before),
      )
      expect(looks(await decide(await join(body, ...at), 'accept'))).toEqual(
        accepted,
      )
      const rejected = await decide(await join(body, ...at), 'reject')
      expect(looks(rejected)).toEqual(original)
      expect(rejected.xml).not.toContain('Change')
    },
  )

  it('goes back to the look before an earlier change', async () => {
    const changed = `<w:jc w:val="both"/><w:pPrChange w:id="5" ${by}><w:pPr>${center}</w:pPr></w:pPrChange>`
    const document = await join(
      p(run('One '), right) + p(run('Two'), changed),
      1,
    )
    const { xml } = await saved(document)
    expect(xml.match(/<w:pPrChange /gu)).toHaveLength(1)
    expect(looks(await decide(document, 'reject'))).toEqual([
      ['One ', 'right'],
      ['Two', 'center'],
    ])
  })

  it('leaves a paragraph that ends a section as it was', async () => {
    const { xml } = await saved(
      await join(
        p(run('One '), right) + p(run('Two'), `${center}<w:sectPr/>`),
        1,
      ),
    )
    expect(xml).not.toContain('pPrChange')
  })
})

const del = (id: number, inner = '') =>
  inner
    ? `<w:del w:id="${id}" ${by}>${inner}</w:del>`
    : `<w:del w:id="${id}" ${by}/>`

describe('a whole paragraph deleted with changes tracked', () => {
  const remove = async (body: string, ...at: number[]) => {
    const document = await open(body)
    const ids = main(document).map(({ id }) => id)
    applyDocumentEdits(
      document,
      at.map((index) => ({
        type: 'delete_paragraph' as const,
        paragraphId: ids[index] ?? '',
      })),
      tracked,
    )
    return saved(document)
  }

  it('records its end too, still shows it, and leaves no gap', async () => {
    const { xml, document } = await remove(
      p(run('One')) + p(run('Two')) + p(run('Three')),
      1,
    )
    expect(xml).toMatch(
      /<w:pPr><w:rPr><w:del [^>]*\/><\/w:rPr><\/w:pPr><w:del /u,
    )
    expect(texts(document)).toEqual(['One', '', 'Three'])
    expect(document.model.changes.map(({ text }) => text)).toEqual(['', 'Two'])
    const accepted = await decide(document, 'accept')
    expect(texts(accepted.document)).toEqual(['One', 'Three'])
    const rejected = await decide(document, 'reject')
    expect(texts(rejected.document)).toEqual(['One', 'Two', 'Three'])
    expect(rejected.document.model.changes).toEqual([])
  })

  it('keeps the last paragraph of the text, a cell or a section', async () => {
    const cell = `<w:tbl><w:tr><w:tc>${p(run('In'))}</w:tc></w:tr></w:tbl>`
    const section = p(run('Ends'), '<w:sectPr/>')
    const { xml } = await remove(cell + section + p(run('Last')), 0, 1, 2)
    expect(xml.match(/<w:del /gu)).toHaveLength(3)
    expect(xml).not.toMatch(/<w:rPr><w:del/u)
  })

  it('joins the paragraphs on each side of a deleted empty one', async () => {
    const { document } = await remove(
      p(run('One')) + p('') + p(run('Three')),
      1,
    )
    expect(texts(document)).toEqual(['One', 'Three'])
    applyDocumentEdits(
      document,
      [{ type: 'join_paragraph', paragraphId: main(document)[1]?.id ?? '' }],
      tracked,
    )
    const joined = (await saved(document)).document
    expect(texts((await decide(joined, 'accept')).document)).toEqual([
      'OneThree',
    ])
    expect(texts((await decide(joined, 'reject')).document)).toEqual([
      'One',
      '',
      'Three',
    ])
  })
})

describe('formatting recorded as changed from none', () => {
  const body = p(
    `<w:r><w:rPr><w:b/><w:rPrChange w:id="2" ${by}/></w:rPr><w:t>Bold</w:t></w:r>`,
    `<w:jc w:val="center"/><w:pPrChange w:id="1" ${by}></w:pPrChange>`,
  )

  it('can be kept or taken off', async () => {
    const document = await open(body)
    expect(document.model.changes.map((item) => item.undecidable)).toEqual([
      undefined,
      undefined,
    ])
    const accepted = await decide(document, 'accept')
    expect(accepted.xml).toContain('<w:b/>')
    expect(accepted.xml).toContain('<w:jc w:val="center"/>')
    expect(accepted.document.model.changes).toEqual([])
    const rejected = await decide(document, 'reject')
    expect(rejected.xml).not.toMatch(/<w:b\/>|<w:jc|Change/u)
    expect(texts(rejected.document)).toEqual(['Bold'])
  })

  it('goes back without undoing the deletion of the paragraph’s end', async () => {
    const document = await open(
      p(
        run('One'),
        '',
        `${del(1)}<w:i/><w:rPrChange w:id="2" ${by}><w:rPr><w:b/></w:rPr></w:rPrChange>`,
      ) + p(run('Two')),
    )
    const formatting = document.model.changes.filter(
      ({ kind }) => kind === 'property',
    )
    decideTrackedChanges(
      document,
      formatting.map(({ id }) => id),
      'reject',
    )
    const { xml } = await saved(document)
    expect(xml).toMatch(/<w:rPr><w:del [^>]*\/><w:b\/><\/w:rPr>/u)
    const both = await decide((await saved(document)).document, 'reject')
    expect(texts(both.document)).toEqual(['One', 'Two'])
  })

  it('rejects both at once', async () => {
    const document = await open(
      p(
        run('One'),
        '',
        `${del(1)}<w:i/><w:rPrChange w:id="2" ${by}><w:rPr/></w:rPrChange>`,
      ) + p(run('Two')),
    )
    const { xml } = await decide(document, 'reject')
    expect(xml).not.toMatch(/<w:del|<w:i\/>|Change/u)
  })
})
