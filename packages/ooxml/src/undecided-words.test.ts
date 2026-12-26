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
    const fresh = await open(body)
    decide(fresh, 'accept', 1, 2)
    expect(after).toBe(await bodyOf(fresh))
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
        p(run('Title'), mark(2, kind, author)) + next,
      )
      const again = await parseDocx(await serialiseDocx(document))
      decide(again, 'reject', 2)
      expect(await bodyOf(again)).toBe(
        kind === 'del' ? p(run('Title')) + next : joined(run('Title')),
      )
    },
  )
})

const breakOf = (inner: string, ...marks: string[]) =>
  p(inner, marks.length > 0 ? `<w:rPr>${marks.join('')}</w:rPr>` : '')
const added = (id: number) => `<w:ins ${who(id, 'Alice')}/>`
const deleted = (id: number) => `<w:del ${who(id, 'Bob')}/>`
const idOf = (document: Opened, sourceId: number) =>
  document.model.changes.find(({ ooxmlId }) => ooxmlId === String(sourceId))
    ?.id ?? ''

describe('the marks on a break once an added one is rejected', () => {
  const heading = '<w:pStyle w:val="Heading1"/>'
  const twice = p(
    run('Title'),
    `${heading}<w:rPr>${added(1)}${deleted(5)}</w:rPr>`,
  )
  const title = (mark = '') => p(run('Title'), mark && `<w:rPr>${mark}</w:rPr>`)

  it.each([
    ['deleted too', breakOf('', deleted(2)), title(deleted(2))],
    ['not marked', breakOf(''), title()],
    ['added too', breakOf('', added(2)), title(added(2))],
    [
      'added and deleted',
      breakOf('', added(2), deleted(3)),
      title(added(2) + deleted(3)),
    ],
  ])(
    'are those of the empty paragraph it joins, %s',
    async (_name, empty, expected) => {
      const document = await open(twice + empty + next)
      const gone = [idOf(document, 1), idOf(document, 5)]
      expect(decide(document, 'reject', 1).sort()).toEqual(gone.sort())
      expect(await bodyOf(document)).toBe(expected + next)
    },
  )

  it('leave out one that is rejected with it or was before', async () => {
    const together = await open(twice + breakOf('', deleted(2)) + next)
    decide(together, 'reject', 1, 2)
    expect(await bodyOf(together)).toBe(title() + next)
    const before = await open(twice + breakOf('', deleted(2)) + next)
    decide(before, 'reject', 2)
    decide(before, 'reject', 1)
    expect(await bodyOf(before)).toBe(title() + next)
  })

  it('come with the empty paragraph’s own look and what was recorded of it', async () => {
    const look = `<w:b/><w:rPrChange ${who(3)}><w:rPr/></w:rPrChange>`
    const numbering = `<w:numPr><w:numId w:val="1"/><w:ins ${who(4)}/></w:numPr>`
    const properties = `${numbering}<w:rPr>${deleted(2)}${look}</w:rPr>`
    const document = await open(twice + p('', properties) + next)
    const reported = [1, 5].map((id) => idOf(document, id)).sort()
    expect(decide(document, 'reject', 1).sort()).toEqual(reported)
    expect(await bodyOf(document)).toBe(p(run('Title'), properties) + next)
  })

  it('can’t be decided again until the file is read again', async () => {
    const document = await open(twice + breakOf('', deleted(2)) + next)
    decide(document, 'reject', 1)
    const saved = await bodyOf(document)
    expect(() => decide(document, 'reject', 2)).toThrowError(
      expect.objectContaining({ code: 'invalid-tracked-change-decision' }),
    )
    expect(await bodyOf(document)).toBe(saved)
  })
})

describe('a deletion inside an addition that is accepted with the break', () => {
  const inside = gone(3, 'Alpha')
  const outer = `<w:ins ${who(1)}>${inside}</w:ins>`

  it('stays, joined to the next paragraph', async () => {
    const document = await open(broken(2, outer) + next + LAST)
    decide(document, 'accept', 1, 2)
    expect(await bodyOf(document)).toBe(joined(inside) + LAST)
  })

  it('stays when it is formatting on an added run with no words', async () => {
    const formatted = `<w:r><w:rPr><w:b/><w:rPrChange ${who(3)}><w:rPr/></w:rPrChange></w:rPr></w:r>`
    const document = await open(
      broken(2, `<w:ins ${who(1)}>${formatted}</w:ins>`) + next,
    )
    decide(document, 'accept', 1, 2)
    expect(await bodyOf(document)).toBe(joined(formatted))
  })

  it.each([
    ['at the end of a cell', (it: string) => table(p(run('In')) + it) + LAST],
    ['at the end of the document', (it: string) => LAST + it],
    [
      'before a content control',
      (it: string) =>
        `${it}<w:sdt><w:sdtContent>${next}</w:sdtContent></w:sdt>${LAST}`,
    ],
  ])('keeps the break undecided too %s', async (_name, place) => {
    const document = await open(place(broken(2, outer)))
    expect(decide(document, 'accept', 1, 2)).toEqual([idOf(document, 1)])
    expect(await bodyOf(document)).toBe(place(broken(2, inside)))
    const again = await parseDocx(await serialiseDocx(document))
    decide(again, 'accept', 2, 3)
    expect(await bodyOf(again)).not.toContain('Alpha')
  })

  it('lets the break before it go when its own has to wait', async () => {
    const document = await open(
      broken(4, `<w:ins ${who(5)}>${gone(6, 'Gamma')}</w:ins>`) +
        broken(2, outer),
    )
    decide(document, 'accept', 1, 2, 4, 5)
    expect(await bodyOf(document)).toBe(broken(2, gone(6, 'Gamma') + inside))
  })

  it('still refuses the break alone', async () => {
    const document = await open(LAST + broken(2, outer))
    expect(() => decide(document, 'accept', 2)).toThrowError(
      expect.objectContaining({ code: 'invalid-tracked-change-decision' }),
    )
  })
})

describe('a deleted break with nothing to join', () => {
  const after = table(LAST) + LAST

  it('goes with words that were accepted before it', async () => {
    const document = await open(LAST + broken(2, words) + after)
    decide(document, 'accept', 1)
    decide(document, 'accept', 2)
    expect(await bodyOf(document)).toBe(LAST + after)
    decide(document, 'accept', 2)
    expect(await bodyOf(document)).toBe(LAST + after)
  })

  it('goes when only the look of its paragraph is undecided', async () => {
    const look = `<w:jc w:val="center"/><w:rPr>${deleted(2)}</w:rPr><w:pPrChange ${who(3)}><w:pPr/></w:pPrChange>`
    const document = await open(LAST + p(words, look) + after)
    expect(decide(document, 'accept', 1, 2)).toContain(idOf(document, 3))
    expect(await bodyOf(document)).toBe(LAST + after)
  })
  it('forgets how it would have joined when another break is refused', async () => {
    const body =
      broken(2, `<w:bookmarkStart w:id="9" w:name="clause"/>${words}`) +
      next +
      broken(4, gone(3, 'Gamma'))
    const document = await open(body)
    expect(() => decide(document, 'accept', 2, 4)).toThrow()
    decide(document, 'accept', 1, 2)
    const fresh = await open(body)
    decide(fresh, 'accept', 1, 2)
    expect(await bodyOf(document)).toBe(await bodyOf(fresh))
  })
})

describe('accepting everything that can be decided', () => {
  const unreadable =
    '<w:rPrChange w:id="3" w:author="Alice"><w:pPr/></w:rPrChange>'
  const emptyRun = `<w:r><w:rPr><w:b/>${unreadable}</w:rPr></w:r>`

  it('is not held up by a look that can’t be read at a section’s end', async () => {
    const look = `<w:rPr>${deleted(2)}<w:b/>${unreadable}</w:rPr><w:sectPr/>`
    const document = await open(LAST + p(words, look) + LAST)
    decide(document, 'accept', 1, 2)
    expect(await bodyOf(document)).toBe(LAST + LAST)
  })

  it('reports a look that can’t be read when it goes with its empty run', async () => {
    const document = await open(
      LAST + broken(2, words + emptyRun) + table(LAST) + LAST,
    )
    const all = [1, 2, 3].map((id) => idOf(document, id)).sort()
    expect(decide(document, 'accept', 1, 2).sort()).toEqual(all)
    expect(await bodyOf(document)).toBe(LAST + table(LAST) + LAST)
  })

  it('leaves the break at a section’s end with an empty run it can’t read', async () => {
    const mark = `<w:rPr>${deleted(2)}</w:rPr><w:sectPr/>`
    const document = await open(LAST + p(words + emptyRun, mark) + LAST)
    expect(decide(document, 'accept', 1, 2)).toEqual([idOf(document, 1)])
    expect(await bodyOf(document)).toBe(LAST + p(emptyRun, mark) + LAST)
    const again = await parseDocx(await serialiseDocx(document))
    expect(() => decide(again, 'accept', 2)).toThrowError(
      expect.objectContaining({ code: 'invalid-tracked-change-decision' }),
    )
  })

  it('refuses the break when a move that wasn’t chosen is in its paragraph', async () => {
    const stray = `<w:moveFrom ${who(3)}>${run('Gamma')}</w:moveFrom>`
    const document = await open(
      LAST + broken(2, words + stray) + table(p(gone(4, 'Delta'))) + LAST,
    )
    const before = await bodyOf(document)
    expect(() => decide(document, 'accept', 1, 2, 4)).toThrowError(
      expect.objectContaining({ code: 'invalid-tracked-change-decision' }),
    )
    expect(await bodyOf(document)).toBe(before)
  })
})

describe('deletions left in front of a table when their break goes', () => {
  const inCell = (inner: string) => table(p(inner + run('Cell'))) + LAST
  const cells = table(p(run('Cell'))) + LAST

  it.each([
    ['one', broken(2, words), [2], words],
    [
      'all of several paragraphs',
      broken(2, words) + broken(4, gone(3, 'Gamma')),
      [2, 4],
      words + gone(3, 'Gamma'),
    ],
    [
      'what is left beside one that is accepted',
      broken(2, words + gone(3, 'Gamma')),
      [1, 2],
      gone(3, 'Gamma'),
    ],
    [
      'a bookmark round one',
      broken(
        2,
        `<w:bookmarkStart w:id="9" w:name="clause"/>${words}<w:bookmarkEnd w:id="9"/>`,
      ),
      [2],
      `<w:bookmarkStart w:id="9" w:name="clause"/>${words}<w:bookmarkEnd w:id="9"/>`,
    ],
  ])('moves %s into its first cell', async (_name, body, chosen, moved) => {
    const document = await open(LAST + body + cells)
    decide(document, 'accept', ...chosen)
    expect(await bodyOf(document)).toBe(LAST + inCell(moved))
    const again = await parseDocx(await serialiseDocx(document))
    decide(
      again,
      'reject',
      ...again.model.changes.map((c) => Number(c.ooxmlId)),
    )
    expect(await bodyOf(again)).toContain(
      moved.includes('Alpha') ? 'Alpha' : 'Gamma',
    )
  })

  it.each([
    ['is empty', table('<w:p/>'), table(p(words))],
    [
      'joins its next one too',
      table(broken(4, run('In')) + p(run('Cell'))),
      table(p(words + run('In') + run('Cell'))),
    ],
  ])('does so when the paragraph there %s', async (name, place, expected) => {
    const document = await open(broken(2, words) + place + LAST)
    decide(document, 'accept', ...(name === 'is empty' ? [2] : [2, 4]))
    expect(await bodyOf(document)).toBe(expected + LAST)
  })

  it('fills the paragraph a cell keeps when all it holds goes too', async () => {
    const document = await open(
      broken(2, words) + table(broken(4, gone(5, 'Old'))) + LAST,
    )
    decide(document, 'accept', 2, 4, 5)
    expect(await bodyOf(document)).toBe(table(p(words)) + LAST)
  })

  it('passes over a row that is removed with them', async () => {
    const row = (mark: string, text: string) =>
      `<w:tr>${mark}<w:tc>${p(run(text))}</w:tc></w:tr>`
    const removed = row(`<w:trPr>${deleted(5)}</w:trPr>`, 'Old')
    const document = await open(
      `${broken(2, words)}<w:tbl>${removed}${row('', 'Cell')}</w:tbl>${LAST}`,
    )
    decide(document, 'accept', 2, 5)
    expect(await bodyOf(document)).toBe(inCell(words))
  })

  it('can’t be decided again until the file is read again', async () => {
    const document = await open(broken(2, words) + cells)
    decide(document, 'accept', 2)
    expect(() => decide(document, 'accept', 1)).toThrowError(
      expect.objectContaining({ code: 'invalid-tracked-change-decision' }),
    )
    expect(await bodyOf(document)).toBe(inCell(words))
  })

  it.each([
    ['words nobody deleted', broken(4, run('Live')) + broken(2, words) + cells],
    [
      'a side of a move',
      broken(2, `${words}<w:moveFrom ${who(4)}>${run('Gone')}</w:moveFrom>`) +
        cells,
    ],
    [
      'a content control in the cell',
      broken(2, words) +
        table(`<w:sdt><w:sdtContent>${LAST}</w:sdtContent></w:sdt>`) +
        LAST,
    ],
  ])('is still refused with %s', async (_name, body) => {
    const document = await open(body)
    const before = await bodyOf(document)
    const chosen = body.includes('Live') ? [2, 4] : [2]
    expect(() => decide(document, 'accept', ...chosen)).toThrowError(
      expect.objectContaining({ code: 'invalid-tracked-change-decision' }),
    )
    expect(await bodyOf(document)).toBe(before)
  })
})

describe('deletions in front of a table that is itself tracked', () => {
  const row = (mark: string, ...cells: string[]) =>
    `<w:tr>${mark && `<w:trPr>${mark}</w:trPr>`}${cells.map((cell) => `<w:tc>${cell}</w:tc>`).join('')}</w:tr>`
  const rows = (...inner: string[]) => `<w:tbl>${inner.join('')}</w:tbl>${LAST}`
  const cell = p(run('Cell'))
  const added = `<w:ins ${who(5, 'Dan')}/>`
  const taken = `<w:del ${who(5, 'Dan')}/>`
  const refusal = (reason: string) =>
    expect.objectContaining({ code: 'invalid-tracked-change-decision', reason })

  it.each([
    ['an added row', rows(row(added, cell), row('', cell))],
    ['a deleted row', rows(row(taken, cell), row('', cell))],
    ['the only row, so a whole added table', rows(row(added, cell))],
    ['the only row, so a whole deleted table', rows(row(taken, cell))],
    [
      'a row with merged first cells',
      rows(
        row(
          added,
          `<w:tcPr><w:gridSpan w:val="2"/><w:vMerge w:val="restart"/></w:tcPr>${cell}`,
        ),
        row('', `<w:tcPr><w:vMerge/></w:tcPr>${cell}`),
      ),
    ],
  ])('wait for %s to be decided', async (_name, place) => {
    for (const wrap of [
      (inner: string) => inner,
      (inner: string) => rows(row('', inner)),
    ]) {
      const body = wrap(broken(2, words) + place)
      const document = await open(body)
      expect(document.model.undecidableChanges).toBeUndefined()
      const before = await bodyOf(document)
      expect(() => decide(document, 'accept', 2)).toThrowError(
        refusal('undecided-table-row'),
      )
      expect(await bodyOf(document)).toBe(before)
      for (const action of ['accept', 'reject'] as const)
        for (const reread of [true, false]) {
          const goes = (action === 'accept') === body.includes(taken)
          if (goes && !reread) continue
          let decided = await open(body)
          decide(decided, action, 5)
          if (reread) decided = await parseDocx(await serialiseDocx(decided))
          decide(decided, 'accept', 2)
          const after = await parseDocx(await serialiseDocx(decided))
          decide(after, 'reject', 1)
          expect(await bodyOf(after)).toContain('Alpha')
        }
    }
  })

  it('move with the row when both are accepted together', async () => {
    const document = await open(
      broken(2, words) + rows(row(added, cell), row('', cell)),
    )
    decide(document, 'accept', 2, 5)
    expect((await bodyOf(document)).replace('<w:trPr></w:trPr>', '')).toBe(
      rows(row('', p(words + run('Cell'))), row('', cell)),
    )
  })

  it('wait for every mark on the row', async () => {
    const document = await open(
      broken(2, words) + rows(row(added + `<w:del ${who(6)}/>`, cell)),
    )
    expect(() => decide(document, 'accept', 2, 5)).toThrowError(
      refusal('undecided-table-row'),
    )
  })

  it.each([
    ['ins', 'undecided-cell-break', 'accept'],
    ['del', 'undecided-cell-break', 'reject'],
    ['moveFrom', 'undecided-cell-move', undefined],
    ['moveTo', 'undecided-cell-move', undefined],
  ] as const)(
    'wait for a pending %s on the break of the paragraph they would join',
    async (kind, reason, keeps) => {
      for (const place of [
        broken(7, run('Cell'), kind, 'Dan'),
        broken(8, gone(9, 'Old')) + broken(7, run('Cell'), kind, 'Dan'),
      ]) {
        const chosen = place.includes('Old') ? [2, 8, 9] : [2]
        const body = broken(2, words) + rows(row('', place))
        const document = await open(body)
        const before = await bodyOf(document)
        expect(() => decide(document, 'accept', ...chosen)).toThrowError(
          refusal(reason),
        )
        expect(await bodyOf(document)).toBe(before)
        if (!keeps) continue
        decide(document, keeps, 7)
        const decided = await parseDocx(await serialiseDocx(document))
        decide(decided, 'accept', ...chosen)
        expect(await bodyOf(decided)).toBe(
          rows(row('', p(words + run('Cell')))),
        )
        if (keeps === 'reject') continue
        const together = await open(body)
        decide(together, 'accept', ...chosen, 7)
        expect(await bodyOf(together)).toBe(await bodyOf(decided))
      }
    },
  )

  it('look past a row that goes to the one that takes its place', async () => {
    const document = await open(
      broken(2, words) +
        rows(row(`<w:del ${who(6)}/>`, cell), row(added, cell), row('', cell)),
    )
    expect(() => decide(document, 'accept', 2, 6)).toThrowError(
      refusal('undecided-table-row'),
    )
  })

  it.each(['cellIns', 'cellDel', 'cellMerge'])(
    'stay out of a cell with %s, which can’t be decided here',
    async (mark) => {
      const document = await open(
        broken(2, words) +
          rows(row('', `<w:tcPr><w:${mark} ${who(5)}/></w:tcPr>${cell}`, cell)),
      )
      const before = await bodyOf(document)
      expect(() => decide(document, 'accept', 2)).toThrowError(
        refusal('table-cell'),
      )
      expect(await bodyOf(document)).toBe(before)
      decide(document, 'accept', 1, 2)
      expect(await bodyOf(document)).not.toContain('Alpha')
    },
  )

  it('leave a break that only an addition kept from going waiting', async () => {
    const document = await open(
      broken(2, `<w:ins ${who(3)}>${words}</w:ins>`) +
        rows(row(added, cell), row('', cell)),
    )
    expect(decide(document, 'accept', 2, 3)).toEqual([idOf(document, 3)])
    expect(await bodyOf(document)).toContain('Alpha')
    const again = await parseDocx(await serialiseDocx(document))
    decide(again, 'accept', 2, 5)
    expect(await bodyOf(again)).toContain('Alpha')
  })
})
