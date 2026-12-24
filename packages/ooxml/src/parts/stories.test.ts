import { describe, expect, it } from 'bun:test'

import { footnotesXml } from '../../fixtures/fixture-parts'
import { createSequentialModelIdAllocator } from '../model'
import { parseStory } from './stories'

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
const WORD_2010_NS = 'http://schemas.microsoft.com/office/word/2010/wordml'

function identity() {
  return {
    allocator: createSequentialModelIdAllocator(),
    usedIds: new Set<string>(),
    nextChangeId: () => 'change-000001',
  }
}

describe('parseStory nested drawings', () => {
  it('keeps textbox paragraphs out of the parent run and drops Fallback copies', () => {
    const xml = `<w:ftr xmlns:w="${WORD_NS}" xmlns:mc="${MC_NS}" xmlns:w14="${WORD_2010_NS}"><w:p w14:paraId="AAAA0001"><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><w:txbxContent><w:p w14:paraId="BBBB0002"><w:r><w:t>Inside</w:t></w:r></w:p></w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:p w14:paraId="BBBB0002"><w:r><w:t>Inside</w:t></w:r></w:p></w:pict></mc:Fallback></mc:AlternateContent></w:r><w:r><w:t>Outer</w:t></w:r></w:p></w:ftr>`
    const parsed = parseStory('word/footer1.xml', 'footer', xml, identity())
    expect(
      parsed.story.paragraphs.map((paragraph) =>
        paragraph.runs.map((run) => run.text).join(''),
      ),
    ).toEqual(['Outer', 'Inside'])
  })
})

describe('parseStory footnotes', () => {
  it('keeps separator footnote paragraphs in the story', () => {
    const parsed = parseStory(
      'word/footnotes.xml',
      'footnotes',
      footnotesXml,
      identity(),
    )
    expect(parsed.story.paragraphs).toHaveLength(2)
    expect(
      parsed.story.preservedXmlFragments.some((xml) =>
        xml.includes('w:id="-1"'),
      ),
    ).toBe(true)
  })
})

describe('parseStory tracked formatting', () => {
  const by = 'w:id="1" w:author="Ann" w:date="2026-01-01T00:00:00Z"'
  const parse = (body: string) =>
    parseStory(
      'word/document.xml',
      'document',
      `<w:document xmlns:w="${WORD_NS}" xmlns:w14="${WORD_2010_NS}"><w:body>${body}</w:body></w:document>`,
      identity(),
    )

  it('keeps the formatting a tracked change gave, and not what it replaced', () => {
    const { story, trackedChanges } = parse(
      `<w:p><w:pPr><w:jc w:val="center"/><w:pPrChange ${by}><w:pPr><w:jc w:val="right"/></w:pPr></w:pPrChange></w:pPr><w:r><w:rPr><w:b/><w:rPrChange ${by}><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>Bold</w:t></w:r></w:p>`,
    )
    const [paragraph] = story.paragraphs
    expect(paragraph?.preservedXmlFragments).toEqual([
      '<w:pPr><w:jc w:val="center"/></w:pPr>',
    ])
    expect(paragraph?.runs[0]?.preservedXmlFragments).toEqual([
      '<w:rPr><w:b/></w:rPr>',
    ])
    expect(paragraph?.runs[0]?.textRevisionEligible).toBe(false)
    expect(trackedChanges).toHaveLength(2)
  })

  it('keeps the layout of a paragraph whose end is deleted', () => {
    const { story } = parse(
      `<w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:del ${by}/></w:rPr></w:pPr><w:r><w:t>Joined</w:t></w:r></w:p>`,
    )
    expect(story.paragraphs[0]?.preservedXmlFragments.join('')).toContain(
      '<w:jc w:val="center"/>',
    )
  })

  it('keeps a table that has a deleted row', () => {
    const table = `<w:tbl><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:trPr><w:del ${by}/></w:trPr><w:tc><w:p><w:r><w:t>Gone</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`
    expect(parse(table).story.preservedXmlFragments).toEqual([table])
  })
})
