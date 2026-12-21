import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import { emptyFormatDrafts } from './document-format-types'
import { documentListMarkers } from './document-page-lists'
import {
  inheritParagraphFormat,
  modelWithPendingParagraphs,
} from './document-paragraph-inherit'

const styles = [
  { styleId: 'Normal', sourceFragment: '<w:style/>' },
  {
    styleId: 'Heading1',
    sourceFragment:
      '<w:style><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>',
  },
  {
    styleId: 'Clause',
    sourceFragment: '<w:style><w:next w:val="ClauseText"/></w:style>',
  },
]

const numbered = (id: string, text = id) => ({
  id,
  runs: [{ id: `${id}-r`, text, preservedXmlFragments: [] }],
  preservedXmlFragments: [
    '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr><w:spacing w:before="60" w:after="120"/><w:jc w:val="both"/></w:pPr>',
  ],
})

const styled = (styleId: string) => ({
  id: 'p1',
  styleId,
  runs: [],
  preservedXmlFragments: [],
})

describe('inheritParagraphFormat', () => {
  it('carries the list, alignment and spacing to every new paragraph', () => {
    const format = inheritParagraphFormat(
      { styles },
      emptyFormatDrafts,
      numbered('p1'),
      ['a', 'b'],
      true,
    )
    for (const id of ['a', 'b']) {
      expect(format.numbering[id]).toEqual({ numId: '3', ilvl: 0 })
      expect(format.paragraphFormats[id]).toEqual({
        alignment: 'both',
        spaceBefore: 60,
        spaceAfter: 120,
      })
    }
  })

  it('goes back to body text after a heading, but not inside one', () => {
    const split = (styleId: string, atEnd: boolean) =>
      inheritParagraphFormat(
        { styles },
        emptyFormatDrafts,
        styled(styleId),
        ['a'],
        atEnd,
      ).paragraphStyles.a
    expect(split('Heading1', true)).toBeUndefined()
    expect(split('Heading1', false)).toBe('Heading1')
    expect(split('Clause', true)).toBe('ClauseText')
  })
})

describe('modelWithPendingParagraphs', () => {
  it('numbers new list items and closes the gap left by removed ones', () => {
    const model = {
      stories: [
        {
          kind: 'document',
          partName: 'word/document.xml',
          paragraphs: [numbered('p1'), numbered('p2'), numbered('p3')],
        },
      ],
      styles,
      numbering: [
        {
          numberingId: '3',
          sourceFragment: '',
          levels: [{ ilvl: 0, start: 1, format: 'decimal', text: '%1.' }],
        },
      ],
    } as unknown as DocumentModelWire
    const pending = modelWithPendingParagraphs(
      model,
      [
        {
          clientId: 'new',
          afterParagraphId: 'p1',
          text: 'New',
          painted: {
            preservedXmlFragments: numbered('x').preservedXmlFragments,
          },
        },
      ],
      ['p2'],
    )
    const markers = documentListMarkers(pending)
    expect([...markers].map(([id, marker]) => [id, marker.text])).toEqual([
      ['p1', '1.'],
      ['new', '2.'],
      ['p3', '3.'],
    ])
  })
})
