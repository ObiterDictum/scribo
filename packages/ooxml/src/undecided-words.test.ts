import { describe, expect, it } from 'bun:test'
import JSZip from 'jszip'

import { buildOoxmlFixture } from '../fixtures/builder'
import { parseDocx } from './parse'
import { serialiseDocx } from './serialise'
import { applyTrackedChangeDecisions } from './tracked-change-decisions'

const PART = 'word/document.xml'
const who = (id: number, author = 'Alice') =>
  `w:id="${String(id)}" w:author="${author}" w:date="2026-01-01T00:00:00Z"`
const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
const gone = (id: number, text: string, author?: string) =>
  `<w:del ${who(id, author)}><w:r><w:delText>${text}</w:delText></w:r></w:del>`
const p = (inner: string, properties = '') =>
  `<w:p>${properties && `<w:pPr>${properties}</w:pPr>`}${inner}</w:p>`
const broken = (id: number, inner: string, kind = 'del', author = 'Bob') =>
  p(inner, `<w:rPr><w:${kind} ${who(id, author)}/></w:rPr>`)
const table = (...cells: string[]) =>
  `<w:tbl><w:tr>${cells.map((cell) => `<w:tc>${cell}</w:tc>`).join('')}</w:tr></w:tbl>`
const LAST = p(run('End'))

async function open(body: string) {
  const zip = await JSZip.loadAsync(
    await buildOoxmlFixture('full-fidelity-with-w14-ids'),
  )
  zip.file(
    PART,
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  )
  return parseDocx(await zip.generateAsync({ type: 'uint8array' }))
}

type Opened = Awaited<ReturnType<typeof open>>

async function bodyOf(document: Opened) {
  const zip = await JSZip.loadAsync(await serialiseDocx(document))
  const xml = (await zip.file(PART)?.async('string')) ?? ''
  return xml
    .slice(xml.indexOf('<w:body>') + 8, xml.indexOf('</w:body>'))
    .replaceAll('<w:rPr></w:rPr>', '')
    .replaceAll('<w:pPr></w:pPr>', '')
}

function decide(
  document: Opened,
  action: 'accept' | 'reject',
  ...sourceIds: number[]
) {
  const ids = document.model.changes
    .filter(
      ({ storyPartName, ooxmlId }) =>
        storyPartName === PART && sourceIds.includes(Number(ooxmlId)),
    )
    .map(({ id }) => id)
  expect(ids).toHaveLength(sourceIds.length)
  return applyTrackedChangeDecisions(document, ids, action)
}

const words = gone(1, 'Alpha')
const next = p(run('Beta'), '<w:jc w:val="center"/>')
const joined = (inner: string) =>
  p(inner + run('Beta'), '<w:jc w:val="center"/>')

describe('a deleted break accepted before the words in front of it', () => {
  it.each([
    [
      'a deletion inside an addition',
      `<w:ins ${who(1)}>${gone(3, 'Alpha')}</w:ins>`,
    ],
    [
      'a move away',
      `<w:moveFromRangeStart w:id="8" w:name="move1" ${who(8).replace('w:id="8" ', '')}/><w:moveFrom ${who(1)}>${run('Alpha')}</w:moveFrom><w:moveFromRangeEnd w:id="8"/>`,
    ],
    [
      'formatting that was changed',
      `<w:del ${who(1)}><w:r><w:rPr><w:b/><w:rPrChange ${who(3)}><w:rPr/></w:rPrChange></w:rPr><w:delText>Alpha</w:delText></w:r></w:del>`,
    ],
    [
      'a changed run with no words',
      `<w:r><w:rPr><w:b/><w:rPrChange ${who(1)}><w:rPr/></w:rPrChange></w:rPr></w:r>`,
    ],
    [
      'a comment',
      `<w:commentRangeStart w:id="9"/>${words}<w:commentRangeEnd w:id="9"/>`,
    ],
    [
      'a bookmark',
      `<w:bookmarkStart w:id="9" w:name="clause"/>${words}<w:bookmarkEnd w:id="9"/>`,
    ],
    ['two authors', words + gone(3, 'Gamma', 'Carol')],
  ])('keeps %s', async (_name, inner) => {
    const document = await open(broken(2, inner) + next + LAST)
    const [mark] = document.model.changes.filter(
      ({ ooxmlId }) => ooxmlId === '2',
    )
    expect(decide(document, 'accept', 2)).toEqual([mark?.id ?? ''])
    expect(await bodyOf(document)).toBe(joined(inner) + LAST)
  })

  it('keeps the second author’s words when only the first’s are chosen', async () => {
    const document = await open(
      broken(2, words + gone(3, 'Gamma', 'Carol')) + next,
    )
    decide(document, 'accept', 1, 2)
    expect(await bodyOf(document)).toBe(joined(gone(3, 'Gamma', 'Carol')))
  })

  const several = broken(2, words) + broken(4, gone(3, 'Gamma')) + next + LAST

  it.each([
    [[2, 4], joined(words + gone(3, 'Gamma')) + LAST],
    [[2], broken(4, words + gone(3, 'Gamma')) + next + LAST],
    [[4], broken(2, words) + joined(gone(3, 'Gamma')) + LAST],
    [[2, 3, 4], joined(words) + LAST],
    [[1, 2, 4], joined(gone(3, 'Gamma')) + LAST],
    [[1, 2, 3, 4], next + LAST],
  ])('decides %j of several in a row', async (chosen, expected) => {
    const document = await open(several)
    decide(document, 'accept', ...chosen)
    expect(await bodyOf(document)).toBe(expected)
  })

  it('joins the first paragraph of a cell to the second', async () => {
    const document = await open(table(broken(2, words) + next) + LAST)
    decide(document, 'accept', 2)
    expect(await bodyOf(document)).toBe(table(joined(words)) + LAST)
  })

  it.each([
    ['the last in a cell', table(p(run('In')) + broken(2, words)) + LAST],
    ['the only one in a cell', table(broken(2, words)) + LAST],
    ['before a table', broken(2, words) + table(LAST) + LAST],
    ['the last in the document', LAST + broken(2, words)],
    [
      'the end of a section',
      p(words, `<w:rPr><w:del ${who(2)}/></w:rPr><w:sectPr/>`) + LAST,
    ],
    [
      'before a content control',
      broken(2, words) +
        `<w:sdt><w:sdtContent>${next}</w:sdtContent></w:sdt>` +
        LAST,
    ],
  ])('refuses when it is %s, then takes both', async (_name, body) => {
    const document = await open(body)
    const before = await bodyOf(document)
    expect(() => decide(document, 'accept', 2)).toThrowError(
      expect.objectContaining({ code: 'invalid-tracked-change-decision' }),
    )
    expect(await bodyOf(document)).toBe(before)
    decide(document, 'accept', 1, 2)
    const after = await bodyOf(document)
    expect(after).not.toContain('Alpha')
    expect(after).not.toContain('<w:del ')
  })

  it.each([
    ['accept', next],
    ['reject', joined(run('Alpha'))],
  ] as const)(
    'follows an earlier decision to %s the words',
    async (action, expected) => {
      const document = await open(broken(2, words) + next)
      decide(document, action, 1)
      decide(document, 'accept', 2)
      expect(await bodyOf(document)).toBe(expected)
    },
  )
})

describe('an added break rejected before the words in front of it', () => {
  it.each([
    ['a deletion', words],
    ['an addition', `<w:ins ${who(1)}>${run('Alpha')}</w:ins>`],
  ])('keeps %s', async (_name, inner) => {
    const document = await open(broken(2, inner, 'ins') + p(run('Beta')) + LAST)
    decide(document, 'reject', 2)
    expect(await bodyOf(document)).toBe(p(inner + run('Beta')) + LAST)
  })
  it.each([
    ['del', 'Bob'],
    ['ins', 'Alice'],
  ])(
    'keeps the undecided %s mark of an empty paragraph it joins',
    async (kind, author) => {
      const heading = '<w:pStyle w:val="Heading1"/>'
      const mark = (id: number, name: string, by: string) =>
        `<w:rPr><w:${name} ${who(id, by)}/></w:rPr>`
      const document = await open(
        p(run('Title'), heading + mark(1, 'ins', 'Alice')) +
          p('', mark(2, kind, author)) +
          next,
      )
      const chosen = document.model.changes.filter(
        ({ ooxmlId }) => ooxmlId === '1',
      )
      expect(decide(document, 'reject', 1)).toEqual(chosen.map(({ id }) => id))
      expect(await bodyOf(document)).toBe(
        p(run('Title'), heading + mark(2, kind, author)) + next,
      )
      const again = await parseDocx(await serialiseDocx(document))
      decide(again, 'reject', 2)
      expect(await bodyOf(again)).toBe(
        kind === 'del' ? p(run('Title'), heading) + next : joined(run('Title')),
      )
    },
  )
})
