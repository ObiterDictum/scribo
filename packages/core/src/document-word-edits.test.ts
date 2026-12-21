import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import {
  applyDeleteBackward,
  applyDeleteForward,
  applyPasteText,
  applySplitParagraph,
  applyWordEdit,
  blockText,
  emptyEditorState,
} from './document-word-edits'

const twoParagraphs: DocumentModelWire = {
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
        {
          id: 'p2',
          runs: [{ id: 'r2', text: 'World', preservedXmlFragments: [] }],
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

describe('applyPasteText', () => {
  const paste = (text: string, from: number, to = from) => {
    let next = 0
    return applyPasteText(
      twoParagraphs,
      emptyEditorState(),
      { paragraphId: 'p1', from, to },
      text,
      () => `new-${String((next += 1))}`,
    )
  }

  it('starts a paragraph at each pasted line', () => {
    const result = paste('one\r\n\r\nthree', 2)
    if (!result) throw new Error('the paste was refused')
    const { state, caret } = result
    const added = state.inserts.map((item) => item.clientId)
    expect(added).toHaveLength(2)
    expect(blockText(twoParagraphs, state, 'p1')).toBe('Heone')
    expect(blockText(twoParagraphs, state, caret.paragraphId)).toBe('threello')
    expect(caret.offset).toBe('three'.length)
  })

  it('replaces the selected text and ignores one closing line break', () => {
    const result = paste('Goodbye\n', 0, 5)
    expect(result?.state.inserts).toEqual([])
    expect(result && blockText(twoParagraphs, result.state, 'p1')).toBe(
      'Goodbye',
    )
  })
})

describe('applyDeleteBackward', () => {
  it('joins onto the previous paragraph while keeping the moved run', () => {
    const result = applyDeleteBackward(twoParagraphs, emptyEditorState(), {
      paragraphId: 'p2',
      offset: 0,
    })
    expect(result?.caret).toEqual({ paragraphId: 'p1', offset: 5 })
    expect(result?.state.deletedParagraphIds).toEqual(['p2'])
    expect(result?.state.extraRuns.p1).toEqual([
      { id: 'r2', text: 'World', preservedXmlFragments: [] },
    ])
  })

  it('deletes the previous character inside a run', () => {
    const result = applyDeleteBackward(twoParagraphs, emptyEditorState(), {
      paragraphId: 'p1',
      offset: 5,
    })
    expect(result?.state.drafts.r1).toBe('Hell')
    expect(result?.caret).toEqual({ paragraphId: 'p1', offset: 4 })
  })

  it('stores no extra run for an edit inside the stored runs', () => {
    const result = applyDeleteBackward(twoParagraphs, emptyEditorState(), {
      paragraphId: 'p1',
      offset: 2,
    })

    expect(result?.state.extraRuns).toEqual({})
  })

  it('does not join the first paragraph', () => {
    expect(
      applyDeleteBackward(twoParagraphs, emptyEditorState(), {
        paragraphId: 'p1',
        offset: 0,
      }),
    ).toBeUndefined()
  })

  it('refuses a join on a wire served without field metadata', () => {
    const legacy = JSON.parse(JSON.stringify(twoParagraphs)) as {
      stories: Record<string, unknown>[]
    }
    for (const story of legacy.stories) {
      delete story.fields
      delete story.unanchoredFieldParagraphIds
    }
    const wire = legacy as DocumentModelWire
    expect(
      applyDeleteBackward(wire, emptyEditorState(), {
        paragraphId: 'p2',
        offset: 0,
      }),
    ).toBeUndefined()
    expect(
      applyDeleteBackward(wire, emptyEditorState(), {
        paragraphId: 'p2',
        offset: 3,
      }),
    ).toBeDefined()
  })

  it('cannot remove the only paragraph', () => {
    const only: DocumentModelWire = {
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
    expect(
      applyDeleteBackward(only, emptyEditorState(), {
        paragraphId: 'p1',
        offset: 0,
      }),
    ).toBeUndefined()
    expect(
      applyDeleteForward(only, emptyEditorState(), {
        paragraphId: 'p1',
        offset: 5,
      }),
    ).toBeUndefined()
  })
})

describe('applyDeleteForward', () => {
  it('joins the next paragraph at the end of the current one', () => {
    const result = applyDeleteForward(twoParagraphs, emptyEditorState(), {
      paragraphId: 'p1',
      offset: 5,
    })
    expect(result?.caret).toEqual({ paragraphId: 'p1', offset: 5 })
    expect(result?.state.deletedParagraphIds).toEqual(['p2'])
    expect(result?.state.extraRuns.p1).toEqual([
      { id: 'r2', text: 'World', preservedXmlFragments: [] },
    ])
  })
})

describe('field-boundary joins', () => {
  const fieldModel: DocumentModelWire = {
    version: 1,
    stories: [
      {
        partName: 'word/document.xml',
        kind: 'document',
        paragraphs: ['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => ({
          id,
          runs: [{ id: `${id}-r`, text: id, preservedXmlFragments: [] }],
          preservedXmlFragments: [],
        })),
        preservedXmlFragments: [],
        fields: [
          {
            headId: 'p2',
            tailId: 'p4',
            closed: true,
            boundaryIds: ['p2', 'p4'],
            paragraphIds: ['p2', 'p3', 'p4'],
            resultIds: ['p2', 'p3'],
            instruction: ' TOA \\h \\c "1" ',
            rangeReplaceable: true,
            boundariesAnchored: true,
          },
        ],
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

  it('refuses to join away a paragraph holding only one boundary', () => {
    expect(
      applyDeleteBackward(fieldModel, emptyEditorState(), {
        paragraphId: 'p4',
        offset: 0,
      }),
    ).toBeUndefined()
    expect(
      applyDeleteForward(fieldModel, emptyEditorState(), {
        paragraphId: 'p1',
        offset: 2,
      }),
    ).toBeUndefined()
    expect(
      applyDeleteForward(fieldModel, emptyEditorState(), {
        paragraphId: 'p1',
        offset: 1,
      }),
    ).toBeDefined()
  })

  it('joins the boundary away once the rest of the field is marked', () => {
    const result = applyDeleteBackward(
      fieldModel,
      { ...emptyEditorState(), deletedParagraphIds: ['p2', 'p3'] },
      { paragraphId: 'p4', offset: 0 },
    )
    expect(result?.state.deletedParagraphIds).toEqual(['p2', 'p3', 'p4'])
  })
})

describe('applySplitParagraph', () => {
  it('moves the remainder into a new paragraph at the caret', () => {
    const result = applySplitParagraph(
      twoParagraphs,
      emptyEditorState(),
      { paragraphId: 'p1', offset: 2 },
      'ins1',
    )
    expect(result?.caret).toEqual({ paragraphId: 'ins1', offset: 0 })
    expect(result?.state.drafts.r1).toBe('He')
    expect(result?.state.inserts).toEqual([
      {
        clientId: 'ins1',
        afterParagraphId: 'p1',
        text: 'llo',
        runs: [{ id: 'ins1-r0', text: 'llo', preservedXmlFragments: [] }],
      },
    ])
  })

  it('keeps text typed into a new paragraph when Enter splits it again', () => {
    const split = applySplitParagraph(
      twoParagraphs,
      emptyEditorState(),
      { paragraphId: 'p1', offset: 5 },
      'ins1',
    )
    if (!split) throw new Error('expected split')
    const typed = {
      ...split.state,
      inserts: split.state.inserts.map((item) =>
        item.clientId === 'ins1' ? { ...item, text: 'Signed' } : item,
      ),
    }
    const again = applySplitParagraph(
      twoParagraphs,
      typed,
      { paragraphId: 'ins1', offset: 6 },
      'ins2',
    )
    expect(
      again?.state.inserts.find((item) => item.clientId === 'ins1')?.text,
    ).toBe('Signed')
    expect(
      again?.state.inserts.find((item) => item.clientId === 'ins2')?.text,
    ).toBe('')
  })

  it('splits a paragraph that has no runs yet', () => {
    const empty: DocumentModelWire = {
      ...twoParagraphs,
      stories: [
        {
          partName: 'word/document.xml',
          kind: 'document',
          paragraphs: [
            {
              id: 'p1',
              runs: [],
              preservedXmlFragments: [],
            },
          ],
          preservedXmlFragments: [],
          fields: [],
          unanchoredFieldParagraphIds: [],
        },
      ],
    }
    const result = applySplitParagraph(
      empty,
      emptyEditorState(),
      { paragraphId: 'p1', offset: 0 },
      'ins1',
    )
    expect(result?.caret).toEqual({ paragraphId: 'ins1', offset: 0 })
    expect(result?.state.inserts).toHaveLength(1)
  })
})

describe('applyWordEdit', () => {
  it('dispatches replace onto the current paragraph', () => {
    const result = applyWordEdit(
      twoParagraphs,
      emptyEditorState(),
      {
        type: 'replace',
        paragraphId: 'p1',
        offset: 5,
        from: 5,
        to: 5,
        insert: ' there',
      },
      'ins1',
    )
    expect(result?.caret).toEqual({ paragraphId: 'p1', offset: 11 })
    expect(result?.state.drafts.r1).toBe('Hello there')
  })
})
