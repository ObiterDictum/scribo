import {
  heldByChanges,
  paragraphPartName,
  revisionOnlyParagraph,
} from './document-inline-index'
import { pointAtParagraphEnd, withTypingPoints } from './document-typing-points'
import {
  normaliseEditText,
  type DocumentModelWire,
  type DocumentTextRunWire,
} from '@scribo/contracts'
import {
  fieldBoundarySplitIds,
  insertRuns,
  removeInsert,
  type LocalInsert,
} from './document-edits'
import {
  editableParagraph,
  editableParagraphs,
  effectiveParagraph,
  runsText,
} from './document-model-text'
import { canJoinParagraphRuns } from './document-run-fidelity'
import { omitKey, replaceRunRange, splitRuns } from './document-run-range'
import {
  editingStoryOfFlowId,
  insertParagraphWire,
  storyBodyParagraphIds,
  storyFlowOrder,
} from './document-story-flow'
import { isNoteStory, sameNoteEntry } from './document-note-guard'
import { appendRuns, writeRange, writeRuns } from './document-write-runs'

import { projectRangeEmphasis } from './document-format-paint'
import type { EmphasisPatch } from './document-format-types'

export type ExtraRuns = Record<string, DocumentTextRunWire[]>

export type EditorState = {
  drafts: Record<string, string>
  inserts: LocalInsert[]
  deletedParagraphIds: string[]
  extraRuns: ExtraRuns
}

export type EditorCaret = {
  paragraphId: string
  offset: number
}

export type EditorResult = {
  state: EditorState
  caret: EditorCaret
}

export function emptyEditorState(): EditorState {
  return { drafts: {}, inserts: [], deletedParagraphIds: [], extraRuns: {} }
}

export function blockRuns(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
): DocumentTextRunWire[] {
  const insert = state.inserts.find((item) => item.clientId === paragraphId)
  if (insert) return insertRuns(insert)
  const paragraph = editableParagraph(
    withTypingPoints(model, state.drafts),
    paragraphId,
  )
  if (!paragraph) {
    return state.extraRuns[paragraphId] ?? []
  }
  const extras = state.extraRuns[paragraphId] ?? []
  return effectiveParagraph(paragraph, state.drafts, extras).runs
}

export function blockText(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
): string {
  return runsText(blockRuns(model, state, paragraphId))
}

function editableRuns(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
  fallbackId: string,
): DocumentTextRunWire[] {
  const runs = blockRuns(model, state, paragraphId)
  return runs.length > 0
    ? runs
    : [{ id: fallbackId, text: '', preservedXmlFragments: [] }]
}

/** Applies formatting to text in a new paragraph, or to the run at the caret. */
export function applyInsertEmphasis(
  model: DocumentModelWire,
  state: EditorState,
  range: { paragraphId: string; from: number; to: number },
  patch: EmphasisPatch,
): EditorState {
  const insert = state.inserts.find(
    (item) => item.clientId === range.paragraphId,
  )
  if (!insert) return state
  const paragraph = insertParagraphWire(insert)
  let { from, to } = range
  if (from === to) {
    let cursor = 0
    for (const run of paragraph.runs) {
      const end = cursor + run.text.length
      if (range.from <= end) {
        from = cursor
        to = end
        break
      }
      cursor = end
    }
  }
  return writeRuns(
    model,
    state,
    range.paragraphId,
    projectRangeEmphasis(paragraph, [
      { ...patch, paragraphId: range.paragraphId, from, to },
    ]).runs,
  )
}

export function applyInsertText(
  model: DocumentModelWire,
  state: EditorState,
  caret: EditorCaret,
  text: string,
): EditorResult | undefined {
  if (!text) return { state, caret }
  const runs = editableRuns(
    model,
    state,
    caret.paragraphId,
    `${caret.paragraphId}-r0`,
  )
  return {
    state: writeRange(
      model,
      state,
      caret.paragraphId,
      runs,
      caret.offset,
      caret.offset,
      text,
    ),
    caret: {
      paragraphId: caret.paragraphId,
      offset: caret.offset + text.length,
    },
  }
}

export function applyDeleteBackward(
  model: DocumentModelWire,
  state: EditorState,
  caret: EditorCaret,
): EditorResult | undefined {
  if (caret.offset > 0) {
    const runs = blockRuns(model, state, caret.paragraphId)
    return {
      state: writeRange(
        model,
        state,
        caret.paragraphId,
        runs,
        caret.offset - 1,
        caret.offset,
        '',
      ),
      caret: { paragraphId: caret.paragraphId, offset: caret.offset - 1 },
    }
  }
  return joinIntoPrevious(model, state, caret.paragraphId)
}

export function applyDeleteForward(
  model: DocumentModelWire,
  state: EditorState,
  caret: EditorCaret,
): EditorResult | undefined {
  const text = blockText(model, state, caret.paragraphId)
  if (caret.offset < text.length) {
    const runs = blockRuns(model, state, caret.paragraphId)
    return {
      state: writeRange(
        model,
        state,
        caret.paragraphId,
        runs,
        caret.offset,
        caret.offset + 1,
        '',
      ),
      caret,
    }
  }
  const nextId = nextParagraphId(model, state, caret.paragraphId)
  if (!nextId) return undefined
  return joinIntoPrevious(model, state, nextId)
}

export function nextParagraphId(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
): string | undefined {
  const order = storyFlowOrder(
    model,
    state.inserts,
    state.deletedParagraphIds,
    paragraphId,
  )
  return order[order.indexOf(paragraphId) + 1]
}

export function applyReplaceRange(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
  from: number,
  to: number,
  insert: string,
  /** The typing point the words go at, when they are not typed in a run. */
  point?: string,
): EditorResult | undefined {
  if (point) {
    const opened = {
      ...state,
      drafts: { ...state.drafts, [point]: state.drafts[point] ?? '' },
    }
    const runs = blockRuns(model, opened, paragraphId)
    if (runs.some((run) => run.id === point)) {
      const left = from < to ? replaceRunRange(runs, from, to, '') : runs
      return {
        state: writeRuns(
          model,
          opened,
          paragraphId,
          left.map((run) =>
            run.id === point
              ? { ...run, text: normaliseEditText(insert + run.text) }
              : run,
          ),
        ),
        caret: { paragraphId, offset: from + insert.length },
      }
    }
  }
  const runs = editableRuns(model, state, paragraphId, `${paragraphId}-r0`)
  return {
    state: writeRange(model, state, paragraphId, runs, from, to, insert),
    caret: { paragraphId, offset: from + insert.length },
  }
}

/**
 * Whether what follows a position is more than words, such as a footnote. Only
 * the document itself can move that to a new paragraph.
 */
export function splitNeedsDocument(
  model: DocumentModelWire,
  state: EditorState,
  { paragraphId, offset }: EditorCaret,
) {
  if (!editableParagraph(model, paragraphId)) return false
  const { right } = splitRuns(
    blockRuns(model, state, paragraphId),
    offset,
    'right',
  )
  return right.some((run) =>
    run.preservedXmlFragments.some(
      (fragment) => !/^<w:(?:rPr|lastRenderedPageBreak)\b/u.test(fragment),
    ),
  )
}

export function applySplitParagraph(
  model: DocumentModelWire,
  state: EditorState,
  caret: EditorCaret,
  newId: string,
): EditorResult | undefined {
  const { paragraphId, offset } = caret
  if (splitNeedsDocument(model, state, caret)) {
    if (offset > 0) return undefined
    // Adding a line above leaves the paragraph, and what is in it, as it is.
    return {
      state: {
        ...state,
        inserts: [
          ...state.inserts,
          {
            clientId: newId,
            afterParagraphId: paragraphId,
            beforeParagraphId: paragraphId,
            text: '',
          },
        ],
      },
      caret,
    }
  }
  const runs = editableRuns(model, state, caret.paragraphId, `${newId}-src`)
  const { left, right } = splitRuns(runs, caret.offset, newId)
  const next = writeRuns(model, state, caret.paragraphId, left)
  return {
    state: {
      ...next,
      inserts: [
        ...next.inserts.map((item) =>
          item.afterParagraphId === caret.paragraphId
            ? { ...item, afterParagraphId: newId }
            : item,
        ),
        {
          clientId: newId,
          afterParagraphId: caret.paragraphId,
          text: runsText(right),
          runs: right,
        },
      ],
    },
    caret: { paragraphId: newId, offset: 0 },
  }
}

function applyLineBreak(
  model: DocumentModelWire,
  state: EditorState,
  caret: EditorCaret,
): EditorResult | undefined {
  return applyInsertText(model, state, caret, '\n')
}

export function joinIntoPrevious(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
): EditorResult | undefined {
  if (paragraphJoinRefusal(model, state, paragraphId)) return undefined
  const order = storyFlowOrder(
    model,
    state.inserts,
    state.deletedParagraphIds,
    paragraphId,
  )
  const index = order.indexOf(paragraphId)
  if (index <= 0) return undefined
  const previousId = order[index - 1]
  if (!previousId) return undefined
  const moving = blockRuns(model, state, paragraphId)
  const caretOffset = blockText(model, state, previousId).length
  // What is joined on comes after everything the paragraph before it holds.
  const shown = withTypingPoints(model, state.drafts)
  const into = editableParagraph(shown, previousId)
  const end =
    into && pointAtParagraphEnd(shown, into, paragraphPartName(shown, into))
  let next = appendRuns(
    end && moving.length > 0
      ? { ...state, drafts: { ...state.drafts, [end]: '' } }
      : state,
    previousId,
    moving,
  )
  const removed = removeInsert(next.inserts, paragraphId)
  if (removed) {
    next = { ...next, inserts: removed.inserts }
  } else {
    next = {
      ...next,
      extraRuns: omitKey(next.extraRuns, paragraphId),
      deletedParagraphIds: next.deletedParagraphIds.includes(paragraphId)
        ? next.deletedParagraphIds
        : [...next.deletedParagraphIds, paragraphId],
    }
  }
  return {
    state: next,
    caret: { paragraphId: previousId, offset: caretOffset },
  }
}

export type JoinRefusal = 'structure' | 'join-formatting' | 'tracked-change'

export type WordEditOutcome =
  | { status: 'applied'; caret: EditorCaret }
  | { status: 'refused'; refusal: JoinRefusal }

export function paragraphJoinRefusal(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
): JoinRefusal | null {
  const order = storyFlowOrder(
    model,
    state.inserts,
    state.deletedParagraphIds,
    paragraphId,
  )
  const index = order.indexOf(paragraphId)
  if (index <= 0) return null
  const previousId = order[index - 1]
  if (!previousId) return null
  const story = editingStoryOfFlowId(model, state.inserts, paragraphId)
  const body = story ? storyBodyParagraphIds(story) : new Set<string>()
  const inserts = new Set(state.inserts.map((item) => item.clientId))
  const joinable = (id: string) => body.has(id) || inserts.has(id)
  if (!joinable(paragraphId) || !joinable(previousId)) return 'structure'
  const into = editableParagraph(model, previousId)
  if (
    holdsTrackedChanges(model, paragraphId) ||
    (into && revisionOnlyParagraph(model, into))
  )
    return 'tracked-change'
  if (
    fieldBoundarySplitIds(
      model,
      new Set([...state.deletedParagraphIds, paragraphId]),
    )
  ) {
    return 'structure'
  }
  if (
    isNoteStory(story) &&
    !sameNoteEntry(
      story,
      state.inserts,
      new Set(editableParagraphs(model).map((item) => item.id)),
      paragraphId,
      previousId,
    )
  ) {
    return 'structure'
  }
  return canJoinWords(model, state, previousId, paragraphId)
    ? null
    : 'join-formatting'
}

/** Whether a comment starts or ends in a paragraph. */
export function holdsCommentEnds(
  model: DocumentModelWire,
  paragraphId: string,
) {
  return !!editableParagraph(model, paragraphId)?.preservedXmlFragments.some(
    (xml) => /^<(?:[^\s:>/]+:)?commentRange(?:Start|End)\b/u.test(xml),
  )
}

/** Whether a paragraph is only words, which can be typed onto another. */
export function canJoinWords(
  model: DocumentModelWire,
  state: EditorState,
  previousId: string,
  paragraphId: string,
) {
  return (
    !holdsCommentEnds(model, paragraphId) &&
    canJoinParagraphRuns(
      blockRuns(model, state, previousId),
      blockRuns(model, state, paragraphId),
    )
  )
}

export function holdsTrackedChanges(
  model: DocumentModelWire,
  paragraphId: string,
) {
  const paragraph = editableParagraph(model, paragraphId)
  return !!paragraph && heldByChanges(model, paragraph)
}

export function wordEditJoinRefusal(
  model: DocumentModelWire,
  state: EditorState,
  edit: WordEdit,
): JoinRefusal | null {
  if (edit.type === 'deleteBackward') {
    if (edit.offset > 0) return null
    return paragraphJoinRefusal(model, state, edit.paragraphId)
  }
  if (edit.type === 'deleteForward') {
    if (edit.offset < blockText(model, state, edit.paragraphId).length) {
      return null
    }
    const nextId = nextParagraphId(model, state, edit.paragraphId)
    return nextId ? paragraphJoinRefusal(model, state, nextId) : null
  }
  return null
}

export type WordEdit = {
  type: 'replace' | 'deleteBackward' | 'deleteForward' | 'split' | 'lineBreak'
  paragraphId: string
  offset: number
  from?: number
  to?: number
  insert?: string
  /** Where typed words go when they are beside or inside tracked words. */
  point?: string
}

/** Puts text in place of a range, starting a paragraph at each line of it. */
export function applyPasteText(
  model: DocumentModelWire,
  state: EditorState,
  range: { paragraphId: string; from: number; to: number; point?: string },
  text: string,
  newParagraphId: () => string,
): EditorResult | undefined {
  const [first = '', ...rest] = text
    .replace(/\r\n?/gu, '\n')
    .replace(/\n$/u, '')
    .split('\n')
  const { paragraphId, from, to, point } = range
  let result = applyWordEdit(
    model,
    state,
    {
      type: 'replace',
      paragraphId,
      offset: from,
      from,
      to,
      insert: first,
      point,
    },
    newParagraphId(),
  )
  for (const line of rest) {
    if (!result) return undefined
    const split = applyWordEdit(
      model,
      result.state,
      { type: 'split', ...result.caret },
      newParagraphId(),
    )
    result = split && applyInsertText(model, split.state, split.caret, line)
  }
  return result
}

export function applyWordEdit(
  model: DocumentModelWire,
  state: EditorState,
  edit: WordEdit,
  newParagraphId: string,
): EditorResult | undefined {
  const shown = withTypingPoints(model, state.drafts)
  const paragraph = editableParagraph(shown, edit.paragraphId)
  if (paragraph && revisionOnlyParagraph(shown, paragraph)) {
    if (!edit.point) return undefined
    if (edit.type === 'split') {
      const end = pointAtParagraphEnd(
        shown,
        paragraph,
        paragraphPartName(shown, paragraph),
      )
      return edit.point === end
        ? addParagraphAfter(state, edit.paragraphId, newParagraphId)
        : undefined
    }
    if (edit.type !== 'replace' && edit.type !== 'lineBreak') return undefined
  }
  const caret = { paragraphId: edit.paragraphId, offset: edit.offset }
  if (edit.type === 'replace') {
    return applyReplaceRange(
      model,
      state,
      edit.paragraphId,
      edit.from ?? edit.offset,
      edit.to ?? edit.offset,
      edit.insert ?? '',
      edit.point,
    )
  }
  if (edit.type === 'deleteBackward') {
    return applyDeleteBackward(model, state, caret)
  }
  if (edit.type === 'deleteForward') {
    return applyDeleteForward(model, state, caret)
  }
  if (edit.type === 'split') {
    if (
      !editableParagraph(model, edit.paragraphId) &&
      !state.inserts.some((item) => item.clientId === edit.paragraphId)
    ) {
      return applyLineBreak(model, state, caret)
    }
    return applySplitParagraph(model, state, caret, newParagraphId)
  }
  return edit.point
    ? applyReplaceRange(
        model,
        state,
        edit.paragraphId,
        edit.offset,
        edit.offset,
        '\n',
        edit.point,
      )
    : applyLineBreak(model, state, caret)
}

function addParagraphAfter(
  state: EditorState,
  afterParagraphId: string,
  clientId: string,
): EditorResult {
  return {
    state: {
      ...state,
      inserts: [
        ...state.inserts.map((item) =>
          item.afterParagraphId === afterParagraphId
            ? { ...item, afterParagraphId: clientId }
            : item,
        ),
        { clientId, afterParagraphId, text: '' },
      ],
    },
    caret: { paragraphId: clientId, offset: 0 },
  }
}
