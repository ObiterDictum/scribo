type WordDecision = {
  name: string
  madeBy: 'Word' | 'hand, decided by Word'
  original: string
  accepted?: string
  rejected?: string
}

const SECTION =
  '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/><w:cols w:space="708"/><w:docGrid w:linePitch="360"/></w:sectPr>'
const PADDING =
  '<w:tblPrEx><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPrEx>'

const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`
const marked = (mark: string, content: string) =>
  `<w:p><w:pPr><w:rPr>${mark}</w:rPr></w:pPr>${content}</w:p>`
const gone = (id: number, text: string) =>
  `<w:del w:id="${String(id)}"><w:r><w:delText>${text}</w:delText></w:r></w:del>`
const goneParagraph = (id: number, text: string, before = '') =>
  marked(`<w:del w:id="${String(id)}"/>`, `${before}${gone(id + 1, text)}`)
const cell = (width: number, content: string, merge = '') =>
  `<w:tc><w:tcPr><w:tcW w:w="${String(width)}" w:type="dxa"/>${merge}</w:tcPr>${content}</w:tc>`
const row = (...cells: string[]) => `<w:tr>${cells.join('')}</w:tr>`
const markedRow = (id: number, ...cells: string[]) =>
  `<w:tr>${PADDING}<w:trPr><w:del w:id="${String(id)}"/></w:trPr>${cells.join('')}</w:tr>`
const table = (widths: number[], ...rows: string[]) =>
  `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblLayout w:type="fixed"/><w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="0"/></w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${String(width)}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`
const control = (id: number, content: string) =>
  `<w:sdt><w:sdtPr><w:alias w:val="B control"/><w:id w:val="${String(id)}"/><w:placeholder><w:docPart w:val="DefaultPlaceholder_-1854013440"/></w:placeholder></w:sdtPr><w:sdtContent>${content}</w:sdtContent></w:sdt>`
const wide = (content: string) => cell(4513, content)
const plainRow = (number: number) =>
  row(
    wide(p(`cell r${String(number)} c1`)),
    wide(p(`cell r${String(number)} c2`)),
  )
const twoRows = table([4513, 4513], plainRow(1), plainRow(2))
const besideCell = (content: string) =>
  p('Before table') +
  table([4513, 4513], row(wide(content), wide(p('cell r1 c2'))), plainRow(2)) +
  p('After table') +
  SECTION
const sectionEnd = `<w:p><w:pPr>${SECTION}</w:pPr></w:p>`
const afterSection = p('After section break') + SECTION
const bookmark = '<w:bookmarkStart w:id="2" w:name="clause"/>'
const bookmarkEnds =
  '<w:p><w:r><w:t>After table</w:t></w:r><w:bookmarkEnd w:id="2"/><w:r><w:t>, bookmark ends here</w:t></w:r></w:p>' +
  p('Last') +
  SECTION
const inner = (first: string, second: string) =>
  table([2148, 2149], first, second)
const outer = (content: string) =>
  p('Before') +
  table(
    [4513, 4513],
    row(wide(p('outer r1 c1')), wide(p('outer r1 c2'))),
    row(wide(content), wide(p('outer r2 c2'))),
  ) +
  p('After') +
  SECTION
const INSERTED = '<w:ins w:id="0"/>'
const DELETED = '<w:del w:id="0"/>'
const merged = (merge: string, text: string, amount: string, gone = '') =>
  `<w:tr>${gone}${cell(4000, text ? p(text) : '<w:p/>', merge)}${cell(4000, p(amount))}</w:tr>`
const STARTS = '<w:vMerge w:val="restart"/>'
const CONTINUES = '<w:vMerge/>'

export const WORD_DECISIONS: WordDecision[] = [
  {
    name: 'an added break before a content control',
    madeBy: 'Word',
    original:
      marked(INSERTED, '<w:r><w:t>Paragraph A</w:t></w:r>') +
      '<w:p/>' +
      control(-443621160, p('Paragraph B')) +
      p('Paragraph C') +
      SECTION,
    accepted:
      p('Paragraph A') +
      '<w:p/>' +
      control(-443621160, p('Paragraph B')) +
      p('Paragraph C') +
      SECTION,
    rejected:
      p('Paragraph A') +
      control(-443621160, p('Paragraph B')) +
      p('Paragraph C') +
      SECTION,
  },
  {
    name: 'an added break before a table',
    madeBy: 'Word',
    original:
      marked(INSERTED, '<w:r><w:t>Before table</w:t></w:r>') +
      '<w:p/>' +
      twoRows +
      p('After table') +
      SECTION,
    accepted:
      p('Before table') + '<w:p/>' + twoRows + p('After table') + SECTION,
    rejected: p('Before table') + twoRows + p('After table') + SECTION,
  },
  {
    name: 'the deleted contents of a cell',
    madeBy: 'Word',
    original: besideCell(
      goneParagraph(0, 'Cell first') + `<w:p>${gone(2, 'Cell last')}</w:p>`,
    ),
    accepted: besideCell('<w:p/>'),
    rejected: besideCell(p('Cell first') + p('Cell last')),
  },
  {
    name: 'an added break at the end of a cell',
    madeBy: 'Word',
    original: besideCell(
      p('Cell first') +
        marked(INSERTED, '<w:r><w:t>Cell last</w:t></w:r>') +
        '<w:p/>',
    ),
    accepted: besideCell(p('Cell first') + p('Cell last') + '<w:p/>'),
    rejected: besideCell(p('Cell first') + p('Cell last')),
  },
  {
    name: 'a deleted break before a section break',
    madeBy: 'Word',
    original:
      marked(DELETED, '<w:r><w:t>Before section break</w:t></w:r>') +
      sectionEnd +
      afterSection,
    accepted:
      `<w:p><w:pPr>${SECTION}</w:pPr><w:r><w:t>Before section break</w:t></w:r></w:p>` +
      afterSection,
    rejected: p('Before section break') + sectionEnd + afterSection,
  },
  {
    name: 'an added break before a section break',
    madeBy: 'Word',
    original:
      marked(INSERTED, '<w:r><w:t>Before section break</w:t></w:r>') +
      '<w:p/>' +
      sectionEnd +
      afterSection,
    accepted: p('Before section break') + '<w:p/>' + sectionEnd + afterSection,
    rejected: p('Before section break') + sectionEnd + afterSection,
  },
  {
    name: 'a deleted table inside a cell',
    madeBy: 'Word',
    original: outer(
      inner(
        markedRow(
          0,
          cell(2148, goneParagraph(1, 'inner r1 c1')),
          cell(2149, goneParagraph(3, 'inner r1 c2')),
        ),
        markedRow(
          5,
          cell(2148, goneParagraph(6, 'inner r2 c1')),
          cell(2149, goneParagraph(8, 'inner r2 c2')),
        ),
      ) + '<w:p/>',
    ),
    accepted: outer('<w:p/>'),
    rejected: outer(
      inner(
        row(cell(2148, p('inner r1 c1')), cell(2149, p('inner r1 c2'))),
        row(cell(2148, p('inner r2 c1')), cell(2149, p('inner r2 c2'))),
      ) + '<w:p/>',
    ),
  },
  {
    name: 'a deleted table at the end of the document',
    madeBy: 'Word',
    original:
      p('Before') +
      table(
        [4513, 4513],
        markedRow(
          0,
          wide(goneParagraph(1, 'cell r1 c1')),
          wide(goneParagraph(3, 'cell r1 c2')),
        ),
        markedRow(
          5,
          wide(goneParagraph(6, 'cell r2 c1')),
          wide(goneParagraph(8, 'cell r2 c2')),
        ),
      ) +
      '<w:p/>' +
      SECTION,
    accepted: p('Before') + '<w:p/>' + SECTION,
    rejected: p('Before') + twoRows + '<w:p/>' + SECTION,
  },
  {
    name: 'a bookmark that starts in a deleted row',
    madeBy: 'Word',
    original:
      p('Before') +
      table(
        [4513, 4513],
        plainRow(1),
        markedRow(
          0,
          wide(
            marked('<w:del w:id="1"/>', `${bookmark}${gone(3, 'cell r2 c1')}`),
          ),
          wide(goneParagraph(4, 'cell r2 c2')),
        ),
        plainRow(3),
      ) +
      bookmarkEnds,
    accepted:
      p('Before') +
      table(
        [4513, 4513],
        plainRow(1),
        row(
          wide(`<w:p>${bookmark}<w:r><w:t>cell r3 c1</w:t></w:r></w:p>`),
          wide(p('cell r3 c2')),
        ),
      ) +
      bookmarkEnds,
    rejected:
      p('Before') +
      table(
        [4513, 4513],
        plainRow(1),
        row(
          wide(`<w:p>${bookmark}<w:r><w:t>cell r2 c1</w:t></w:r></w:p>`),
          wide(p('cell r2 c2')),
        ),
        plainRow(3),
      ) +
      bookmarkEnds,
  },
  {
    name: 'a deleted row that starts a merged cell',
    madeBy: 'hand, decided by Word',
    original:
      p('Merged first column') +
      table(
        [4000, 4000],
        merged(
          STARTS,
          'Merge starts here',
          'Merge starts here amount',
          '<w:trPr><w:del w:id="1"/></w:trPr>',
        ),
        merged(CONTINUES, '', 'amount'),
        merged(CONTINUES, '', 'amount'),
      ) +
      p('After') +
      SECTION,
    accepted:
      p('Merged first column') +
      table(
        [4000, 4000],
        merged(STARTS, '', 'amount'),
        merged(CONTINUES, '', 'amount'),
      ) +
      p('After') +
      SECTION,
    rejected:
      p('Merged first column') +
      table(
        [4000, 4000],
        merged(STARTS, 'Merge starts here', 'Merge starts here amount'),
        merged(CONTINUES, '', 'amount'),
        merged(CONTINUES, '', 'amount'),
      ) +
      p('After') +
      SECTION,
  },
  {
    name: 'a deleted break before a content control',
    madeBy: 'Word',
    original:
      marked(DELETED, '<w:r><w:t>Paragraph A</w:t></w:r>') +
      control(461775167, p('Paragraph B')) +
      p('Paragraph C') +
      SECTION,
    rejected:
      p('Paragraph A') +
      control(461775167, p('Paragraph B')) +
      p('Paragraph C') +
      SECTION,
  },
]

type WordChoice = {
  name: string
  madeBy: WordDecision['madeBy']
  original: string
  decides: 'words' | 'break' | number[]
  action: 'accept' | 'reject'
  result: string
}

const PAGE = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>'
const byAlice = (content: string) =>
  `<w:del w:id="1" w:author="Alice"><w:r><w:delText>${content}</w:delText></w:r></w:del>`
const byBob = '<w:del w:id="2" w:author="Bob"/>'
const rest = p('Beta') + p('End')
const alpha = '<w:r><w:t>Alpha</w:t></w:r>'
const beta = '<w:r><w:t>Beta</w:t></w:r>'
const alphaGone = marked(byBob, byAlice('Alpha')) + rest + PAGE
const joinedOn = `<w:p>${byAlice('Alpha')}${beta}</w:p>${p('End')}`

const signed = (kind: 'ins' | 'del', id: number, author: string, inner = '') =>
  `<w:${kind} w:id="${String(id)}" w:author="${author}"${inner ? `>${inner}</w:${kind}>` : '/>'}`
const ADDED = signed('ins', 1, 'Alice')
const GONE_TOO = signed('del', 5, 'Bob')
const NEXT_GONE = signed('del', 2, 'Bob')
const bobsAlpha = signed(
  'del',
  3,
  'Bob',
  '<w:r><w:delText>Alpha</w:delText></w:r>',
)
const nested = marked(
  signed('del', 2, 'Carol'),
  signed('ins', 1, 'Alice', bobsAlpha),
)
const oneCell = (content: string) => table([4000], row(cell(4000, content)))
const cellText = '<w:r><w:t>Cell</w:t></w:r>'

export const WORD_CHOICES: WordChoice[] = [
  {
    name: 'an added break, with it and the next one deleted',
    madeBy: 'hand, decided by Word',
    original: marked(ADDED + GONE_TOO, alpha) + marked(NEXT_GONE, '') + rest,
    decides: [1],
    action: 'reject',
    result: marked(NEXT_GONE, alpha) + rest,
  },
  {
    name: 'an added break that was deleted',
    madeBy: 'hand, decided by Word',
    original: marked(ADDED + GONE_TOO, alpha) + '<w:p></w:p>' + rest,
    decides: [1],
    action: 'reject',
    result: `<w:p>${alpha}</w:p>${rest}`,
  },
  {
    name: 'an added break after a heading',
    madeBy: 'hand, decided by Word',
    original: `<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:rPr>${ADDED}</w:rPr></w:pPr>${alpha}</w:p>${marked(NEXT_GONE, '')}${rest}`,
    decides: [1],
    action: 'reject',
    result: marked(NEXT_GONE, alpha) + rest,
  },
  {
    name: 'an addition and a break, with a deletion inside the addition',
    madeBy: 'hand, decided by Word',
    original: p('Start') + nested + rest,
    decides: [1, 2],
    action: 'accept',
    result: `${p('Start')}<w:p>${bobsAlpha}${beta}</w:p>${p('End')}`,
  },
  {
    name: 'an addition and a break before a table, with a deletion inside the addition',
    madeBy: 'hand, decided by Word',
    original: p('Start') + nested + oneCell(p('Cell')) + p('End'),
    decides: [1, 2],
    action: 'accept',
    result:
      p('Start') + oneCell(`<w:p>${bobsAlpha}${cellText}</w:p>`) + p('End'),
  },
  {
    name: 'a deleted break on a paragraph whose look was changed',
    madeBy: 'hand, decided by Word',
    original: `<w:p><w:pPr><w:jc w:val="center"/><w:rPr>${NEXT_GONE}</w:rPr><w:pPrChange w:id="3" w:author="Alice"><w:pPr><w:jc w:val="left"/></w:pPr></w:pPrChange></w:pPr>${alpha}</w:p>${rest}`,
    decides: [2],
    action: 'accept',
    result: `<w:p>${alpha}${beta}</w:p>${p('End')}`,
  },
  {
    name: 'only the break of a deleted paragraph',
    madeBy: 'Word',
    original: goneParagraph(0, 'Alpha') + rest + SECTION,
    decides: 'break',
    action: 'accept',
    result: `<w:p>${gone(1, 'Alpha')}${beta}</w:p>${p('End')}${SECTION}`,
  },
  {
    name: 'Bob’s break after words Alice deleted',
    madeBy: 'hand, decided by Word',
    original: alphaGone,
    decides: 'break',
    action: 'accept',
    result: joinedOn + PAGE,
  },
  {
    name: 'words Alice deleted before Bob’s break',
    madeBy: 'hand, decided by Word',
    original: alphaGone,
    decides: 'words',
    action: 'accept',
    result: marked(byBob, '') + rest + PAGE,
  },
  {
    name: 'Bob’s break after words Alice deleted',
    madeBy: 'hand, decided by Word',
    original: alphaGone,
    decides: 'break',
    action: 'reject',
    result: `<w:p>${byAlice('Alpha')}</w:p>${rest}${PAGE}`,
  },
  {
    name: 'words Alice deleted before Bob’s break',
    madeBy: 'hand, decided by Word',
    original: alphaGone,
    decides: 'words',
    action: 'reject',
    result: marked(byBob, alpha) + rest + PAGE,
  },
  {
    name: 'Bob’s break after words nobody deleted',
    madeBy: 'hand, decided by Word',
    original: marked(byBob, alpha) + rest + PAGE,
    decides: 'break',
    action: 'accept',
    result: `<w:p>${alpha}${beta}</w:p>${p('End')}${PAGE}`,
  },
]
