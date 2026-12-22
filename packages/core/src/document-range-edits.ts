import type { DocumentModelWire } from '@scribo/contracts'
import { fieldBoundarySplitIds, removeInsert } from './document-edits'
import {
  editingStoryOfFlowId,
  storyBodyParagraphIds,
  storyFlowOrder,
} from './document-story-flow'
import { revisionOnlyParagraph } from './document-inline-index'
import { editableParagraph } from './document-model-text'
import {
  applyReplaceRange,
  applyPasteText,
  applySplitParagraph,
  blockRuns,
  blockText,
  canJoinWords,
  holdsCommentEnds,
  holdsTrackedChanges,
  joinIntoPrevious,
  type JoinRefusal,
  type EditorCaret,
  type EditorResult,
  type EditorState,
} from './document-word-edits'
import { writeRange } from './document-write-runs'

export type DocumentRangeRefusal = JoinRefusal

export function documentRangeRefusal(
  model: DocumentModelWire,
  state: EditorState,
  from: EditorCaret,
  to: EditorCaret,
): DocumentRangeRefusal | null {
  const story = editingStoryOfFlowId(model, state.inserts, from.paragraphId)
  if (!story) return 'structure'
  const order = storyFlowOrder(
    model,
    state.inserts,
    state.deletedParagraphIds,
    from.paragraphId,
  )
  const startIndex = order.indexOf(from.paragraphId)
  const endIndex = order.indexOf(to.paragraphId)
  if (startIndex === -1 || endIndex === -1 || startIndex > endIndex) {
    return 'structure'
  }
  const body = storyBodyParagraphIds(story)
  const insertIds = new Set(state.inserts.map((item) => item.clientId))
  for (let index = startIndex; index <= endIndex; index += 1) {
    const id = order[index]
    if (id === undefined) return 'structure'
    if (!body.has(id) && !insertIds.has(id)) return 'structure'
  }
  if (startIndex !== endIndex) {
    const kept = from.offset === 0 ? to.paragraphId : from.paragraphId
    const removed = order
      .slice(startIndex, endIndex + 1)
      .filter((id) => id !== kept && body.has(id))
    const keptParagraph = editableParagraph(model, kept)
    if (
      removed.some((id) => holdsTrackedChanges(model, id)) ||
      (keptParagraph && revisionOnlyParagraph(model, keptParagraph))
    ) {
      return 'tracked-change'
    }
    if (
      fieldBoundarySplitIds(
        model,
        new Set([...state.deletedParagraphIds, ...removed]),
      )
    ) {
      return 'structure'
    }
    if (
      from.offset === 0 ||
      to.offset >= blockText(model, state, to.paragraphId).length
    ) {
      return null
    }
    if (!canJoinWords(model, state, from.paragraphId, to.paragraphId))
      return 'join-formatting'
  }
  return null
}

export function applyReplaceDocumentRange(
  model: DocumentModelWire,
  state: EditorState,
  from: EditorCaret,
  to: EditorCaret,
  insert: string,
): EditorResult | undefined {
  if (documentRangeRefusal(model, state, from, to)) return undefined
  const order = storyFlowOrder(
    model,
    state.inserts,
    state.deletedParagraphIds,
    from.paragraphId,
  )
  const startIndex = order.indexOf(from.paragraphId)
  const endIndex = order.indexOf(to.paragraphId)
  if (startIndex === -1 || endIndex === -1) return undefined
  if (startIndex === endIndex) {
    if (from.offset === to.offset && insert === '') {
      return { state, caret: from }
    }
    return applyReplaceRange(
      model,
      state,
      from.paragraphId,
      from.offset,
      to.offset,
      insert,
    )
  }
  if (startIndex > endIndex) return undefined

  const remove = (current: EditorState, first: number, last: number) =>
    order.slice(first, last).reduce(removeParagraph, current)

  // As in Word, the last paragraph survives when the first is selected from
  // its start, so body text below a removed heading does not become one.
  if (from.offset === 0) {
    const trimmed = trimPrefix(model, state, to.paragraphId, to.offset)
    return applyReplaceRange(
      model,
      remove(trimmed, startIndex, endIndex),
      to.paragraphId,
      0,
      0,
      insert,
    )
  }

  let current: EditorState
  if (to.offset >= blockText(model, state, to.paragraphId).length) {
    current = remove(
      trimSuffix(model, state, from.paragraphId, from.offset),
      startIndex + 1,
      endIndex + 1,
    )
  } else {
    current = removeBetween(model, state, from, to, order)
    const joined = joinIntoPrevious(model, current, to.paragraphId)
    if (!joined) return undefined
    current = joined.state
  }

  return writeAt(model, current, from, insert)
}

/** Takes the words of a range out, and leaves the two ends as paragraphs. */
function removeBetween(
  model: DocumentModelWire,
  state: EditorState,
  from: EditorCaret,
  to: EditorCaret,
  order: readonly string[],
) {
  return order
    .slice(order.indexOf(from.paragraphId) + 1, order.indexOf(to.paragraphId))
    .reduce(
      removeParagraph,
      trimPrefix(
        model,
        trimSuffix(model, state, from.paragraphId, from.offset),
        to.paragraphId,
        to.offset,
      ),
    )
}

function writeAt(
  model: DocumentModelWire,
  state: EditorState,
  { paragraphId, offset }: EditorCaret,
  insert: string,
): EditorResult {
  const at = Math.min(offset, blockText(model, state, paragraphId).length)
  return {
    state:
      insert === ''
        ? state
        : writeRange(
            model,
            state,
            paragraphId,
            blockRuns(model, state, paragraphId),
            at,
            at,
            insert,
          ),
    caret: { paragraphId, offset: at + insert.length },
  }
}

/**
 * Does as much of a replacement as typing can when the range holds something,
 * such as part of a comment, that only the document itself can keep in place. The
 * two ends are left as paragraphs next to each other, to be joined there.
 */
export function applyUnjoinedDocumentRange(
  model: DocumentModelWire,
  state: EditorState,
  from: EditorCaret,
  to: EditorCaret,
  insert: string,
): EditorResult | undefined {
  const order = storyFlowOrder(
    model,
    state.inserts,
    state.deletedParagraphIds,
    from.paragraphId,
  )
  const between = order.slice(
    order.indexOf(from.paragraphId) + 1,
    order.indexOf(to.paragraphId),
  )
  const refusal = documentRangeRefusal(model, state, from, to)
  // A comment that ends in between must not take in the words joined on.
  const cutsComment =
    refusal === null &&
    from.offset > 0 &&
    to.offset < blockText(model, state, to.paragraphId).length &&
    between.some((id) => holdsCommentEnds(model, id))
  if (refusal !== 'join-formatting' && !cutsComment) return undefined
  return writeAt(
    model,
    removeBetween(model, state, from, to, order),
    from,
    insert,
  )
}

/** Puts several lines in place of a range, each a paragraph of its own. */
export function applyPasteOverDocumentRange(
  model: DocumentModelWire,
  state: EditorState,
  from: EditorCaret,
  to: EditorCaret,
  text: string,
  newParagraphId: () => string,
): EditorResult | undefined {
  const lines = text.replace(/\r\n?/gu, '\n').replace(/\n$/u, '').split('\n')
  const apart =
    lines.length > 1
      ? applyUnjoinedDocumentRange(model, state, from, to, '')
      : undefined
  const cleared = apart ?? applyReplaceDocumentRange(model, state, from, to, '')
  if (!cleared) return undefined
  const { paragraphId, offset } = cleared.caret
  const pasted = applyPasteText(
    model,
    cleared.state,
    { paragraphId, from: offset, to: offset },
    (apart ? lines.slice(0, -1) : lines).join('\n'),
    newParagraphId,
  )
  // The last line goes in front of what is left of the last paragraph.
  return pasted && apart
    ? writeAt(
        model,
        pasted.state,
        { paragraphId: to.paragraphId, offset: 0 },
        lines.at(-1) ?? '',
      )
    : pasted
}

export function applySplitOverDocumentRange(
  model: DocumentModelWire,
  state: EditorState,
  from: EditorCaret,
  to: EditorCaret,
  newParagraphId: string,
): EditorResult | undefined {
  const apart = applyUnjoinedDocumentRange(model, state, from, to, '')
  if (apart)
    return {
      state: apart.state,
      caret: { paragraphId: to.paragraphId, offset: 0 },
    }
  const deleted = applyReplaceDocumentRange(model, state, from, to, '')
  if (!deleted) return undefined
  return applySplitParagraph(
    model,
    deleted.state,
    deleted.caret,
    newParagraphId,
  )
}

function trimSuffix(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
  offset: number,
): EditorState {
  const text = blockText(model, state, paragraphId)
  const at = Math.max(0, Math.min(offset, text.length))
  if (at >= text.length) return state
  return writeRange(
    model,
    state,
    paragraphId,
    blockRuns(model, state, paragraphId),
    at,
    text.length,
    '',
  )
}

function trimPrefix(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
  offset: number,
): EditorState {
  const text = blockText(model, state, paragraphId)
  const at = Math.max(0, Math.min(offset, text.length))
  if (at <= 0) return state
  return writeRange(
    model,
    state,
    paragraphId,
    blockRuns(model, state, paragraphId),
    0,
    at,
    '',
  )
}

function removeParagraph(state: EditorState, paragraphId: string): EditorState {
  const removed = removeInsert(state.inserts, paragraphId)
  if (removed) return { ...state, inserts: removed.inserts }
  if (state.deletedParagraphIds.includes(paragraphId)) return state
  const extraRuns = { ...state.extraRuns }
  delete extraRuns[paragraphId]
  return {
    ...state,
    extraRuns,
    deletedParagraphIds: [...state.deletedParagraphIds, paragraphId],
  }
}
