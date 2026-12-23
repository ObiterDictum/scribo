import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import { emptyEditorState } from '@scribo/core'
import {
  describeSelection,
  revealOffsets,
  sameSelection,
} from './editor-selection'

const model: DocumentModelWire = {
  version: 1,
  stories: [
    {
      partName: 'word/document.xml',
      kind: 'document',
      paragraphs: [
        ['p1', 'The Supplier shall deliver.'],
        ['p2', 'The Buyer shall pay.'],
      ].map(([id, text]) => ({
        id: id ?? '',
        runs: [
          { id: `${id ?? ''}-r`, text: text ?? '', preservedXmlFragments: [] },
        ],
        preservedXmlFragments: [],
      })),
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

const saved = emptyEditorState()

describe('describeSelection', () => {
  it('reports a caret with nothing selected', () => {
    expect(
      describeSelection(model, saved, { paragraphId: 'p1', offset: 4 }, []),
    ).toEqual({
      caret: { paragraphId: 'p1', offset: 4 },
      ranges: [],
      text: '',
      edited: false,
    })
  })

  it('reports the selected words and puts the caret at their end', () => {
    expect(
      describeSelection(model, saved, { paragraphId: 'p1', offset: 4 }, [
        { paragraphId: 'p1', from: 4, to: 12 },
      ]),
    ).toEqual({
      caret: { paragraphId: 'p1', offset: 12 },
      ranges: [{ paragraphId: 'p1', from: 4, to: 12 }],
      text: 'Supplier',
      edited: false,
    })
  })

  it('joins a selection over two paragraphs with a line feed', () => {
    const selection = describeSelection(
      model,
      saved,
      { paragraphId: 'p1', offset: 13 },
      [
        { paragraphId: 'p1', from: 13, to: 27 },
        { paragraphId: 'p2', from: 0, to: 0 },
        { paragraphId: 'p2', from: 0, to: 9 },
      ],
    )
    expect(selection.text).toBe('shall deliver.\nThe Buyer')
    expect(
      describeSelection(model, saved, { paragraphId: 'p1', offset: 0 }, [
        { paragraphId: 'p1', from: 0, to: 27 },
        { paragraphId: 'p2', from: 0, to: 0 },
      ]).caret,
    ).toEqual({ paragraphId: 'p2', offset: 0 })
    expect(selection.ranges).toHaveLength(2)
    expect(selection.caret).toEqual({ paragraphId: 'p2', offset: 9 })
  })

  it('says when unsaved typing has moved the offsets', () => {
    const typed = { ...saved, drafts: { 'p1-r': 'The Seller shall deliver.' } }
    expect(
      describeSelection(model, typed, { paragraphId: 'p1', offset: 4 }, [
        { paragraphId: 'p1', from: 4, to: 10 },
      ]),
    ).toMatchObject({ text: 'Seller', edited: true })
    expect(
      describeSelection(model, typed, { paragraphId: 'p2', offset: 0 }, [])
        .edited,
    ).toBe(false)
  })
})

describe('sameSelection', () => {
  it('compares by value', () => {
    const at = (offset: number) =>
      describeSelection(model, saved, { paragraphId: 'p1', offset }, [])
    expect(sameSelection(at(2), at(2))).toBe(true)
    expect(sameSelection(at(2), at(3))).toBe(false)
    expect(sameSelection(null, null)).toBe(true)
    expect(sameSelection(at(2), null)).toBe(false)
  })
})

describe('revealOffsets', () => {
  it('goes to the start of the paragraph when given no offsets', () => {
    expect(revealOffsets({ paragraphId: 'p1' }, 27)).toEqual({ from: 0, to: 0 })
  })

  it('puts a caret at from when there is no to', () => {
    expect(revealOffsets({ paragraphId: 'p1', from: 4 }, 27)).toEqual({
      from: 4,
      to: 4,
    })
  })

  it('keeps the range within the paragraph', () => {
    expect(revealOffsets({ paragraphId: 'p1', from: -3, to: 99 }, 27)).toEqual({
      from: 0,
      to: 27,
    })
    expect(revealOffsets({ paragraphId: 'p1', from: 12, to: 4 }, 27)).toEqual({
      from: 4,
      to: 12,
    })
  })
})
