import { describe, expect, it } from 'bun:test'
import type { DocumentSelection } from '@scribo/core'
import {
  remapCaretPlacement,
  remapDocumentSelection,
  savedParagraphId,
} from './caret-lineage'

describe('caret lineage remapping', () => {
  const remap = new Map([['p1', 'p9']])

  it('moves a caret to the remapped paragraph while keeping its offset', () => {
    expect(
      remapCaretPlacement({ paragraphId: 'p1', offset: 4 }, remap),
    ).toEqual({
      paragraphId: 'p9',
      offset: 4,
    })
    expect(
      remapCaretPlacement({ paragraphId: 'p2', offset: 4 }, remap),
    ).toEqual({
      paragraphId: 'p2',
      offset: 4,
    })
  })

  it('remaps both endpoints of a document selection', () => {
    const selection: DocumentSelection = {
      anchor: { paragraphId: 'p1', offset: 1 },
      focus: { paragraphId: 'p2', offset: 2 },
    }
    expect(remapDocumentSelection(selection, remap)).toEqual({
      anchor: { paragraphId: 'p9', offset: 1 },
      focus: { paragraphId: 'p2', offset: 2 },
    })
  })
})

describe('savedParagraphId', () => {
  it('goes by place when the save kept every paragraph', () => {
    const before = ['para-0', 'new', 'para-1']
    const after = ['para-0', 'para-1', 'para-2']
    expect(savedParagraphId('new', before, after)).toBe('para-1')
    expect(savedParagraphId('para-1', before, after)).toBe('para-2')
  })

  it('is not thrown off by deleted paragraphs a save keeps as tracked', () => {
    const before = ['b', 'new']
    const after = ['deleted', 'b', 'saved']
    expect(savedParagraphId('new', before, after)).toBe('saved')
  })

  it('finds nothing for a paragraph that was in neither document', () => {
    expect(savedParagraphId('gone', ['a'], ['a', 'b'])).toBeUndefined()
  })
})
