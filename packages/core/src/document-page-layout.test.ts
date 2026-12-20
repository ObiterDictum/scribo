import { describe, expect, it } from 'bun:test'
import {
  documentPageBox,
  marginStories,
  sectionColumns,
  contentFrame,
} from './document-page-layout'
import type { DocumentModelWire } from '@scribo/contracts'

const emptyModel: DocumentModelWire = {
  version: 1,
  stories: [
    {
      partName: 'word/document.xml',
      kind: 'document',
      paragraphs: [
        {
          id: 'p1',
          runs: [{ id: 'r1', text: 'Hello', preservedXmlFragments: [] }],
          preservedXmlFragments: [],
        },
      ],
      preservedXmlFragments: [],
      fields: [],
      unanchoredFieldParagraphIds: [],
    },
  ],
  styles: [],
  numbering: [],
  relationships: [],
  preservedXmlFragments: [],
  changes: [],
  comments: [],
  trackRevisions: false,
  markings: {
    documentKind: null,
    draft: false,
    privileged: false,
    withoutPrejudice: false,
  },
}

describe('documentPageBox', () => {
  it('defaults to A4 with one-inch margins when sectPr is absent', () => {
    expect(documentPageBox(emptyModel)).toEqual({
      widthPx: 794,
      heightPx: 1123,
      margin: { top: 96, right: 96, bottom: 96, left: 96 },
      headerPx: 48,
      footerPx: 48,
    })
  })

  it('reads page size and margins from sectPr twips', () => {
    const story = emptyModel.stories[0]
    if (!story) throw new Error('expected document story')
    const model: DocumentModelWire = {
      ...emptyModel,
      stories: [
        {
          ...story,
          preservedXmlFragments: [
            '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="1134" w:bottom="720" w:left="1134" w:header="284" w:footer="284"/></w:sectPr>',
          ],
        },
      ],
    }
    expect(documentPageBox(model)).toEqual({
      widthPx: 794,
      heightPx: 1123,
      margin: { top: 48, right: 76, bottom: 48, left: 76 },
      headerPx: 19,
      footerPx: 19,
    })
  })
})

describe('marginStories', () => {
  it('inherits each reference variant separately and uses first-page headers only on the section first page', () => {
    const story = emptyModel.stories[0]
    if (!story) throw new Error('Missing document story')
    const model: DocumentModelWire = {
      ...emptyModel,
      stories: [
        {
          ...story,
          paragraphs: [
            {
              ...story.paragraphs[0],
              id: 'first',
              runs: [],
              preservedXmlFragments: [
                '<w:sectPr><w:headerReference w:type="default" r:id="default"/><w:headerReference w:type="first" r:id="first"/></w:sectPr>',
              ],
            },
          ],
          preservedXmlFragments: ['<w:sectPr><w:titlePg/></w:sectPr>'],
        },
        ...['default', 'first'].map((id) => ({
          ...story,
          kind: 'header' as const,
          partName: `word/${id}.xml`,
        })),
      ],
      relationships: ['default', 'first'].map((id) => ({
        id,
        sourcePartName: 'word/document.xml',
        type: 'header',
        target: `${id}.xml`,
        sourceFragment: '',
      })),
    }
    expect(marginStories(model, 'header', 0, true)[0]?.partName).toBe(
      'word/default.xml',
    )
    expect(marginStories(model, 'header', 1, true)[0]?.partName).toBe(
      'word/first.xml',
    )
    expect(marginStories(model, 'header', 1, false)[0]?.partName).toBe(
      'word/default.xml',
    )
  })

  it('leaves a first-page header blank when no first variant is defined', () => {
    const story = emptyModel.stories[0]
    if (!story) throw new Error('Missing document story')
    const model: DocumentModelWire = {
      ...emptyModel,
      stories: [
        {
          ...story,
          preservedXmlFragments: [
            '<w:sectPr><w:titlePg/><w:headerReference w:type="default" r:id="default"/></w:sectPr>',
          ],
        },
        { ...story, kind: 'header', partName: 'word/default.xml' },
      ],
      relationships: [
        {
          id: 'default',
          sourcePartName: 'word/document.xml',
          type: 'header',
          target: 'default.xml',
          sourceFragment: '',
        },
      ],
    }
    expect(marginStories(model, 'header', 0, true)).toEqual([])
    expect(marginStories(model, 'header', 0, false)[0]?.partName).toBe(
      'word/default.xml',
    )
  })
  it('keeps a single unnamed footer and drops extra footer parts', () => {
    const model: DocumentModelWire = {
      ...emptyModel,
      stories: [
        ...emptyModel.stories,
        {
          partName: 'word/footer1.xml',
          kind: 'footer',
          paragraphs: [
            {
              id: 'f1',
              runs: [{ id: 'a', text: 'One', preservedXmlFragments: [] }],
              preservedXmlFragments: [],
            },
          ],
          preservedXmlFragments: [],
          fields: [],
          unanchoredFieldParagraphIds: [],
        },
        {
          partName: 'word/footer2.xml',
          kind: 'footer',
          paragraphs: [
            {
              id: 'f2',
              runs: [{ id: 'b', text: 'Two', preservedXmlFragments: [] }],
              preservedXmlFragments: [],
            },
          ],
          preservedXmlFragments: [],
          fields: [],
          unanchoredFieldParagraphIds: [],
        },
      ],
    }
    expect(
      marginStories(model, 'footer').map((story) => story.partName),
    ).toEqual(['word/footer1.xml'])
  })
})

describe('sectionColumns', () => {
  it('treats cols without num as a single column', () => {
    const box = documentPageBox(emptyModel)
    expect(
      sectionColumns(box, '<w:sectPr><w:cols w:space="708"/></w:sectPr>'),
    ).toEqual([{ left: 0, widthPx: 602 }])
  })

  it('splits the content frame into equal columns', () => {
    const box = documentPageBox(emptyModel)
    const columns = sectionColumns(
      box,
      '<w:sectPr><w:cols w:num="2" w:space="720"/></w:sectPr>',
    )
    expect(columns).toHaveLength(2)
    expect(columns[0]?.left).toBe(0)
    expect(columns[1]?.left).toBeGreaterThan(columns[0]?.widthPx ?? 0)
  })
})

describe('contentFrame', () => {
  it('keeps body below a header band that is taller than the top margin', () => {
    const box = documentPageBox(emptyModel)
    const frame = contentFrame(box, { headerPx: 180, footerPx: 120 })
    expect(frame.top).toBe(180)
    expect(frame.bottom).toBe(120)
    expect(frame.heightPx).toBe(box.heightPx - 180 - 120)
    expect(frame.top + frame.heightPx + frame.bottom).toBe(box.heightPx)
  })

  it('never lets the body enter the Word top or bottom margin', () => {
    const box = documentPageBox(emptyModel)
    const frame = contentFrame(box, { headerPx: 48, footerPx: 72 })
    expect(frame.top).toBe(box.margin.top)
    expect(frame.bottom).toBe(box.margin.bottom)
    expect(frame.heightPx).toBe(
      box.heightPx - box.margin.top - box.margin.bottom,
    )
  })
})
