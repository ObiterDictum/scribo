import { describe, expect, it } from 'bun:test'
import { JSDOM } from 'jsdom'
import { parseDocx } from '@scribo/ooxml'

import { documentStory, paragraphPlainText } from './document-model-text'
import { layoutDocument } from './document-page-engine'
import { paragraphFace, runFace } from './document-page-style'
import { storyBlocks } from './document-page-tables'
import { trackedDocx } from './tracked-docx-test-support'

globalThis.DOMParser = new JSDOM('').window.DOMParser

const by = 'w:id="1" w:author="Ann" w:date="2026-01-01T00:00:00Z"'
const words = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
const gone = (text: string) =>
  `<w:del ${by}><w:r><w:delText>${text}</w:delText></w:r></w:del>`
const added = (text: string) => `<w:ins ${by}>${words(text)}</w:ins>`
const deletedMark = `<w:pPr><w:rPr><w:del ${by}/></w:rPr></w:pPr>`
const row = (cells: string[], properties = '') =>
  `<w:tr><w:trPr>${properties}</w:trPr>${cells.map((cell) => `<w:tc>${cell}</w:tc>`).join('')}</w:tr>`
const table = (rows: string, properties = '') =>
  `<w:tbl><w:tblPr>${properties}</w:tblPr><w:tblGrid><w:gridCol w:w="6000"/><w:gridCol w:w="2000"/></w:tblGrid>${rows}</w:tbl>`

/** Numbers each paragraph as Word does, or leaves them without ids. */
const numbered = (body: string, ids: boolean) => {
  let next = 0
  return body.replace(/<w:p>/gu, () =>
    ids
      ? `<w:p w14:paraId="${String((next += 1)).padStart(8, '0')}">`
      : '<w:p>',
  )
}

async function storyOf(body: string) {
  const { model } = await parseDocx(await trackedDocx(body))
  const story = documentStory(model)
  if (!story) throw new Error('missing story')
  return { model, story }
}

describe('a table with tracked rows', () => {
  const body =
    `<w:p>${words('Before')}</w:p>` +
    table(
      row([`<w:p>${words('Service')}</w:p>`, `<w:p>${words('Charge')}</w:p>`]) +
        row(
          [
            `<w:p>${deletedMark}${gone('Set-up')}</w:p>`,
            `<w:p>${deletedMark}</w:p>`,
          ],
          `<w:del ${by}/>`,
        ) +
        row(
          [
            `<w:p>${words('Help ')}${added('desk')}</w:p>`,
            `<w:p>${added('250')}</w:p>`,
          ],
          `<w:ins ${by}/>`,
        ),
    ) +
    `<w:p>${words('After')}</w:p>`

  for (const ids of [true, false])
    it(`keeps its grid ${ids ? 'with' : 'without'} paragraph ids`, async () => {
      const { model, story } = await storyOf(numbered(body, ids))
      const blocks = storyBlocks(story)
      expect(blocks.map(({ type }) => type)).toEqual([
        'paragraph',
        'table',
        'paragraph',
      ])
      const [, block] = blocks
      if (block?.type !== 'table') throw new Error('missing table')
      const text = new Map(
        story.paragraphs.map((item) => [item.id, paragraphPlainText(item)]),
      )
      expect(
        block.table.rows.map(({ cells }) =>
          cells.map(({ paragraphIds }) =>
            paragraphIds.map((id) => text.get(id)),
          ),
        ),
      ).toEqual([
        [['Service'], ['Charge']],
        [[''], []],
        [['Help '], ['']],
      ])
      expect(
        block.table.rows.map(({ cells }) =>
          cells.map(({ widthPct }) => widthPct),
        ),
      ).toEqual([
        [75, 25],
        [75, 25],
        [75, 25],
      ])
      expect(
        model.changes.some(
          ({ kind, paragraphId }) =>
            kind === 'delete' &&
            paragraphId === block.table.rows[1]?.cells[0]?.paragraphIds[0],
        ),
      ).toBe(true)
      expect(
        layoutDocument(model).flatMap((page) =>
          page.blocks.filter(({ type }) => type === 'table'),
        ),
      ).toHaveLength(1)
    })

  it('takes its borders from now, not from before a tracked change', async () => {
    const { story } = await storyOf(
      table(
        row([`<w:p>${added('One')}</w:p>`, `<w:p>${words('Two')}</w:p>`]),
        `<w:tblPrChange ${by}><w:tblPr><w:tblBorders><w:top w:val="single"/></w:tblBorders></w:tblPr></w:tblPrChange>`,
      ),
    )
    const [block] = storyBlocks(story)
    expect(block?.type === 'table' && block.table.bordered).toBe(false)
  })
})

it('shows tracked formatting before it is accepted', async () => {
  const { model, story } = await storyOf(
    `<w:p><w:pPr><w:jc w:val="center"/><w:pPrChange ${by}><w:pPr><w:jc w:val="right"/></w:pPr></w:pPrChange></w:pPr><w:r><w:rPr><w:b/><w:rPrChange ${by}><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>Heading</w:t></w:r></w:p>`,
  )
  const [paragraph] = story.paragraphs
  const [run] = paragraph?.runs ?? []
  if (!paragraph || !run) throw new Error('missing run')
  const face = paragraphFace(paragraph, model.styles)
  expect(face.align).toBe('center')
  const { bold, italic } = runFace(run, face, model.styles)
  expect({ bold, italic }).toEqual({ bold: true, italic: undefined })
})
