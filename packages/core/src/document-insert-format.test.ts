import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'

import { collectEditOperations } from './document-edit-operations'
import { formattedInserts } from './document-format-paint'
import { documentFormatToolbar } from './document-format-toolbar'
import { emptyFormatDrafts } from './document-format-types'
import { insertParagraphWire } from './document-story-flow'
import {
  applyInsertEmphasis,
  applyWordEdit,
  emptyEditorState,
} from './document-word-edits'

const model: DocumentModelWire = {
  stories: [
    {
      partName: 'word/document.xml',
      kind: 'document',
      paragraphs: [
        {
          id: 'p1',
          runs: [{ id: 'r1', text: 'First', preservedXmlFragments: [] }],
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
  changes: [],
  comments: [],
} as unknown as DocumentModelWire

function withNewParagraph(text: string) {
  const split = applyWordEdit(
    model,
    emptyEditorState(),
    { type: 'split', paragraphId: 'p1', offset: 5 },
    'new',
  )
  const typed =
    split &&
    applyWordEdit(
      model,
      split.state,
      {
        type: 'replace',
        paragraphId: split.caret.paragraphId,
        offset: 0,
        from: 0,
        to: 0,
        insert: text,
      },
      'unused',
    )
  if (!typed) throw new Error('The paragraph was not created.')
  return { state: typed.state, id: typed.caret.paragraphId }
}

describe('formatting new paragraphs', () => {
  it('saves bold applied to part of a new paragraph', () => {
    const { state, id } = withNewParagraph('Fixed fee')
    const next = applyInsertEmphasis(
      model,
      state,
      { paragraphId: id, from: 0, to: 5 },
      { bold: true },
    )
    const operations = collectEditOperations(
      model,
      next.drafts,
      next.inserts,
      next.deletedParagraphIds,
      next.extraRuns,
    )
    expect(operations).toMatchObject([
      {
        type: 'insert_paragraph_after',
        runs: [{ text: 'Fixed', bold: true }, { text: ' fee' }],
      },
    ])
  })

  it('applies to the run at the caret when nothing is selected', () => {
    const { state, id } = withNewParagraph('Fixed fee')
    const next = applyInsertEmphasis(
      model,
      state,
      { paragraphId: id, from: 9, to: 9 },
      { italic: true },
    )
    expect(next.inserts[0]?.runs).toHaveLength(1)
    expect(next.inserts[0]?.runs?.[0]?.preservedXmlFragments.join('')).toMatch(
      /<w:i\b/u,
    )
  })

  it('routes the toolbar to new paragraphs', () => {
    const { state, id } = withNewParagraph('Fixed fee')
    const calls: unknown[] = []
    const range = { paragraphId: id, from: 0, to: 5 }
    documentFormatToolbar(
      model,
      emptyFormatDrafts,
      id,
      () => {
        throw new Error('A new paragraph has no saved runs to format.')
      },
      { kind: 'selection', ranges: [range] },
      false,
      state.drafts,
      state.extraRuns,
      state.inserts,
      (target, patch) => calls.push([target, patch]),
    ).onToggleBold()
    expect(calls).toEqual([[range, { bold: true }]])
  })

  it('shows the pending paragraph style', () => {
    const { state, id } = withNewParagraph('Our fees')
    const [insert] = formattedInserts(state.inserts, {
      ...emptyFormatDrafts,
      paragraphStyles: { [id]: 'Heading2' },
    })
    expect(insert && insertParagraphWire(insert).styleId).toBe('Heading2')
  })
})
