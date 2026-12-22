import JSZip from 'jszip'
import { describe, expect, it } from 'bun:test'
import type { DocumentEditOperation } from '@scribo/contracts'

import {
  applyDocumentEdits,
  createBlankDocx,
  parseDocx,
  serialiseDocx,
} from './index'

type Build = (paragraphIds: string[]) => DocumentEditOperation[]

async function edit(bytes: Uint8Array, build: Build) {
  const document = await parseDocx(bytes)
  const story = document.model.stories.find((item) => item.kind === 'document')
  const ids = (story?.paragraphs ?? []).map((paragraph) => paragraph.id)
  applyDocumentEdits(document, build(ids))
  return serialiseDocx(document)
}

async function partText(bytes: Uint8Array, name: string) {
  const zip = await JSZip.loadAsync(bytes)
  return (await zip.file(name)?.async('string')) ?? ''
}

const footers = async (bytes: Uint8Array) =>
  (await parseDocx(bytes)).model.stories.filter(
    (story) => story.kind === 'footer',
  )

describe('a new footer', () => {
  it('is added to the document and can then hold a page number', async () => {
    const withFooter = await edit(await createBlankDocx(), () => [
      { type: 'insert_footer' },
    ])
    const [footer] = await footers(withFooter)
    const paragraph = footer?.paragraphs[0]
    if (!paragraph) throw new Error('The footer is missing.')
    const xml = await partText(withFooter, 'word/document.xml')
    expect(xml).toMatch(/<w:sectPr\b[^>]*><w:footerReference\b/u)
    expect(await partText(withFooter, '[Content_Types].xml')).toContain(
      'wordprocessingml.footer+xml',
    )

    const numbered = await edit(withFooter, () => [
      { type: 'insert_page_number', paragraphId: paragraph.id, offset: 0 },
    ])
    expect(await partText(numbered, 'word/footer1.xml')).toContain(' PAGE ')
  })

  it('goes on the first section, which the later ones follow', async () => {
    const text = await edit(await createBlankDocx(), ([id = '']) => [
      { type: 'insert_paragraph_after', paragraphId: id, text: 'Schedule' },
    ])
    const sections = await edit(text, ([id = '']) => [
      { type: 'insert_section_break', paragraphId: id },
    ])
    const xml = await partText(
      await edit(sections, () => [{ type: 'insert_footer' }]),
      'word/document.xml',
    )
    expect(xml.match(/<w:footerReference\b/gu)).toHaveLength(1)
    expect(xml.indexOf('<w:footerReference')).toBeLessThan(
      xml.indexOf('Schedule'),
    )
  })

  it('is refused when the document has one', async () => {
    const withFooter = await edit(await createBlankDocx(), () => [
      { type: 'insert_footer' },
    ])
    await expect(
      edit(withFooter, () => [{ type: 'insert_footer' }]),
    ).rejects.toThrow()
  })
})

describe('text split by an insertion', () => {
  const INSERTIONS: Record<
    string,
    (paragraphId: string, offset: number) => DocumentEditOperation
  > = {
    footnote: (paragraphId, offset) => ({
      type: 'insert_footnote',
      paragraphId,
      offset,
      text: ' See above.',
    }),
    'page break': (paragraphId, offset) => ({
      type: 'insert_break',
      paragraphId,
      offset,
      kind: 'page',
    }),
    'page number': (paragraphId, offset) => ({
      type: 'insert_page_number',
      paragraphId,
      offset,
    }),
  }
  for (const [name, operation] of Object.entries(INSERTIONS)) {
    it(`keeps the space before a ${name}`, async () => {
      const text = await edit(await createBlankDocx(), ([id = '']) => [
        {
          type: 'insert_paragraph_after',
          paragraphId: id,
          text: 'The Supplier shall deliver',
        },
      ])
      const split = await edit(text, ([, id = '']) => [operation(id, 13)])
      expect(await partText(split, 'word/document.xml')).toMatch(
        /<w:t xml:space="preserve">The Supplier <\/w:t>/u,
      )
    })
  }
})
