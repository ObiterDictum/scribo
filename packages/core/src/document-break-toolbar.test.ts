import { describe, expect, it } from 'bun:test'
import type {
  DocumentModelWire,
  DocumentParagraphWire,
} from '@scribo/contracts'
import type { BreakDraft } from './document-edits'
import { documentBreakToolbar } from './document-break-toolbar'
import { layoutDocument } from './document-page-engine'
import { emptyDraftState, planDocumentSave } from './document-save-plan'

describe('break recording', () => {
  it('records one break when a page break is inserted twice at one offset', () => {
    const model = singleParagraphModel()
    const breaks = recordBreaks((at) => {
      at(2).onPageBreak()
      at(2).onPageBreak()
    })
    expect(breaks).toHaveLength(1)

    const plan = planDocumentSave(model, { ...emptyDraftState(), breaks })
    expect(plan.operations).toEqual([
      { type: 'insert_break', paragraphId: 'p1', offset: 2, kind: 'page' },
    ])

    const pages = layoutDocument(model, undefined, [], {}, undefined, breaks)
    const single = layoutDocument(model, undefined, [], {}, undefined, [
      { id: 'only', paragraphId: 'p1', offset: 2, kind: 'page' },
    ])
    expect(pages).toHaveLength(2)
    expect(pages).toHaveLength(single.length)
  })

  it('records one section break when one is inserted at two offsets', () => {
    const model = singleParagraphModel()
    const breaks = recordBreaks((at) => {
      at(1).onSectionBreak()
      at(3).onSectionBreak()
    })
    expect(breaks).toHaveLength(1)

    const plan = planDocumentSave(model, { ...emptyDraftState(), breaks })
    const sectionBreaks = plan.operations.filter(
      (operation) => operation.type === 'insert_section_break',
    )
    expect(sectionBreaks).toEqual([
      { type: 'insert_section_break', paragraphId: 'p1' },
    ])
  })

  it('keeps two page breaks at different offsets distinct', () => {
    const breaks = recordBreaks((at) => {
      at(1).onPageBreak()
      at(3).onPageBreak()
    })
    expect(breaks.map((item) => item.offset)).toEqual([1, 3])
  })

  it('keeps a page break and a section break at one offset distinct', () => {
    const breaks = recordBreaks((at) => {
      at(2).onPageBreak()
      at(2).onSectionBreak()
    })
    expect(breaks.map((item) => item.kind)).toEqual(['page', 'section'])
  })

  it('keeps a page break and a section break at different offsets distinct', () => {
    const breaks = recordBreaks((at) => {
      at(1).onPageBreak()
      at(3).onSectionBreak()
    })
    expect(breaks.map((item) => item.kind)).toEqual(['page', 'section'])
  })

  it('names a margin story, not a pending insert, when the caret is in a header', () => {
    const recorded: BreakDraft[] = []
    const at = (paragraphId: string) =>
      documentBreakToolbar({
        paragraphId,
        model: marginModel(),
        offset: 0,
        selectionActive: false,
        trackChanges: false,
        setBreaks: (update) => {
          recorded.splice(0, recorded.length, ...update(recorded))
        },
      })
    expect(at('h1').breakUnavailable).toBe(
      'Only the document body can hold this insertion',
    )
    expect(at('pending-1').breakUnavailable).toBe(
      'Save the new paragraph before adding a break',
    )
    at('h1').onPageBreak()
    expect(recorded).toEqual([])
  })

  it('refuses an unresolved caret rather than defaulting to offset zero', () => {
    const recorded: BreakDraft[] = []
    const toolbar = documentBreakToolbar({
      paragraphId: 'p1',
      model: singleParagraphModel(),
      offset: null,
      selectionActive: false,
      trackChanges: false,
      setBreaks: (update) => {
        recorded.splice(0, recorded.length, ...update(recorded))
      },
    })
    expect(toolbar.breakUnavailable).toBe(
      'Place the cursor in the paragraph text to insert a break',
    )
    toolbar.onPageBreak()
    expect(recorded).toEqual([])
  })
})

type BreakToolbarAt = (
  offset: number,
) => ReturnType<typeof documentBreakToolbar>

function recordBreaks(insert: (at: BreakToolbarAt) => void) {
  let breaks: BreakDraft[] = []
  const setBreaks = (update: (current: BreakDraft[]) => BreakDraft[]) => {
    breaks = update(breaks)
  }
  const at: BreakToolbarAt = (offset) =>
    documentBreakToolbar({
      paragraphId: 'p1',
      model: singleParagraphModel(),
      offset,
      selectionActive: false,
      trackChanges: false,
      setBreaks,
    })
  insert(at)
  return breaks
}

function singleParagraphModel(): DocumentModelWire {
  return {
    version: 1,
    stories: [
      {
        partName: 'word/document.xml',
        kind: 'document',
        paragraphs: [paragraph('p1')],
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
}

function paragraph(id: string): DocumentParagraphWire {
  return {
    id,
    runs: [{ id: `${id}-r`, text: 'text', preservedXmlFragments: [] }],
    preservedXmlFragments: [],
  }
}

function marginModel(): DocumentModelWire {
  const model = singleParagraphModel()
  return {
    ...model,
    stories: [
      ...model.stories,
      {
        partName: 'word/header1.xml',
        kind: 'header',
        paragraphs: [paragraph('h1')],
        preservedXmlFragments: [],
        fields: [],
        unanchoredFieldParagraphIds: [],
      },
    ],
  }
}
