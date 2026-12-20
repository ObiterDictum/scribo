import { describe, expect, it } from 'bun:test'
import type { DocumentSelection } from '@scribo/core'
import { remapCaretPlacement, remapDocumentSelection } from './caret-lineage'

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
