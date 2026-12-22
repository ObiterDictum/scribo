import type {
  CitationSource,
  CitationTable,
  DocumentCitation,
  DocumentCitationStyle,
  DocumentEditOperation,
  DocumentModelWire,
} from '@scribo/contracts'
import { OoxmlError, type TableStructureOperation } from '@scribo/ooxml'

import type { PastedPart } from './citation-paste'
import { footnoteCitation } from './citation-placement'
import { refreshCitationTables, tableHeading } from './citation-tables'
import { collectEditOperations } from './document-edit-operations'
import { carryEmphasis } from './document-emphasis-carry'
import { editableOrInsertParagraph } from './document-format-controls'
import { formattedParagraphDraft } from './document-format-paint'
import type { FormatDrafts } from './document-format-types'
import {
  citationInsertOffset,
  citationUpdates,
  documentCitations,
  formatCitation,
  knownSource,
  tabledCitations,
  type PlacedCitation,
} from './document-citations'
import type { ImageInsertFields } from './document-image-inserts'
import { documentStory, paragraphPlainText } from './document-model-text'
import { documentNotes, runNoteRefs } from './document-page-notes'
import { inheritParagraphFormat } from './document-paragraph-inherit'
import {
  editingStoryOfFlowId,
  savedParagraphId,
  storyFlowOrder,
} from './document-story-flow'
import { hasLastingIds, type EditBatch } from './document-working-copy'
import {
  applyWordEdit,
  blockText,
  type EditorCaret,
  type EditorState,
} from './document-word-edits'

/** A document and what has been typed into it since. */
export type InsertionDraft = {
  model: DocumentModelWire
  state: EditorState
  format: FormatDrafts
}

export type InsertionPlace = EditorCaret & {
  /** Where the selected words start, when there are any. */
  from?: number
}

type Step = (
  model: DocumentModelWire,
  place: InsertionPlace,
) => DocumentEditOperation[]

/** Something added to a document that typing alone cannot make. */
export type Insertion = {
  /** What is typed first, such as the paragraph a break goes before. */
  prepare?: (
    draft: InsertionDraft,
    place: InsertionPlace,
  ) => { draft: InsertionDraft; place: InsertionPlace }
  /** Each one works on the document the one before it left. */
  steps: readonly Step[]
  /** Where the caret goes, when it should not stay where it was. */
  caret?: (
    model: DocumentModelWire,
    place: InsertionPlace,
    before: DocumentModelWire,
  ) => EditorCaret | undefined
}

export type StageEdits = (
  model: DocumentModelWire,
  batch: EditBatch,
) => Promise<DocumentModelWire>

/**
 * Works an insertion out in full: what was typed, the insertion itself, then
 * any citation whose footnote number it changed.
 */
export async function stageInsertion(
  typed: InsertionDraft,
  at: InsertionPlace,
  insertion: Insertion,
  stage: StageEdits,
  /** Places in other paragraphs to keep track of. */
  elsewhere: readonly EditorCaret[] = [],
  /** Who is doing this, when it is to be recorded. */
  tracked?: { author: string; date: string },
): Promise<{
  model: DocumentModelWire
  caret: EditorCaret
  elsewhere: EditorCaret[]
}> {
  const { draft, place } = insertion.prepare?.(typed, at) ?? {
    draft: typed,
    place: at,
  }
  const before = await stageTyped(draft, stage, tracked)
  const start = {
    ...place,
    paragraphId: paragraphAfterStage(draft, before, place),
  }
  let model = before
  for (const step of insertion.steps) {
    const operations = step(model, start)
    if (operations.length > 0)
      model = await stage(model, tracked ? { tracked, operations } : operations)
  }
  if (!tracked) model = await stageCitations(model, stage)
  const caret = insertion.caret?.(model, start, before) ?? {
    paragraphId: keptParagraph(before, model, start.paragraphId),
    offset: start.offset,
  }
  return {
    model,
    caret,
    elsewhere: elsewhere.map((item) => ({
      paragraphId: keptParagraph(
        before,
        model,
        paragraphAfterStage(draft, before, item),
      ),
      offset: item.offset,
    })),
  }
}

/** What has been typed and formatted, as edits to the document. */
export function draftOperations({ model, state, format }: InsertionDraft) {
  return collectEditOperations(
    model,
    state.drafts,
    state.inserts,
    state.deletedParagraphIds,
    state.extraRuns,
    format,
  )
}

/**
 * Makes what has been typed part of the document, so that something else can
 * follow it. `tracked` says who typed it, when that is to be recorded.
 */
export async function stageTyped(
  draft: InsertionDraft,
  stage: StageEdits,
  tracked?: { author: string; date: string },
) {
  const { model } = draft
  const typed = draftOperations(draft)
  if (typed.length > 0)
    return stage(model, tracked ? { tracked, operations: typed } : typed)
  return hasLastingIds(model) ? model : stage(model, [])
}

/** Puts right the citations that an edit has left out of step. */
export async function stageCitations(
  model: DocumentModelWire,
  stage: StageEdits,
) {
  const updates = citationUpdates(model)
  const cited = updates.length > 0 ? await stage(model, updates) : model
  return (await refreshCitationTables(cited, stage)).model
}

/** The id a paragraph has once what was typed is part of the document. */
export function paragraphAfterStage(
  { model, state }: InsertionDraft,
  next: DocumentModelWire,
  { paragraphId }: InsertionPlace,
) {
  if (next === model) return paragraphId
  const before = storyFlowOrder(
    model,
    state.inserts,
    state.deletedParagraphIds,
    paragraphId,
  )
  const story = model.stories.find((item) =>
    item.paragraphs.some((paragraph) => before.includes(paragraph.id)),
  )
  const after = next.stories.find((item) => item.partName === story?.partName)
  return (
    savedParagraphId(
      paragraphId,
      before,
      (after?.paragraphs ?? []).map((paragraph) => paragraph.id),
    ) ?? paragraphId
  )
}

/** The paragraph, or if it has gone the one now in its place. */
export function keptParagraph(
  before: DocumentModelWire,
  after: DocumentModelWire,
  paragraphId: string,
) {
  const story = before.stories.find((item) =>
    item.paragraphs.some((paragraph) => paragraph.id === paragraphId),
  )
  const ids = (
    after.stories.find((item) => item.partName === story?.partName) ??
    documentStory(after)
  )?.paragraphs.map((paragraph) => paragraph.id)
  if (!ids || ids.includes(paragraphId)) return paragraphId
  const index = story?.paragraphs.findIndex((item) => item.id === paragraphId)
  return ids[Math.min(index ?? 0, ids.length - 1)] ?? paragraphId
}

/** Presses Enter at the caret, unless it is already where a paragraph starts. */
function startParagraph(
  draft: InsertionDraft,
  place: InsertionPlace,
  newId: () => string,
) {
  const { model, state, format } = draft
  const { paragraphId, offset } = place
  if (offset === 0) return { draft, place }
  const result = applyWordEdit(
    model,
    state,
    { type: 'split', paragraphId, offset },
    newId(),
  )
  if (!result) return { draft, place }
  const atEnd = offset >= blockText(model, state, paragraphId).length
  const carried = carryEmphasis({
    model,
    before: state,
    result,
    span: { start: place, end: place },
    format,
  })
  const source = editableOrInsertParagraph(model, state.inserts, paragraphId)
  return {
    draft: {
      model,
      state: carried.state,
      format: source
        ? inheritParagraphFormat(
            model,
            carried.format,
            formattedParagraphDraft(source, carried.format),
            [result.caret.paragraphId],
            atEnd,
          )
        : carried.format,
    },
    place: result.caret,
  }
}

export function pageBreakInsertion(newId: () => string): Insertion {
  return {
    prepare: (draft, place) => startParagraph(draft, place, newId),
    steps: [
      (_, { paragraphId }) => [
        { type: 'insert_break', paragraphId, offset: 0, kind: 'page' },
      ],
    ],
  }
}

/** The new section starts at the caret, so the break ends what is before it. */
export function sectionBreakInsertion(newId: () => string): Insertion {
  const paragraphBefore = (model: DocumentModelWire, id: string) => {
    const paragraphs = documentStory(model)?.paragraphs ?? []
    return paragraphs[paragraphs.findIndex((item) => item.id === id) - 1]
  }
  return {
    prepare: (draft, place) => startParagraph(draft, place, newId),
    steps: [
      (model, { paragraphId }) =>
        paragraphBefore(model, paragraphId)
          ? []
          : [{ type: 'insert_paragraph_before', paragraphId, text: '' }],
      (model, { paragraphId }) => {
        const before = paragraphBefore(model, paragraphId)
        return before
          ? [{ type: 'insert_section_break', paragraphId: before.id }]
          : []
      },
    ],
  }
}

/** Presses Enter where a footnote, picture or field has to move down too. */
export function paragraphSplit(): Insertion {
  return {
    steps: [
      (_, { paragraphId, offset }) => [
        { type: 'split_paragraph', paragraphId, offset },
      ],
    ],
    caret: (model, { paragraphId }) => {
      const paragraphs = documentStory(model)?.paragraphs ?? []
      const above = paragraphs.findIndex((item) => item.id === paragraphId)
      const next = paragraphs[above + 1]
      return next && { paragraphId: next.id, offset: 0 }
    },
  }
}

/**
 * Joins a paragraph onto the one before it, with the comments, footnotes and
 * tracked changes in them. A recorded join leaves the text in place, with the
 * break between them marked as deleted.
 */
export function nextParagraphJoin(): Insertion {
  return {
    steps: [
      (model, { paragraphId }) => {
        const paragraphs =
          model.stories.find((story) =>
            story.paragraphs.some(({ id }) => id === paragraphId),
          )?.paragraphs ?? []
        const next =
          paragraphs[paragraphs.findIndex(({ id }) => id === paragraphId) + 1]
        if (!next) throw new OoxmlError('model-node-not-editable')
        return [{ type: 'join_paragraph', paragraphId: next.id }]
      },
    ],
  }
}

export function paragraphJoin(): Insertion {
  const before = (model: DocumentModelWire, paragraphId: string) => {
    const paragraphs =
      model.stories.find((story) =>
        story.paragraphs.some(({ id }) => id === paragraphId),
      )?.paragraphs ?? []
    return paragraphs[paragraphs.findIndex(({ id }) => id === paragraphId) - 1]
  }
  return {
    steps: [(_, { paragraphId }) => [{ type: 'join_paragraph', paragraphId }]],
    caret: (_, { paragraphId }, model) => {
      const above = before(model, paragraphId)
      return (
        above && {
          paragraphId: above.id,
          offset: paragraphPlainText(above).length,
        }
      )
    },
  }
}

export function tableInsertion(rows: number, columns: number): Insertion {
  return {
    steps: [
      (_, { paragraphId }) => [
        { type: 'insert_table', paragraphId, rows, columns },
      ],
    ],
    caret: (model, { paragraphId }) => {
      const paragraphs = documentStory(model)?.paragraphs ?? []
      const above = paragraphs.findIndex((item) => item.id === paragraphId)
      const cell = paragraphs[above + 1]
      return cell && { paragraphId: cell.id, offset: 0 }
    },
  }
}

export function tableChange(operation: TableStructureOperation): Insertion {
  return {
    steps: [(_, { paragraphId }) => [{ ...operation, paragraphId }]],
    caret: (model, place, before) => {
      const paragraphId = keptParagraph(before, model, place.paragraphId)
      return {
        paragraphId,
        offset: paragraphId === place.paragraphId ? place.offset : 0,
      }
    },
  }
}

/** A picture gets a line of its own. */
export function pictureInsertion(
  image: ImageInsertFields,
  newId: () => string,
): Insertion {
  return {
    prepare: (draft, place) => startParagraph(draft, place, newId),
    steps: [
      (_, { paragraphId, offset }) => [
        { type: 'insert_image', paragraphId, offset, ...image },
      ],
    ],
  }
}

/** Links the selected words, or types `text` and links that. */
export function linkInsertion(target: string, text: string): Insertion {
  return {
    prepare: (draft, place) => {
      if (place.from !== undefined) return { draft, place }
      const { paragraphId, offset } = place
      const result = applyWordEdit(
        draft.model,
        draft.state,
        {
          type: 'replace',
          paragraphId,
          offset,
          from: offset,
          to: offset,
          insert: text,
        },
        '',
      )
      if (!result) return { draft, place }
      return {
        draft: { ...draft, state: result.state },
        place: { ...result.caret, from: offset },
      }
    },
    steps: [
      (_, { paragraphId, from, offset }) =>
        from === undefined || from >= offset
          ? []
          : [{ type: 'set_hyperlink', paragraphId, from, to: offset, target }],
    ],
  }
}

export type PlacedLink = { from: number; to: number; target: string }

/** The link a position is in or at the end of. */
export function linkAt(
  { model, state }: Pick<InsertionDraft, 'model' | 'state'>,
  paragraphId: string,
  offset: number,
): PlacedLink | undefined {
  const paragraph = editableOrInsertParagraph(model, state.inserts, paragraphId)
  let from = 0
  const links: PlacedLink[] = []
  for (const run of paragraph?.runs ?? []) {
    const to = from + (state.drafts[run.id] ?? run.text).length
    const last = links.at(-1)
    if (run.hyperlinkTarget !== undefined && to > from) {
      if (last?.to === from && last.target === run.hyperlinkTarget) last.to = to
      else links.push({ from, to, target: run.hyperlinkTarget })
    }
    from = to
  }
  return links.find((link) => link.from <= offset && offset <= link.to)
}

export function linkRemoval(link: PlacedLink): Insertion {
  return {
    steps: [
      (_, { paragraphId }) => [
        {
          type: 'set_hyperlink',
          paragraphId,
          from: link.from,
          to: link.to,
          target: null,
        },
      ],
    ],
  }
}

export function definedTermInsertion(): Insertion {
  return {
    steps: [
      (_, { paragraphId, from, offset }) =>
        from === undefined
          ? []
          : [{ type: 'mark_defined_term', paragraphId, from, to: offset }],
    ],
  }
}

function newNoteParagraph(model: DocumentModelWire, before: DocumentModelWire) {
  const known = new Set(
    documentNotes(before).map((note) => `${note.kind}:${note.noteId}`),
  )
  return documentNotes(model).find(
    (note) => !known.has(`${note.kind}:${note.noteId}`),
  )?.paragraphs[0]
}

export function footnoteInsertion(): Insertion {
  return {
    steps: [
      (model, { paragraphId, offset }) => [
        {
          type: 'insert_footnote',
          paragraphId,
          offset: citationInsertOffset(model, paragraphId, offset),
          // Word leaves a space between the number and the note.
          text: ' ',
        },
      ],
    ],
    caret: (model, _, before) => {
      const note = newNoteParagraph(model, before)
      return note && { paragraphId: note.id, offset: 1 }
    },
  }
}

export type NoteReference = EditorCaret & { noteId: string; runId: string }

/** Where the text refers to the footnote a paragraph belongs to. */
export function footnoteReference(
  model: DocumentModelWire,
  noteParagraphId: string,
): NoteReference | undefined {
  const noteId = documentNotes(model).find(
    (note) =>
      note.kind === 'footnote' &&
      note.paragraphs.some((paragraph) => paragraph.id === noteParagraphId),
  )?.noteId
  if (noteId === undefined) return undefined
  for (const paragraph of documentStory(model)?.paragraphs ?? []) {
    let offset = 0
    for (const run of paragraph.runs) {
      offset += run.text.length
      const refs = runNoteRefs(run.preservedXmlFragments.join(''), run.id)
      if (refs.some((ref) => ref.kind === 'footnote' && ref.noteId === noteId))
        return { paragraphId: paragraph.id, offset, noteId, runId: run.id }
    }
  }
  return undefined
}

/** Takes out the footnote the caret is in, number and all. */
export function footnoteRemoval(): Insertion {
  return {
    steps: [
      (model, { paragraphId }) => {
        const reference = footnoteReference(model, paragraphId)
        return reference
          ? [{ type: 'delete_footnote', runId: reference.runId }]
          : []
      },
    ],
    caret: (_, { paragraphId }, before) =>
      footnoteReference(before, paragraphId),
  }
}

const PAGE_FIELD = /(?:<w:instrText\b[^>]*>[^<]*|\bw:instr="[^"]*)\bPAGE\b/u

function footerParagraphs(model: DocumentModelWire) {
  return model.stories
    .filter((story) => story.kind === 'footer')
    .map((story) => story.paragraphs)
}

export function hasPageNumbers(model: DocumentModelWire) {
  return footerParagraphs(model).some((paragraphs) =>
    paragraphs.some((paragraph) =>
      [paragraph, ...paragraph.runs].some((item) =>
        PAGE_FIELD.test(item.preservedXmlFragments.join('')),
      ),
    ),
  )
}

/** Numbers every page, at the foot and in the middle. */
export function pageNumberInsertion(): Insertion {
  const lastInFooters = (model: DocumentModelWire) =>
    footerParagraphs(model).flatMap((paragraphs) => paragraphs.at(-1) ?? [])
  return {
    steps: [
      (model) => {
        const footers = lastInFooters(model)
        if (footers.length === 0) return [{ type: 'insert_footer' }]
        // The number gets a line of its own under whatever is there.
        return footers
          .filter((paragraph) => paragraph.runs.length > 0)
          .map((paragraph) => ({
            type: 'insert_paragraph_after',
            paragraphId: paragraph.id,
            text: '',
            alignment: 'center',
          }))
      },
      (model) =>
        lastInFooters(model).map((paragraph) => ({
          type: 'insert_page_number',
          paragraphId: paragraph.id,
          offset: paragraphPlainText(paragraph).length,
        })),
    ],
  }
}

export function tableOfContentsInsertion(): Insertion {
  return {
    steps: [
      (_, { paragraphId, offset }) => [
        { type: 'insert_table_of_contents', paragraphId, offset },
      ],
    ],
  }
}

export function tableOfAuthoritiesInsertion(): Insertion {
  return {
    steps: [
      (_, { paragraphId, offset }) => [
        { type: 'insert_table_of_authorities', paragraphId, offset },
      ],
    ],
  }
}

export type NewCitation = {
  id: string
  style: DocumentCitationStyle
  source: CitationSource
  pinpoint?: string
  named?: boolean
}

function citationOperation(
  citation: NewCitation,
  { paragraphId, offset }: EditorCaret,
  placement: 'footnote' | 'text',
): DocumentEditOperation {
  // Set out in full first; the update that follows shortens a repeat.
  const runs = formatCitation({ ...citation, shown: '-' })
  const shown = runs.map((run) => run.text).join('')
  return {
    type: 'insert_citation',
    paragraphId,
    offset,
    placement,
    citation: { ...citation, shown },
    runs,
  }
}

export function citationInsertion(
  citation: NewCitation,
  placement: 'footnote' | 'text',
): Insertion {
  return {
    steps: [
      (model, { paragraphId, offset }) => [
        citationOperation(
          citation,
          {
            paragraphId,
            offset: citationInsertOffset(model, paragraphId, offset),
          },
          placement,
        ),
      ],
    ],
    caret: (model) => {
      const placed =
        placement === 'text'
          ? documentCitations(model).find(
              (item) => item.citation.id === citation.id,
            )
          : undefined
      return placed && { paragraphId: placed.paragraphId, offset: placed.to }
    },
  }
}

/** The words around some citations, and where among them each one goes. */
function laidOut(
  parts: readonly PastedPart[],
  style: DocumentCitationStyle,
  newId: () => string,
) {
  let text = ''
  const citations: { at: number; citation: NewCitation }[] = []
  for (const part of parts) {
    if (typeof part === 'string') text += part
    else {
      const { source, pinpoint, named } = part
      citations.push({
        at: text.length,
        citation: {
          id: newId(),
          style,
          source: { id: newId(), ...source },
          ...(pinpoint ? { pinpoint } : {}),
          ...(named ? { named } : {}),
        },
      })
    }
  }
  return { text, citations }
}

/** Uses the document's own record of a source it cites already. */
function asKnown(
  model: DocumentModelWire,
  citation: NewCitation,
  place: EditorCaret,
) {
  const source = knownSource(model, citation.source) ?? citation.source
  return citationOperation({ ...citation, source }, place, 'text')
}

/**
 * Moves a citation written in the text, from `place.from` to `place.offset`,
 * to a footnote. A name the sentence needs stays where it is.
 */
export function footnotedCitationInsertion(
  cited: readonly PastedPart[],
  style: DocumentCitationStyle,
  newId: () => string,
): Insertion {
  let split: ReturnType<typeof footnoteCitation>
  let before: DocumentModelWire | undefined
  const intoNote =
    (index: number): Step =>
    (model) => {
      const paragraph = before && newNoteParagraph(model, before)
      const item = split && laidOut(split.note, style, newId).citations[index]
      if (!paragraph || !item) return []
      const place = { paragraphId: paragraph.id, offset: item.at + 1 }
      return [asKnown(model, item.citation, place)]
    }
  const count = cited.filter((part) => typeof part !== 'string').length
  return {
    prepare: (draft, { paragraphId, offset, from = offset }) => {
      const text = blockText(draft.model, draft.state, paragraphId)
      split = footnoteCitation(cited, text.slice(0, from), text.slice(offset))
      const start = from - (split?.trimmed ?? 0)
      const result =
        split &&
        applyWordEdit(
          draft.model,
          draft.state,
          {
            type: 'replace',
            paragraphId,
            offset: start,
            from: start,
            to: offset,
            insert: split.words,
          },
          '',
        )
      if (!split || !result) throw new OoxmlError('model-node-not-editable')
      return {
        draft: { ...draft, state: result.state },
        place: {
          paragraphId,
          from: start,
          offset: start + split.words.length,
        },
      }
    },
    steps: [
      (_, { paragraphId, from = 0 }) =>
        split?.italic
          ? [
              {
                type: 'set_run_emphasis',
                paragraphId,
                from,
                to: from + split.italic,
                italic: true,
              },
            ]
          : [],
      (model, { paragraphId, from = 0 }) => {
        if (!split) return []
        before = model
        return [
          {
            type: 'insert_footnote',
            paragraphId,
            offset: from + split.numberAt,
            text: ` ${laidOut(split.note, style, newId).text}`,
          },
        ]
      },
      ...Array.from({ length: count }, (_, index) =>
        intoNote(count - 1 - index),
      ),
    ],
  }
}

/**
 * Puts citations where they were just pasted as plain words, which run from
 * `place.from` to `place.offset`.
 */
export function pastedCitationInsertion(
  pasted: readonly PastedPart[],
  style: DocumentCitationStyle,
  newId: () => string,
): Insertion {
  const { text, citations } = laidOut(pasted, style, newId)
  const last = citations.at(-1)
  const after = text.length - (last?.at ?? 0)
  return {
    prepare: (draft, place) => {
      const { paragraphId, offset, from = offset } = place
      const before = blockText(draft.model, draft.state, paragraphId)
      // A footnote ends with a full stop.
      const inNote =
        editingStoryOfFlowId(draft.model, draft.state.inserts, paragraphId)
          ?.kind === 'footnotes'
      const closes =
        inNote && !before.slice(offset).trim() && !/[.;?!]$/u.test(text)
      // Pasting `… 562.` before a full stop needs only the one.
      const words =
        inNote && text.endsWith('.') && before.startsWith('.', offset)
          ? text.slice(0, -1)
          : text
      const result = applyWordEdit(
        draft.model,
        draft.state,
        {
          type: 'replace',
          paragraphId,
          offset: from,
          from,
          to: offset,
          insert: closes ? `${text}.` : words,
        },
        '',
      )
      if (!result) throw new OoxmlError('model-node-not-editable')
      return {
        draft: { ...draft, state: result.state },
        place: { paragraphId, from, offset: from + text.length },
      }
    },
    // The last goes in first, so the places of the others stay right.
    steps: [...citations]
      .reverse()
      .map(({ at, citation }): Step => (model, { paragraphId, from = 0 }) => [
        asKnown(model, citation, { paragraphId, offset: from + at }),
      ]),
    caret: (model) => {
      const placed = documentCitations(model).find(
        (item) => item.citation.id === last?.citation.id,
      )
      return (
        placed && {
          paragraphId: placed.paragraphId,
          offset: placed.to + after,
        }
      )
    },
  }
}

/** Starts a table under the caret's paragraph; what is cited then fills it. */
export function citationTableInsertion(
  table: CitationTable,
  style: DocumentCitationStyle,
  newId: () => string,
): Insertion {
  let known = new Set<string>()
  const paragraphs = (model: DocumentModelWire) =>
    documentStory(model)?.paragraphs ?? []
  const lastLine = (model: DocumentModelWire, paragraphId: string) => {
    const lines = tabledCitations(model)
    const here = lines.find((item) => item.paragraphId === paragraphId)
    return lines
      .filter((item) => here && item.citation.table === here.citation.table)
      .at(-1)?.paragraphId
  }
  return {
    steps: [
      (model, { paragraphId }) => {
        known = new Set(paragraphs(model).map((item) => item.id))
        const titled = model.styles.some((item) => item.styleId === 'Heading1')
        return [
          {
            type: 'insert_paragraph_after',
            // Below any table the caret is in, not in the middle of it.
            paragraphId: lastLine(model, paragraphId) ?? paragraphId,
            text: '',
            ...(titled ? { styleId: 'Heading1' } : {}),
          },
        ]
      },
      (model) => {
        const added = paragraphs(model).find((item) => !known.has(item.id))
        return added
          ? [
              {
                type: 'insert_citation',
                paragraphId: added.id,
                offset: 0,
                placement: 'text',
                ...tableHeading(table, style, newId()),
              },
            ]
          : []
      },
    ],
    caret: (model) => {
      const line = tabledCitations(model)
        .filter((item) => item.citation.table === table)
        .at(-1)
      return line && { paragraphId: line.paragraphId, offset: line.to }
    },
  }
}

export function citationChange(
  change: (placed: PlacedCitation) => DocumentCitation,
): Insertion {
  return { steps: [(model) => citationUpdates(model, change)] }
}
