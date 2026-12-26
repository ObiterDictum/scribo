import { describe, expect, it } from 'bun:test'
import { documentModelWireSchema } from '@scribo/contracts'
import JSZip from 'jszip'

import { buildOoxmlFixture } from '../fixtures/builder'
import { applyDocumentEdits } from './model-edits'
import { parseModelJson, serialiseModelJson } from './model-json'
import { parseDocx } from './parse'
import { parseXmlElements } from './parts/overlay'
import { isWord } from './parts/xml-elements'
import { serialiseDocx } from './serialise'
import { applyTrackedChangeDecisions } from './tracked-change-decisions'

type Action = 'accept' | 'reject'

const PART = 'word/document.xml'
const OPEN =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:body>'
const CLOSE = '<w:sectPr/></w:body></w:document>'
const by = (id: number, author = 'Alice') =>
  `w:id="${String(id)}" w:author="${author}" w:date="2026-01-01T00:00:00Z"`
const words = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
const p = (inner: string, properties = '') =>
  `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ''}${inner}</w:p>`
const cell = (inner: string, properties = '') =>
  `<w:tc>${properties ? `<w:tcPr>${properties}</w:tcPr>` : ''}${inner}</w:tc>`
const row = (cells: string, properties = '') =>
  `<w:tr>${properties ? `<w:trPr>${properties}</w:trPr>` : ''}${cells}</w:tr>`
const table = (...rows: string[]) =>
  `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>${rows.join('')}</w:tbl>`
const mark = (action: Action, id = 901) =>
  action === 'accept' ? `<w:del ${by(id)}/>` : `<w:ins ${by(id)}/>`
const goneRow = (action: Action, text = 'Row gone', id = 901) =>
  row(cell(p(words(text))), mark(action, id))
const keptRow = (text: string) => row(cell(p(words(text))))
const deletedText = (text: string, id: number) =>
  `<w:del ${by(id)}><w:r><w:delText>${text}</w:delText></w:r></w:del>`

async function pack(body: string) {
  const zip = await JSZip.loadAsync(
    await buildOoxmlFixture('full-fidelity-with-w14-ids'),
  )
  zip.file(PART, `${OPEN}${body}${CLOSE}`)
  return zip.generateAsync({ type: 'uint8array' })
}

async function parts(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes)
  const names = Object.keys(zip.files).filter((name) => !zip.files[name]?.dir)
  return new Map(
    await Promise.all(
      names.map(
        async (name) =>
          [name, await zip.files[name]?.async('uint8array')] as const,
      ),
    ),
  )
}

function expectValidTables(xml: string) {
  const elements = parseXmlElements(xml)
  const childrenOf = (parent: (typeof elements)[number]) =>
    elements.filter((element) => element.parent === parent)
  for (const element of elements) {
    if (isWord(element, 'tbl'))
      expect(
        childrenOf(element).some((child) =>
          ['tr', 'sdt', 'customXml'].includes(child.localName),
        ),
      ).toBe(true)
    if (isWord(element, 'tr'))
      expect(childrenOf(element).some((child) => isWord(child, 'tc'))).toBe(
        true,
      )
    if (isWord(element, 'tc'))
      expect(childrenOf(element).at(-1)?.localName).toBe('p')
  }
}

async function savedBody(document: Awaited<ReturnType<typeof parseDocx>>) {
  const xml = new TextDecoder().decode(
    (await parts(await serialiseDocx(document))).get(PART),
  )
  expect(xml.startsWith(OPEN)).toBe(true)
  expect(xml.endsWith(CLOSE)).toBe(true)
  return xml.slice(OPEN.length, -CLOSE.length)
}

const mainChanges = (document: Awaited<ReturnType<typeof parseDocx>>) =>
  document.model.changes.filter(({ storyPartName }) => storyPartName === PART)

async function decide(body: string, action: Action, ...ooxmlIds: number[]) {
  const input = await pack(body)
  const document = await parseDocx(input)
  const ids = mainChanges(document)
    .filter(
      ({ ooxmlId }) =>
        ooxmlIds.length === 0 || ooxmlIds.includes(Number(ooxmlId)),
    )
    .map(({ id }) => id)
  const decided = applyTrackedChangeDecisions(document, ids, action)
  const output = await serialiseDocx(document)
  const before = await parts(input)
  const after = await parts(output)
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort())
  for (const [name, bytes] of before)
    if (name !== PART) expect(after.get(name)).toEqual(bytes)
  const result = await savedBody(document)
  expectValidTables(`${OPEN}${result}${CLOSE}`)
  const reopened = await parseDocx(output)
  return { body: result, reopened, decided, ids }
}

async function expectRefused(
  body: string,
  action: Action,
  ...ooxmlIds: number[]
) {
  const document = await parseDocx(await pack(body))
  const paragraphs = document.model.stories.map((story) => [
    ...story.paragraphs,
  ])
  const ids = mainChanges(document)
    .filter(({ ooxmlId }) => ooxmlIds.includes(Number(ooxmlId)))
    .map(({ id }) => id)
  expect(ids).toHaveLength(ooxmlIds.length)
  expect(() => applyTrackedChangeDecisions(document, ids, action)).toThrow(
    expect.objectContaining({ code: 'invalid-tracked-change-decision' }),
  )
  expect(await savedBody(document)).toBe(body)
  expect(document.model.stories.map((story) => story.paragraphs)).toEqual(
    paragraphs,
  )
}

describe.each(['accept', 'reject'] as const)(
  '%s that removes a row',
  (action) => {
    const other = action === 'accept' ? 'reject' : 'accept'

    it('takes the row out and leaves everything else as it was', async () => {
      const before = p(words('Before'))
      const after = p(words('After'))
      const body = (rows: string) =>
        before + table(keptRow('Kept'), rows) + after
      const result = await decide(body(goneRow(action)), action)
      expect(result.body).toBe(body(''))
      expect(mainChanges(result.reopened)).toEqual([])
    })

    it('clears only the mark for the other decision', async () => {
      const body = (properties: string) =>
        table(
          keptRow('Kept'),
          `<w:tr><w:trPr><w:cantSplit/>${properties}</w:trPr>${cell(p(words('Row')))}</w:tr>`,
        ) + p('')
      const result = await decide(body(mark(action)), other)
      expect(result.body).toBe(body(''))
      expect(mainChanges(result.reopened)).toEqual([])
    })

    it('removes a table left with no rows', async () => {
      const result = await decide(
        p(words('Before')) +
          table(goneRow(action, 'One', 1), goneRow(action, 'Two', 2)) +
          p(words('After')),
        action,
      )
      expect(result.body).toBe(p(words('Before')) + p(words('After')))
    })

    it.each([
      ['a body with nothing else', '', '<w:p/>'],
      ['a body that ends in the table', p(words('A')), p(words('A'))],
      [
        'a body where another table comes before it',
        table(keptRow('A')),
        `${table(keptRow('A'))}<w:p/>`,
      ],
    ])(
      'leaves a paragraph at the end of %s',
      async (_name, before, expected) => {
        const result = await decide(before + table(goneRow(action)), action)
        expect(result.body).toBe(expected)
      },
    )

    it('leaves a paragraph in a cell and in a content control', async () => {
      const outer = (inner: string) => table(row(cell(inner))) + p('')
      const control = (inner: string) =>
        `<w:sdt><w:sdtPr/><w:sdtContent>${inner}</w:sdtContent></w:sdt>`
      expect((await decide(outer(table(goneRow(action))), action)).body).toBe(
        outer('<w:p/>'),
      )
      expect(
        (await decide(control(table(goneRow(action))) + p(''), action)).body,
      ).toBe(control('<w:p/>') + p(''))
    })

    it('removes a row’s content control with it', async () => {
      const wrapped = `<w:sdt><w:sdtPr/><w:sdtContent>${goneRow(action)}</w:sdtContent></w:sdt>`
      const result = await decide(
        table(keptRow('Kept'), wrapped) + p(''),
        action,
      )
      expect(result.body).toBe(table(keptRow('Kept')) + p(''))
    })

    it('removes nested rows alone, and nested tables with the row they are in', async () => {
      const outer = (inner: string, properties = '') =>
        table(keptRow('Top'), row(cell(inner + p('')), properties)) + p('')
      const nested = table(keptRow('In'), goneRow(action, 'Deep', 1))
      expect(
        (await decide(outer(nested, mark(action, 2)), action, 1)).body,
      ).toBe(outer(table(keptRow('In')), mark(action, 2)))
      const both = await decide(outer(nested, mark(action, 2)), action)
      expect(both.body).toBe(table(keptRow('Top')) + p(''))
      const parent = await decide(outer(nested, mark(action, 2)), action, 2)
      expect(parent.body).toBe(table(keptRow('Top')) + p(''))
      expect(parent.decided).toHaveLength(2)
    })

    it('takes the text, marks and records inside the row with it', async () => {
      const inner =
        cell(
          p(
            `<w:ins ${by(2, 'Bob')}>${words('new')}</w:ins>` +
              deletedText('old', 3),
            `<w:numPr><w:numId w:val="1"/><w:ins ${by(4)}/></w:numPr><w:rPr><w:del ${by(5)}/></w:rPr><w:pPrChange ${by(6)}><w:pPr/></w:pPrChange>`,
          ) + p(words('end')),
          `<w:cellIns ${by(7)}/>`,
        ) + cell(p('<w:r><w:footnoteReference w:id="1"/></w:r>'))
      const body =
        table(keptRow('Kept'), row(inner, mark(action))) + p(words('After'))
      const expected = table(keptRow('Kept')) + p(words('After'))
      for (const chosen of [[], [901], [901, 2, 6]]) {
        const result = await decide(body, action, ...chosen)
        expect(result.body).toBe(expected)
        expect(result.decided).toHaveLength(6)
        expect(mainChanges(result.reopened)).toEqual([])
      }
    })

    it('keeps the other half of a range that reaches out of the row', async () => {
      const start = '<w:bookmarkStart w:id="7" w:name="clause"/>'
      const end = '<w:bookmarkEnd w:id="7"/>'
      const whole =
        '<w:bookmarkStart w:id="8" w:name="gone"/><w:bookmarkEnd w:id="8"/>'
      const make = (first: string, second: string, last: string) =>
        table(
          row(cell(p(first + words('A')))),
          row(cell(p(whole + second + words('B'))), mark(action)),
        ) + p(words('C') + last)
      const expected = (first: string, middle: string, last: string) =>
        table(row(cell(p(first + words('A')))), middle) + p(words('C') + last)
      expect((await decide(make('', start, end), action)).body).toBe(
        expected('', start, end),
      )
      expect((await decide(make(start, end, ''), action)).body).toBe(
        expected(start, end, ''),
      )
      const followed = (first: string, second: string, last: string) =>
        table(
          row(cell(p(first + words('A')))),
          row(cell(p(whole + second + words('B'))), mark(action)),
          row(cell(p(words('Next')))),
        ) + p(words('C') + last)
      expect((await decide(followed('', start, end), action)).body).toBe(
        table(row(cell(p(words('A')))), row(cell(start + p(words('Next'))))) +
          p(words('C') + end),
      )
      expect((await decide(followed(start, end, ''), action)).body).toBe(
        table(
          row(cell(p(start + words('A')))) + end,
          row(cell(p(words('Next')))),
        ) + p(words('C')),
      )
    })

    it('hands a vertical merge on to the next row that is left', async () => {
      const merged = (value: string, text: string, properties = '') =>
        row(
          cell(p(words(text)), `<w:vMerge${value}/>`) + cell(p(words('x'))),
          properties,
        )
      const start = ' w:val="restart"'
      const top = await decide(
        table(
          merged(start, 'Above'),
          merged('', 'Above'),
          merged(start, '1', mark(action, 1)),
          merged('', '2', mark(action, 2)),
          merged('', '3'),
          merged('', '4'),
        ) + p(''),
        action,
      )
      expect(top.body).toBe(
        table(
          merged(start, 'Above'),
          merged('', 'Above'),
          merged(start, '3'),
          merged('', '4'),
        ) + p(''),
      )
      const middle = await decide(
        table(
          merged(start, '1'),
          merged('', '2', mark(action)),
          merged('', '3'),
        ) + p(''),
        action,
      )
      expect(middle.body).toBe(
        table(merged(start, '1'), merged('', '3')) + p(''),
      )
    })

    it('lines merged cells up by column across spans and skipped columns', async () => {
      const wide = (properties: string, cells: string) => row(cells, properties)
      const last = (before: string, value = '') =>
        wide(
          before,
          (before ? '' : cell(p('a'), '<w:gridSpan w:val="2"/>')) +
            cell(p(''), `<w:vMerge${value}/>`),
        )
      const skipped = '<w:gridBefore w:val="2"/>'
      const body = (first: string, value: string) =>
        table(first, last(skipped, value)) + p('')
      const result = await decide(
        body(
          wide(
            mark(action),
            cell(p(''), '<w:gridSpan w:val="2"/>') +
              cell(p(''), '<w:vMerge w:val="restart"/>'),
          ),
          '',
        ),
        action,
      )
      expect(result.body).toBe(body('', ' w:val="restart"'))
    })

    it('refuses while a move or a field is only partly in the row', async () => {
      const move = (kind: 'From' | 'To', id: number) =>
        `<w:move${kind}RangeStart w:id="${id}" w:name="m1" ${by(id).replace(/^w:id="\d+" /u, '')}/><w:move${kind} ${by(id + 1)}>${words('Moved')}</w:move${kind}><w:move${kind}RangeEnd w:id="${id}"/>`
      const half = action === 'accept' ? 'From' : 'To'
      const rest = action === 'accept' ? 'To' : 'From'
      const moved =
        table(keptRow('Kept'), row(cell(p(move(half, 10))), mark(action))) +
        p(move(rest, 20))
      await expectRefused(moved, action, 901)
      const all = await decide(moved, action)
      expect(all.body).toBe(table(keptRow('Kept')) + p(words('Moved')))

      const field = (type: string) =>
        `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`
      await expectRefused(
        table(
          keptRow('Kept'),
          row(cell(p(field('begin') + field('separate'))), mark(action)),
        ) + p(field('end')),
        action,
        901,
      )
    })

    it('takes a row holding part of a move that can’t be decided anyway', async () => {
      const move = (kind: 'From' | 'To') =>
        `<w:move${kind} ${by(10)}>${words('Moved')}</w:move${kind}>`
      const half = action === 'accept' ? 'From' : 'To'
      const rest = action === 'accept' ? 'To' : 'From'
      const make = (inRow: 'From' | 'To') =>
        table(keptRow('Kept'), row(cell(p(move(inRow))), mark(action))) +
        p(move('From') + move('To'))
      const document = await parseDocx(await pack(make(half)))
      expect(
        mainChanges(document).filter(({ undecidable }) => undecidable),
      ).toHaveLength(3)
      expect((await decide(make(half), action, 901)).body).toBe(
        table(keptRow('Kept')) + p(move('From') + move('To')),
      )
      await expectRefused(make(rest), action, 901)
    })

    it('does the same one decision at a time without saving in between', async () => {
      const document = await parseDocx(
        await pack(
          table(
            goneRow(action, 'One', 1),
            row(cell(p(deletedText('x', 3))), mark(action, 2)),
          ) + p(words('After') + `<w:ins ${by(4)}>${words('!')}</w:ins>`),
        ),
      )
      const id = (ooxmlId: string) =>
        mainChanges(document).find((change) => change.ooxmlId === ooxmlId)
          ?.id ?? ''
      applyTrackedChangeDecisions(document, [id('4')], 'accept')
      applyTrackedChangeDecisions(document, [id('3')], action)
      applyTrackedChangeDecisions(document, [id('1')], action)
      applyTrackedChangeDecisions(document, [id('2')], action)
      const expected = p(words('After') + words('!'))
      expect(await savedBody(document)).toBe(expected)
      expect(() =>
        applyTrackedChangeDecisions(document, [id('2')], other),
      ).toThrow()
      expect(await savedBody(document)).toBe(expected)
    })
  },
)

describe('rows with more than one record', () => {
  const both = (inner: string) =>
    table(keptRow('Kept'), row(cell(p(words('Row'))), inner)) + p('')

  it('decides an added row that somebody else deleted', async () => {
    const marks = `<w:ins ${by(1)}/><w:del ${by(2, 'Bob')}/>`
    const without = table(keptRow('Kept')) + p('')
    expect((await decide(both(marks), 'accept')).body).toBe(without)
    expect((await decide(both(marks), 'reject')).body).toBe(without)
    expect((await decide(both(marks), 'accept', 1)).body).toBe(
      both(`<w:del ${by(2, 'Bob')}/>`),
    )
    expect((await decide(both(marks), 'reject', 2)).body).toBe(
      both(`<w:ins ${by(1)}/>`),
    )
  })

  it('goes back to the saved file and decides the other way', async () => {
    const input = await pack(both(mark('accept')))
    const saved = input.slice()
    const first = await parseDocx(input)
    const ids = mainChanges(first).map(({ id }) => id)
    applyTrackedChangeDecisions(first, ids, 'accept')
    expect(input).toEqual(saved)
    const undone = await parseDocx(input)
    applyTrackedChangeDecisions(
      undone,
      mainChanges(undone).map(({ id }) => id),
      'reject',
    )
    expect(await savedBody(undone)).toContain('Row')
  })

  it('refuses to drop an unsaved edit in the row', async () => {
    const document = await parseDocx(await pack(both(mark('accept'))))
    const run = document.model.stories
      .flatMap(({ paragraphs }) => paragraphs)
      .flatMap(({ runs }) => runs)
      .find(({ text }) => text === 'Row')
    applyDocumentEdits(document, [
      { type: 'replace_run_text', runId: run?.id ?? '', text: 'Edited' },
    ])
    const edited = await savedBody(document)
    expect(() =>
      applyTrackedChangeDecisions(
        document,
        mainChanges(document).map(({ id }) => id),
        'accept',
      ),
    ).toThrow()
    expect(await savedBody(document)).toBe(edited)
    expect(edited).toContain('Edited')
  })
})

describe('comments on a removed row', () => {
  const reference = '<w:r><w:commentReference w:id="0"/></w:r>'

  it('stay on the words they still cover', async () => {
    const result = await decide(
      table(
        row(
          cell(p('<w:commentRangeStart w:id="0"/>' + words('Row gone'))),
          mark('accept'),
        ),
        row(
          cell(p(words('Kept') + '<w:commentRangeEnd w:id="0"/>' + reference)),
        ),
      ) + p(''),
      'accept',
    )
    expect(result.body).toContain(
      '<w:p><w:commentRangeStart w:id="0"/><w:r><w:t>Kept',
    )
    expect(result.body.match(/commentRangeStart/gu)).toHaveLength(1)
    expect(result.body.match(/commentRangeEnd/gu)).toHaveLength(1)
  })
})

describe('changes that could be cleared without being applied', () => {
  it('puts a deleted field instruction back', async () => {
    const field = (type: string) =>
      `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`
    const code = (name: string) => `<w:r><w:${name}> PAGE </w:${name}></w:r>`
    const make = (name: string) =>
      field('begin') + code(name) + field('separate') + field('end')
    const result = await decide(
      p(`<w:del ${by(1)}>${make('delInstrText')}</w:del>`),
      'reject',
    )
    expect(result.body).toBe(p(make('instrText')))
  })

  it('takes off numbering that was added', async () => {
    const numbered = (inner: string) =>
      `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/>${inner}</w:numPr>`
    const added = numbered(`<w:ins ${by(1)}/>`)
    const change = `<w:pPrChange ${by(2)}><w:pPr><w:jc w:val="left"/></w:pPr></w:pPrChange>`
    const make = (inner: string) => `<w:p><w:pPr>${inner}</w:pPr></w:p>`
    expect((await decide(make(added), 'accept')).body).toBe(make(numbered('')))
    expect((await decide(make(added), 'reject')).body).toBe(make(''))
    expect((await decide(make(added + change), 'reject')).body).toBe(
      make('<w:jc w:val="left"/>'),
    )
  })

  it('keeps the paragraph a cell has to end with', async () => {
    const gone = p(deletedText('x', 1), `<w:rPr><w:del ${by(2)}/></w:rPr>`)
    const result = await decide(table(row(cell(gone))) + p(''), 'accept')
    expect(result.body).toBe(table(row(cell('<w:p/>'))) + p(''))
  })

  it('lets the only paragraph beside a table go', async () => {
    const gone = p(deletedText('x', 1), `<w:rPr><w:del ${by(2)}/></w:rPr>`)
    const result = await decide(gone + table(keptRow('Kept')), 'accept')
    expect(result.body).toBe(table(keptRow('Kept')))
  })

  it('refuses a mark on properties with no meaning for it and says why', async () => {
    const inner = p(`<w:r><w:rPr><w:del ${by(1)}/></w:rPr><w:t>x</w:t></w:r>`)
    const document = await parseDocx(await pack(inner))
    expect(mainChanges(document)[0]?.undecidable).toBeDefined()
    expect(document.model.undecidableChanges).toEqual([
      expect.objectContaining({ reason: 'unsupported-place', author: 'Alice' }),
    ])
    await expectRefused(inner, 'accept', 1)
    await expectRefused(inner, 'reject', 1)
  })

  describe.each([
    [
      'the text of an equation',
      (inner: string) => `<m:r>${inner}<m:t>x</m:t></m:r>`,
    ],
    [
      'an equation’s character',
      (inner: string) =>
        `<m:f><m:fPr><m:ctrlPr>${inner}</m:ctrlPr></m:fPr></m:f>`,
    ],
  ])('a mark on %s', (_name, make) => {
    const equation = (inner: string) => p(`<m:oMath>${make(inner)}</m:oMath>`)
    const look = '<w:rPr><w:i/></w:rPr>'

    it.each([
      ['ins', 'accept', 'reject'],
      ['del', 'reject', 'accept'],
    ] as const)(
      'can keep what %s marks but not take it out',
      async (name, keeps, removes) => {
        const body = equation(`<w:${name} ${by(1)}>${look}</w:${name}>`)
        const document = await parseDocx(await pack(body))
        expect(mainChanges(document)[0]?.undecidable).toBeUndefined()
        expect(document.model.undecidableChanges).toEqual([
          expect.objectContaining({ reason: 'equation', decision: removes }),
        ])
        expect((await decide(body, keeps)).body).toBe(equation(look))
        await expectRefused(body, removes, 1)
      },
    )
  })

  it('lists what it leaves alone in tables and sections', async () => {
    const body =
      `<w:tbl><w:tblPr><w:tblPrChange ${by(1)}><w:tblPr/></w:tblPrChange></w:tblPr><w:tblGrid><w:gridCol/><w:tblGridChange w:id="2"><w:tblGrid/></w:tblGridChange></w:tblGrid>` +
      `<w:tr><w:tblPrEx><w:tblPrExChange ${by(3)}><w:tblPrEx/></w:tblPrExChange></w:tblPrEx><w:trPr><w:ins ${by(4)}/><w:trPrChange ${by(5)}><w:trPr/></w:trPrChange></w:trPr>` +
      ['cellIns', 'cellDel', 'cellMerge']
        .map((name, index) =>
          cell(
            p(''),
            `<w:${name} ${by(6 + index)}/><w:tcPrChange ${by(10 + index)}><w:tcPr/></w:tcPrChange>`,
          ),
        )
        .join('') +
      `</w:tr></w:tbl>` +
      p(
        '',
        `<w:sectPr><w:sectPrChange ${by(20)}><w:sectPr/></w:sectPrChange></w:sectPr>`,
      )
    const document = await parseDocx(await pack(body))
    expect(
      document.model.undecidableChanges?.map(({ elementName, reason }) => [
        elementName,
        reason,
      ]),
    ).toEqual([
      ['tblPrChange', 'table-formatting'],
      ['tblGridChange', 'table-formatting'],
      ['tblPrExChange', 'table-formatting'],
      ['trPrChange', 'table-formatting'],
      ['cellIns', 'table-cell'],
      ['tcPrChange', 'table-formatting'],
      ['cellDel', 'table-cell'],
      ['tcPrChange', 'table-formatting'],
      ['cellMerge', 'table-cell'],
      ['tcPrChange', 'table-formatting'],
      ['sectPrChange', 'section-formatting'],
    ])
    const result = await decide(body, 'accept')
    expect(result.body).toBe(body.replace(`<w:ins ${by(4)}/>`, ''))
    expect(result.reopened.model.undecidableChanges).toHaveLength(11)
  })
})

describe('how a row is described', () => {
  it('names the row without changing what older readers check', async () => {
    const document = await parseDocx(
      await pack(table(goneRow('accept'), keptRow('Kept')) + p('')),
    )
    const [change] = mainChanges(document)
    expect(document.model.changeSubjects).toEqual([
      {
        changeId: change?.id ?? '',
        subject: 'table-row',
        rowChangeIds: [],
        text: 'Row gone',
      },
    ])
    expect(Object.keys(change ?? {}).sort()).toEqual([
      'author',
      'date',
      'elementName',
      'id',
      'inlinePosition',
      'kind',
      'ooxmlId',
      'storyPartName',
      'text',
    ])
    expect(parseModelJson(serialiseModelJson(document))).toEqual(document.model)
    const { changeSubjects: _, ...known } = document.model
    expect(
      documentModelWireSchema
        .omit({ changeSubjects: true, undecidableChanges: true })
        .parse(document.model),
    ).toEqual(known)
  })
})

describe('what a row takes with it', () => {
  it('lists the other changes in the row', async () => {
    const document = await parseDocx(
      await pack(
        table(
          keptRow('Kept'),
          row(
            cell(p(deletedText('x', 3))),
            `<w:ins ${by(1)}/><w:del ${by(2)}/>`,
          ),
        ) + p(deletedText('y', 4)),
      ),
    )
    const id = (ooxmlId: string) =>
      mainChanges(document).find((change) => change.ooxmlId === ooxmlId)?.id ??
      ''
    expect(
      document.model.changeSubjects?.map(({ rowChangeIds }) => rowChangeIds),
    ).toEqual([
      [id('2'), id('3')],
      [id('1'), id('3')],
    ])
  })

  it('takes its paragraphs off the list', async () => {
    const document = await parseDocx(
      await pack(table(keptRow('Kept'), goneRow('accept')) + p(words('After'))),
    )
    const listed = () =>
      document.model.stories
        .find(({ partName }) => partName === PART)
        ?.paragraphs.map(({ runs }) => runs.map(({ text }) => text).join(''))
    expect(listed()).toEqual(['Kept', 'Row gone', 'After'])
    applyTrackedChangeDecisions(
      document,
      mainChanges(document).map(({ id }) => id),
      'accept',
    )
    expect(listed()).toEqual(['Kept', 'After'])
  })
})
