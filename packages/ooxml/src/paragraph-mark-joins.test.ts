import { describe, expect, it } from 'bun:test'
import JSZip from 'jszip'

import { buildOoxmlFixture } from '../fixtures/builder'
import { applyDocumentEdits } from './model-edits'
import { parseDocx } from './parse'
import { serialiseDocx } from './serialise'
import { applyTrackedChangeDecisions } from './tracked-change-decisions'

const WHO = 'w:author="A" w:date="2026-08-12T12:00:00Z"'
const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
const del = (text: string, id: number) =>
  `<w:del w:id="${String(id)}" ${WHO}><w:r><w:delText>${text}</w:delText></w:r></w:del>`
const props = (style: string, deletedMarkId?: number) =>
  `<w:pPr><w:pStyle w:val="${style}"/>${
    deletedMarkId === undefined
      ? ''
      : `<w:rPr><w:del w:id="${String(deletedMarkId)}" ${WHO}/></w:rPr>`
  }</w:pPr>`
const para = (...content: string[]) => `<w:p>${content.join('')}</w:p>`

async function parseBody(...body: string[]) {
  const zip = await JSZip.loadAsync(
    await buildOoxmlFixture('full-fidelity-with-w14-ids'),
  )
  zip.file(
    'word/document.xml',
    `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}</w:body></w:document>`,
  )
  return parseDocx(await zip.generateAsync({ type: 'uint8array' }))
}

type Parsed = Awaited<ReturnType<typeof parseBody>>

const outline = (document: Parsed) =>
  document.model.stories
    .find(({ kind }) => kind === 'document')
    ?.paragraphs.map(({ styleId, runs }) => [
      styleId,
      runs.map(({ text }) => text).join(''),
    ])

async function decide(
  document: Parsed,
  action: 'accept' | 'reject',
  ...sourceIds: string[]
) {
  const ids = document.model.changes
    .filter(
      ({ ooxmlId }) =>
        sourceIds.length === 0 || sourceIds.includes(ooxmlId ?? ''),
    )
    .map(({ id }) => id)
  applyTrackedChangeDecisions(document, ids, action)
  return parseDocx(await serialiseDocx(document))
}

async function expectRefused(
  document: Parsed,
  reason: string,
  action: 'accept' | 'reject' = 'accept',
) {
  const xml = await body(document)
  expect(document.model.undecidableChanges).toEqual([
    expect.objectContaining({ decision: action, reason }),
  ])
  expect(() =>
    applyTrackedChangeDecisions(
      document,
      document.model.changes.map(({ id }) => id),
      action,
    ),
  ).toThrowError(
    expect.objectContaining({ code: 'invalid-tracked-change-decision' }),
  )
  expect(await body(document)).toBe(xml)
  const other = await decide(
    document,
    action === 'accept' ? 'reject' : 'accept',
  )
  expect(other.model.changes).toEqual([])
}

async function body(document: Parsed) {
  const zip = await JSZip.loadAsync(await serialiseDocx(document))
  return zip.file('word/document.xml')?.async('string')
}

const joined = () =>
  parseBody(
    para(props('Heading1', 1), run('First.')),
    para(props('Quote'), run('Second.')),
  )

describe('deleted paragraph marks on paragraphs that keep text', () => {
  it('shows the paragraph while the deletion is pending', async () => {
    expect(outline(await joined())).toEqual([
      ['Heading1', 'First.'],
      ['Quote', 'Second.'],
    ])
  })

  it('joins the text onto the next paragraph on accept', async () => {
    const result = await decide(await joined(), 'accept')
    expect(outline(result)).toEqual([['Quote', 'First.Second.']])
    expect(result.model.changes).toEqual([])
  })

  it('keeps both paragraphs on reject', async () => {
    const result = await decide(await joined(), 'reject')
    expect(outline(result)).toEqual([
      ['Heading1', 'First.'],
      ['Quote', 'Second.'],
    ])
    expect(result.model.changes).toEqual([])
  })

  it('joins a run of paragraphs and removes emptied ones between them', async () => {
    const document = await parseBody(
      para(props('Heading1', 1), run('One.'), del('gone', 2)),
      para(props('Quote', 3), del('All gone', 4)),
      '<w:bookmarkStart w:id="50" w:name="b"/><w:bookmarkEnd w:id="50"/>',
      para(props('Quote', 5), run('Two.')),
      para(props('Body'), run('Three.')),
      para(run('Four.')),
    )
    const result = await decide(document, 'accept')
    expect(outline(result)).toEqual([
      ['Body', 'One.Two.Three.'],
      [undefined, 'Four.'],
    ])
    expect(result.model.changes).toEqual([])
  })

  it('leaves the next paragraph’s own revisions pending', async () => {
    const document = await parseBody(
      para(props('Heading1', 1), run('One.')),
      para(props('Quote', 2), run('Two.'), del('x', 3)),
      para(run('Three.')),
    )
    const once = await decide(document, 'accept', '1')
    expect(outline(once)).toEqual([
      ['Quote', 'One.Two.'],
      [undefined, 'Three.'],
    ])
    expect(once.model.changes.map(({ ooxmlId }) => ooxmlId)).toEqual(['2', '3'])
    const all = await decide(once, 'accept')
    expect(outline(all)).toEqual([[undefined, 'One.Two.Three.']])
  })

  it('applies decisions on the surviving properties as they move', async () => {
    const document = await parseBody(
      para(props('Heading1', 1), run('One.')),
      para(
        `<w:pPr><w:pStyle w:val="Quote"/><w:pPrChange w:id="2" ${WHO}><w:pPr><w:pStyle w:val="Body"/></w:pPr></w:pPrChange></w:pPr>`,
        run('Two.'),
      ),
    )
    const result = await decide(document, 'accept')
    expect(outline(result)).toEqual([['Quote', 'One.Two.']])
    expect(result.model.changes).toEqual([])
  })

  it('keeps the text when the next paragraph is empty', async () => {
    const document = await parseBody(
      para(props('Heading1', 1), run('One.')),
      '<w:p/>',
      para(run('Two.')),
    )
    expect(outline(await decide(document, 'accept'))).toEqual([
      [undefined, 'One.'],
      [undefined, 'Two.'],
    ])
  })

  it.each([
    [
      'a table',
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
    ],
    ['the end of the document', ''],
  ])('refuses to clear the mark when %s follows it', async (_name, after) => {
    const document = await parseBody(
      para(run('Before.')),
      para(props('Heading1', 1), run('One.')),
      after,
    )
    await expectRefused(document, 'no-next-paragraph')
  })

  it('refuses to clear the mark of a paragraph that ends a section', async () => {
    const document = await parseBody(
      para(
        `<w:pPr><w:rPr><w:del w:id="1" ${WHO}/></w:rPr><w:sectPr/></w:pPr>`,
        run('One.'),
      ),
      para(run('Two.')),
    )
    await expectRefused(document, 'section-break')
  })

  it('refuses to clear an added mark there too, and takes an empty paragraph out', async () => {
    const added = `<w:pPr><w:rPr><w:ins w:id="1" ${WHO}/></w:rPr></w:pPr>`
    const table =
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
    await expectRefused(
      await parseBody(para(added, run('One.')), table),
      'no-next-paragraph',
      'reject',
    )
    const result = await decide(
      await parseBody(
        para(run('Before.')),
        para(added, `<w:ins w:id="2" ${WHO}>${run('New.')}</w:ins>`),
        table,
      ),
      'reject',
    )
    expect(outline(result)?.map(([, text]) => text)).toEqual([
      'Before.',
      'Cell',
    ])
  })

  it('takes out an empty paragraph that was added and then deleted', async () => {
    const result = await decide(
      await parseBody(
        para(run('Before.')),
        para(
          `<w:pPr><w:rPr><w:ins w:id="1" ${WHO}/><w:del w:id="2" ${WHO}/></w:rPr></w:pPr>`,
        ),
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
      ),
      'reject',
    )
    expect(outline(result)?.map(([, text]) => text)).toEqual([
      'Before.',
      'Cell',
    ])
    expect(result.model.changes).toEqual([])
  })

  it('leaves one empty paragraph when it is all a cell has', async () => {
    const result = await decide(
      await parseBody(
        `<w:tbl><w:tr><w:tc>${para(
          `<w:pPr><w:rPr><w:ins w:id="1" ${WHO}/></w:rPr></w:pPr>`,
          `<w:ins w:id="2" ${WHO}>${run('New.')}</w:ins>`,
        )}</w:tc></w:tr></w:tbl>`,
        para(run('After.')),
      ),
      'reject',
    )
    expect(outline(result)?.map(([, text]) => text)).toEqual(['', 'After.'])
    expect(result.model.changes).toEqual([])
  })

  it('joins across a table that is removed with it', async () => {
    const result = await decide(
      await parseBody(
        para(props('Heading1', 1), run('One.')),
        `<w:tbl><w:tr><w:trPr><w:del w:id="2" ${WHO}/></w:trPr><w:tc><w:p/></w:tc></w:tr></w:tbl>`,
        para(props('Quote'), run('Two.')),
      ),
      'accept',
    )
    expect(outline(result)).toEqual([['Quote', 'One.Two.']])
    expect(result.model.changes).toEqual([])
  })

  it('refuses rather than dropping an unsaved edit in moved properties', async () => {
    const document = await joined()
    const next = document.model.stories[0]?.paragraphs[1]
    if (!next) throw new Error('Paragraph is missing.')
    applyDocumentEdits(document, [
      { type: 'set_paragraph_style', paragraphId: next.id, styleId: null },
    ])
    const ids = document.model.changes
      .filter(({ ooxmlId }) => ooxmlId === '1')
      .map(({ id }) => id)
    expect(() =>
      applyTrackedChangeDecisions(document, ids, 'accept'),
    ).toThrowError(
      expect.objectContaining({ code: 'invalid-tracked-change-decision' }),
    )
  })
})
