import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import { collectEditOperations } from './document-edit-operations'
import { carryEmphasis, wordEditSpan } from './document-emphasis-carry'
import { formattedInserts } from './document-format-paint'
import {
  emptyFormatDrafts,
  type EmphasisPatch,
  type FormatDrafts,
} from './document-format-types'
import { paragraphFace } from './document-page-style'
import { storyBlocks } from './document-page-tables'
import { storyBlocksWithInserts } from './document-page-story-blocks'
import {
  applyReplaceDocumentRange,
  documentRangeRefusal,
} from './document-range-edits'
import {
  insertAnchorResolver,
  insertParagraphWire,
  type LocalInsert,
} from './document-story-flow'
import { paragraphFont } from './document-text-font'
import { applyReplaceSegments } from './document-text-replace'
import {
  applyWordEdit,
  blockText,
  emptyEditorState,
  type EditorState,
  type WordEdit,
} from './document-word-edits'

function documentOf(...texts: string[]): DocumentModelWire {
  return {
    version: 1,
    stories: [
      {
        partName: 'word/document.xml',
        kind: 'document',
        paragraphs: texts.map((text, index) => ({
          id: `p${String(index + 1)}`,
          runs: [
            { id: `r${String(index + 1)}`, text, preservedXmlFragments: [] },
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
}

const at = (paragraphId: string, offset: number) => ({ paragraphId, offset })

/** New paragraphs that each follow the one before, the first after `p1`. */
function chain(length: number): LocalInsert[] {
  return Array.from({ length }, (_, index) => ({
    clientId: `n${String(index)}`,
    afterParagraphId: index === 0 ? 'p1' : `n${String(index - 1)}`,
    text: `New ${String(index)}`,
  }))
}

describe('replacing a selection that crosses paragraphs', () => {
  const model = documentOf('Heading', 'First clause', 'Second clause')

  it('keeps the last paragraph when the first is selected from its start', () => {
    const result = applyReplaceDocumentRange(
      model,
      emptyEditorState(),
      at('p1', 0),
      at('p2', 6),
      'New ',
    )
    expect(result?.state.deletedParagraphIds).toEqual(['p1'])
    expect(result && blockText(model, result.state, 'p2')).toBe('New clause')
    expect(result?.caret).toEqual(at('p2', 4))
  })

  it('leaves one empty paragraph when everything is replaced by nothing', () => {
    const result = applyReplaceDocumentRange(
      model,
      emptyEditorState(),
      at('p1', 0),
      at('p3', 13),
      '',
    )
    expect(result?.state.deletedParagraphIds).toEqual(['p1', 'p2'])
    expect(result && blockText(model, result.state, 'p3')).toBe('')
  })

  it('joins what is left of the last paragraph onto the first', () => {
    const result = applyReplaceDocumentRange(
      model,
      emptyEditorState(),
      at('p1', 4),
      at('p3', 6),
      '',
    )
    expect(result && blockText(model, result.state, 'p1')).toBe('Head clause')
    expect([...(result?.state.deletedParagraphIds ?? [])].sort()).toEqual([
      'p2',
      'p3',
    ])
  })

  it('refuses a selection given backwards', () => {
    expect(
      documentRangeRefusal(model, emptyEditorState(), at('p2', 0), at('p1', 0)),
    ).toBe('structure')
  })
})

describe('applyReplaceSegments', () => {
  it('replaces every match, including two in one paragraph', () => {
    const model = documentOf('fee and fee', 'no fee')
    const result = applyReplaceSegments(
      model,
      emptyEditorState(),
      [
        { paragraphId: 'p1', from: 0, to: 3 },
        { paragraphId: 'p1', from: 8, to: 11 },
        { paragraphId: 'p2', from: 3, to: 6 },
      ],
      'charge',
    )
    expect(result && blockText(model, result.state, 'p1')).toBe(
      'charge and charge',
    )
    expect(result && blockText(model, result.state, 'p2')).toBe('no charge')
  })
})

describe('carryEmphasis', () => {
  const model = documentOf('One two three')
  const bold = (from: number, to: number): FormatDrafts => ({
    ...emptyFormatDrafts,
    emphasis: [{ paragraphId: 'p1', from, to, bold: true }],
  })
  const carry = (
    format: FormatDrafts,
    edit: WordEdit,
    typing?: EmphasisPatch,
    before: EditorState = emptyEditorState(),
  ) => {
    const result = applyWordEdit(model, before, edit, 'new')
    if (!result) throw new Error('The edit was refused.')
    return carryEmphasis({
      model,
      before,
      result,
      span: wordEditSpan(model, before, edit, result.caret),
      format,
      typing,
    })
  }
  const insert = (offset: number, text: string): WordEdit => ({
    type: 'replace',
    paragraphId: 'p1',
    offset,
    from: offset,
    to: offset,
    insert: text,
  })

  it('moves with its text when something is typed before it', () => {
    expect(carry(bold(4, 7), insert(0, 'Zero ')).format.emphasis).toEqual([
      { paragraphId: 'p1', from: 9, to: 12, bold: true },
    ])
  })

  it('leaves the formatting alone when typing comes after it', () => {
    const format = bold(0, 3)
    expect(carry(format, insert(13, '!')).format).toBe(format)
  })

  it('formats text typed with nothing selected', () => {
    expect(
      carry(emptyFormatDrafts, insert(3, 'x'), { italic: true }).format
        .emphasis,
    ).toEqual([{ paragraphId: 'p1', from: 3, to: 4, italic: true }])
  })
})

describe('paragraphFont', () => {
  const face = paragraphFace(
    { id: 'p', runs: [], preservedXmlFragments: [] },
    [],
  )
  const run = (text: string, xml?: string) => ({
    id: text,
    text,
    preservedXmlFragments: xml ? [xml] : [],
  })

  it('is one family for plain text', () => {
    expect(
      paragraphFont(
        { id: 'p', runs: [run('plain')], preservedXmlFragments: [] },
        face,
        [],
      ),
    ).toBe(face.run.fontFamily)
  })

  it('says where bold text starts and ends', () => {
    const font = paragraphFont(
      {
        id: 'p',
        runs: [run('Fees.', '<w:rPr><w:b/></w:rPr>'), run(' The rest')],
        preservedXmlFragments: [],
      },
      face,
      [],
    )
    expect(
      typeof font === 'object' &&
        font.spans.map(({ from, to, style }) => [from, to, style]),
    ).toEqual([
      [0, 5, '700 '],
      [5, 14, ''],
    ])
  })
})

describe('long runs of new paragraphs', () => {
  it('shows new paragraphs that follow a removed one', () => {
    const story = documentOf('Removed', 'Kept').stories[0]
    if (!story) throw new Error('The document has no text.')
    const blocks = storyBlocksWithInserts(
      storyBlocks(story),
      chain(2),
      new Set(['p1']),
    )
    expect(
      blocks.map((block) => block.type === 'paragraph' && block.paragraph.id),
    ).toEqual(['n0', 'n1', 'p2'])
  })

  it('saves thousands of them in order', () => {
    const operations = collectEditOperations(
      documentOf('Start'),
      {},
      chain(20_000),
      [],
      {},
      emptyFormatDrafts,
    )
    expect(operations).toHaveLength(20_000)
    expect(operations.at(-1)).toMatchObject({
      type: 'insert_paragraph_after',
      paragraphId: 'p1',
      intentId: 'n19999',
    })
  })

  it('finds no anchor for a new paragraph whose host is gone', () => {
    const [first, second] = chain(2)
    if (!first || !second) throw new Error('Expected two paragraphs.')
    const anchorOf = insertAnchorResolver(
      new Map([[second.clientId, second]]),
      new Set(['p1']),
    )
    expect(anchorOf(second)).toBe('n0')
    expect(anchorOf(first)).toBe('p1')
  })

  it('gives an unchanged paragraph back as the same object', () => {
    const inserts = chain(2)
    const format: FormatDrafts = {
      ...emptyFormatDrafts,
      paragraphStyles: { n0: 'Heading1' },
    }
    const before = formattedInserts(inserts, format)
    const after = formattedInserts(inserts, { ...format, emphasis: [] })
    expect(after[0]).toBe(before[0])
    expect(insertParagraphWire(after[0]!)).toBe(insertParagraphWire(before[0]!))
    const restyled = formattedInserts(inserts, emptyFormatDrafts)
    expect(restyled[0]).not.toBe(before[0])
    expect(restyled[0]?.painted?.styleId).toBeUndefined()
  })
})
