import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import {
  clearableSlots,
  emptyDraftState,
  hasDraftState,
  planDocumentSave,
  removeDraftSlots,
  slotLabel,
  splitDraftSlots,
  type DraftState,
} from './document-save-plan'
import { emptyFormatDrafts } from './document-format-edits'

function model(
  paragraphIds: string[],
  runIds: string[] = [],
): DocumentModelWire {
  return {
    version: 1,
    stories: [
      {
        partName: 'word/document.xml',
        kind: 'document',
        paragraphs: paragraphIds.map((id, index) => ({
          id,
          runs: runIds[index]
            ? [{ id: runIds[index], text: 'text', preservedXmlFragments: [] }]
            : [],
          preservedXmlFragments: [],
        })),
        preservedXmlFragments: [],
        fields: [],
        unanchoredFieldParagraphIds: [],
      },
    ],
    styles: [
      {
        styleId: 'Heading1',
        sourceFragment:
          '<w:style w:type="paragraph"><w:name w:val="Heading 1"/></w:style>',
      },
    ],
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

describe('planDocumentSave addressability', () => {
  it.each([
    ['', []],
    ['te', [{ from: 0, to: 2 }]],
    ['texts', [{ from: 0, to: 4 }]],
  ])('sends bold only for text that is left, "%s"', (text, ranges) => {
    const state = emptyDraftState()
    state.drafts['run-1'] = text
    state.format.emphasis.push({
      paragraphId: 'p1',
      from: 0,
      to: 4,
      bold: true,
    })
    const { operations } = planDocumentSave(model(['p1'], ['run-1']), state)
    expect(
      operations.filter(({ type }) => type === 'set_run_emphasis'),
    ).toMatchObject(ranges)
  })

  it('holds back a format draft aimed at a paragraph the model no longer has', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      format: {
        ...emptyFormatDrafts,
        paragraphStyles: { gone: 'Heading1' },
      },
    }
    const plan = planDocumentSave(model(['p1']), state)
    expect(plan.operations).toEqual([])
    expect(plan.blocked).toEqual([
      {
        slot: {
          kind: 'paragraph-style',
          key: 'style:gone',
          paragraphId: 'gone',
        },
        reason: 'This paragraph is no longer in the document.',
        label: 'a paragraph style',
      },
    ])
    expect(plan.covered).toEqual([])
  })

  it('folds a pending paragraph style into its insert instead of addressing the client id', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      inserts: [{ clientId: 'ins_1', afterParagraphId: 'p1', text: 'New' }],
      format: {
        ...emptyFormatDrafts,
        paragraphStyles: { ins_1: 'Heading1' },
      },
    }
    const plan = planDocumentSave(model(['p1']), state)
    expect(plan.operations).toEqual([
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        intentId: 'ins_1',
        text: 'New',
        styleId: 'Heading1',
      },
    ])
    expect(plan.blocked).toEqual([])
    expect(plan.covered).toEqual([
      { kind: 'insert', key: 'insert:ins_1', clientId: 'ins_1' },
      {
        kind: 'paragraph-style',
        key: 'style:ins_1',
        paragraphId: 'ins_1',
      },
    ])
  })

  it('holds back typed text whose run is no longer in the model', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      drafts: { gone: 'typed' },
    }
    const plan = planDocumentSave(model(['p1'], ['r1']), state)
    expect(plan.operations).toEqual([])
    expect(plan.blocked[0]?.label).toBe('typed text')
    expect(plan.covered).toEqual([])
  })

  it('does not treat an empty added-text list as a slot', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      extraRuns: { p1: [] },
    }

    const plan = planDocumentSave(model(['p1']), state)

    expect(plan.operations).toEqual([])
    expect(plan.covered).toEqual([])
    expect(plan.blocked).toEqual([])
  })

  it('reports covered slots for everything it can send', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      drafts: { r1: 'typed' },
      deletedParagraphIds: ['p2'],
    }
    const plan = planDocumentSave(model(['p1', 'p2'], ['r1']), state)
    expect(plan.operations).toEqual([
      { type: 'replace_run_text', runId: 'r1', text: 'typed' },
      { type: 'delete_paragraph', paragraphId: 'p2' },
    ])
    expect(plan.covered.map((slot) => slot.key)).toEqual([
      'run:r1',
      'delete:p2',
    ])
    expect(plan.blocked).toEqual([])
  })

  it('does not share format state between draft states', () => {
    const first = emptyDraftState()
    const second = emptyDraftState()
    expect(first.format).not.toBe(second.format)
    expect(first.format.paragraphStyles).not.toBe(second.format.paragraphStyles)

    const state: DraftState = {
      ...first,
      format: { ...emptyFormatDrafts, numbering: { p1: { numId: '1' } } },
    }
    planDocumentSave(model(['p1']), state)
    expect(second.format.numbering).toEqual({})
    expect(emptyFormatDrafts.numbering).toEqual({})
    expect(emptyFormatDrafts.paragraphStyles).toEqual({})
  })

  it('blocks deletions that would leave no effective paragraph', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      deletedParagraphIds: ['p1'],
    }
    const plan = planDocumentSave(model(['p1'], ['r1']), state)
    expect(plan.operations).toEqual([])
    expect(plan.covered).toEqual([])
    expect(plan.blocked).toEqual([
      {
        slot: { kind: 'delete', key: 'delete:p1', paragraphId: 'p1' },
        reason: 'A document must contain at least one paragraph.',
        label: 'a deletion',
      },
    ])
  })

  it('still sends a deletion that leaves a surviving paragraph', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      deletedParagraphIds: ['p1'],
    }
    const plan = planDocumentSave(model(['p1', 'p2'], ['r1', 'r2']), state)
    expect(plan.operations).toEqual([
      { type: 'delete_paragraph', paragraphId: 'p1' },
    ])
    expect(plan.blocked).toEqual([])
  })

  it('blocks the invalid deletions and still sends the surviving operations', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      drafts: { r1: 'changed' },
      deletedParagraphIds: ['p1', 'p2'],
    }
    const plan = planDocumentSave(model(['p1', 'p2'], ['r1', 'r2']), state)
    expect(plan.operations).toEqual([
      { type: 'replace_run_text', runId: 'r1', text: 'changed' },
    ])
    expect(plan.covered).toEqual([
      { kind: 'run-text', key: 'run:r1', runId: 'r1' },
    ])
    expect(plan.blocked.map((item) => item.slot)).toEqual([
      { kind: 'delete', key: 'delete:p1', paragraphId: 'p1' },
      { kind: 'delete', key: 'delete:p2', paragraphId: 'p2' },
    ])
  })
})

describe('draft slot removal', () => {
  it('removes exactly the named slots and leaves the rest', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      drafts: { r1: 'one', r2: 'two' },
      inserts: [{ clientId: 'ins_1', afterParagraphId: 'p1', text: 'New' }],
      format: {
        ...emptyFormatDrafts,
        paragraphStyles: { p1: 'Heading1' },
      },
    }
    const plan = planDocumentSave(model(['p1'], ['r1', 'r2']), state)
    const withoutInsert = removeDraftSlots(
      state,
      plan.covered.filter((slot) => slot.kind === 'insert'),
    )
    expect(withoutInsert.inserts).toEqual([])
    expect(withoutInsert.drafts).toEqual({ r1: 'one', r2: 'two' })

    const withoutText = removeDraftSlots(
      state,
      plan.covered.filter((slot) => slot.key === 'run:r1'),
    )
    expect(withoutText.drafts).toEqual({ r2: 'two' })
  })

  it('returns the removed fragment so held work keeps its content', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      drafts: { r1: 'held text' },
    }
    const { remaining, removed } = splitDraftSlots(state, [
      { kind: 'run-text', key: 'run:r1', runId: 'r1' },
    ])
    expect(remaining.drafts).toEqual({})
    expect(removed.drafts).toEqual({ r1: 'held text' })
    expect(hasDraftState(removed)).toBe(true)
    expect(hasDraftState(remaining)).toBe(false)
  })

  it('names each slot so the disclosure is specific', () => {
    expect(slotLabel({ kind: 'run-text', key: 'k', runId: 'r' })).toBe(
      'typed text',
    )
    expect(slotLabel({ kind: 'delete', key: 'k', paragraphId: 'p' })).toBe(
      'a paragraph deletion',
    )
  })

  it('clears only slots that still hold what the request sent', () => {
    const sent: DraftState = {
      ...emptyDraftState(),
      drafts: { r1: 'sent', r2: 'also sent' },
    }
    const current: DraftState = {
      ...emptyDraftState(),
      drafts: { r1: 'sent', r2: 'edited during the save' },
    }
    const covered = planDocumentSave(model(['p1'], ['r1', 'r2']), sent).covered
    expect(
      clearableSlots(covered, sent, current).map((slot) => slot.key),
    ).toEqual(['run:r1'])
  })

  it('fingerprints the font properties a covered emphasis slot holds', () => {
    const source = model(['p1'], ['r1'])
    const item = {
      runId: 'r1',
      fontFamily: 'Georgia',
      fontSize: 22,
      colour: 'FF0000',
    }
    const base: DraftState = {
      ...emptyDraftState(),
      format: { ...emptyFormatDrafts, emphasis: [item] },
    }
    const covered = planDocumentSave(source, base).covered
    expect(clearableSlots(covered, base, base)).toHaveLength(1)

    const edits = [
      { ...item, fontFamily: 'Arial' },
      { ...item, fontSize: 28 },
      { ...item, colour: '0000FF' },
    ]
    for (const emphasis of edits) {
      const edited: DraftState = {
        ...base,
        format: { ...base.format, emphasis: [emphasis] },
      }
      expect(clearableSlots(covered, base, edited)).toEqual([])
    }
  })

  it('addresses emphasis by target identity, not array position', () => {
    const first = { runId: 'r1', bold: true }
    const second = { paragraphId: 'p1', from: 0, to: 2, italic: true }
    const state: DraftState = {
      ...emptyDraftState(),
      format: { ...emptyFormatDrafts, emphasis: [first, second] },
    }
    const source = model(['p1'], ['r1'])
    const planned = planDocumentSave(source, state)
    const reordered: DraftState = {
      ...state,
      format: { ...state.format, emphasis: [second, first] },
    }
    const plannedAgain = planDocumentSave(source, reordered)
    const firstKeys = planned.covered
      .filter((slot) => slot.kind === 'emphasis')
      .map((slot) => slot.key)
      .sort()
    const reorderedKeys = plannedAgain.covered
      .filter((slot) => slot.kind === 'emphasis')
      .map((slot) => slot.key)
      .sort()
    expect(firstKeys).toEqual(reorderedKeys)
    expect(new Set(firstKeys).size).toBe(firstKeys.length)

    const holdSecond = planned.covered.find(
      (slot) => slot.kind === 'emphasis' && slot.key.includes('p1'),
    )
    if (!holdSecond) throw new Error('expected a range emphasis slot')
    const { remaining, removed } = splitDraftSlots(reordered, [holdSecond])
    expect(remaining.format.emphasis).toEqual([first])
    expect(removed.format.emphasis).toEqual([second])
  })

  it('resolves a tracked rejection group to the current change ids', () => {
    const source = {
      ...model(['p1'], ['r1']),
      changes: [
        {
          id: 'change-000001',
          ooxmlId: '0',
          kind: 'delete' as const,
          inlinePosition: null,
          elementName: 'del' as const,
          storyPartName: 'word/document.xml',
          text: 'Hello',
        },
        {
          id: 'change-000002',
          ooxmlId: '1',
          kind: 'insert' as const,
          inlinePosition: null,
          elementName: 'ins' as const,
          storyPartName: 'word/document.xml',
          text: 'Jello',
        },
      ],
    }
    const state: DraftState = {
      ...emptyDraftState(),
      trackedRejections: [{ key: 'reject:0,1', ooxmlIds: ['0', '1'] }],
    }
    const plan = planDocumentSave(source, state)
    expect(plan.rejections).toEqual([
      {
        key: 'reject:0,1',
        ooxmlIds: ['0', '1'],
        changeIds: ['change-000001', 'change-000002'],
      },
    ])
    expect(plan.operations).toEqual([])
    expect(plan.blocked).toEqual([])
  })

  it('rejects every part of an insertion that was divided by later typing', () => {
    const part = (id: string, text: string) => ({
      id,
      ooxmlId: '5',
      kind: 'insert' as const,
      inlinePosition: null,
      elementName: 'ins' as const,
      storyPartName: 'word/document.xml',
      text,
    })
    const plan = planDocumentSave(
      {
        ...model(['p1'], ['r1']),
        changes: [part('change-000001', 'a'), part('change-000003', 'bc')],
      },
      {
        ...emptyDraftState(),
        trackedRejections: [{ key: 'reject:5', ooxmlIds: ['5'] }],
      },
    )
    expect(plan.rejections[0]?.changeIds).toEqual([
      'change-000001',
      'change-000003',
    ])
  })

  it('blocks a tracked rejection the model no longer names', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      trackedRejections: [{ key: 'reject:9', ooxmlIds: ['9'] }],
    }
    const plan = planDocumentSave(model(['p1'], ['r1']), state)
    expect(plan.rejections).toEqual([])
    expect(plan.blocked).toEqual([
      {
        slot: { kind: 'tracked-reject', key: 'reject:9', ooxmlIds: ['9'] },
        reason:
          'The tracked change this undo reverses is no longer in the document.',
        label: 'a tracked change',
      },
    ])
  })

  it('removes a tracked rejection group by key and never splits it', () => {
    const state: DraftState = {
      ...emptyDraftState(),
      trackedRejections: [
        { key: 'reject:0,1', ooxmlIds: ['0', '1'] },
        { key: 'reject:2', ooxmlIds: ['2'] },
      ],
    }
    const { remaining, removed } = splitDraftSlots(state, [
      { kind: 'tracked-reject', key: 'reject:0,1', ooxmlIds: ['0', '1'] },
    ])
    expect(remaining.trackedRejections).toEqual([
      { key: 'reject:2', ooxmlIds: ['2'] },
    ])
    expect(removed.trackedRejections).toEqual([
      { key: 'reject:0,1', ooxmlIds: ['0', '1'] },
    ])
    expect(hasDraftState(remaining)).toBe(true)
  })
})
