import type {
  CommentEdit,
  DocumentCommentAnchor,
  DocumentImportedComment,
  DocumentModelWire,
} from '@scribo/contracts'

import {
  keptParagraph,
  paragraphAfterStage,
  stageCitations,
  stageTyped,
  type InsertionDraft,
  type StageEdits,
} from './document-insertions'
import {
  editableParagraphs,
  paragraphPlainText,
  textDiff,
} from './document-model-text'
import { selectionSegments } from './document-selection'
import { isNoteStory, sameNoteEntry } from './document-note-guard'
import { editingStoryOfFlowId, storyFlowOrder } from './document-story-flow'
import {
  blockRuns,
  blockText,
  emptyEditorState,
  type EditorCaret,
  type EditorState,
} from './document-word-edits'

/** A comment and the replies to it. */
export type CommentThread = {
  readonly comment: DocumentImportedComment
  readonly replies: readonly DocumentImportedComment[]
  /** The words it is about, if the file says. */
  readonly quote: string
}

/** Some words in one paragraph. */
export type CommentSegment = { paragraphId: string; from: number; to: number }

/** The words between two places in the text as it is now. */
export function anchorSegments(
  model: DocumentModelWire,
  state: EditorState,
  anchor: DocumentCommentAnchor,
): CommentSegment[] {
  const { paragraphId, endParagraphId = paragraphId } = anchor
  const order = storyFlowOrder(
    model,
    state.inserts,
    state.deletedParagraphIds,
    paragraphId,
  )
  if (!order.includes(paragraphId) || !order.includes(endParagraphId)) return []
  return selectionSegments(
    { order, textOf: (id) => blockText(model, state, id) },
    {
      anchor: { paragraphId, offset: anchor.startOffset },
      focus: { paragraphId: endParagraphId, offset: anchor.endOffset },
    },
  )
}

/** Where the words of a comment are now, with what was typed since. */
export function commentSegments(
  model: DocumentModelWire,
  state: EditorState,
  anchor: DocumentCommentAnchor,
) {
  const saved = emptyEditorState()
  const moved = (id: string, offset: number) =>
    movedOffset(
      blockText(model, saved, id),
      blockText(model, state, id),
      offset,
    )
  const { paragraphId, endParagraphId = paragraphId } = anchor
  const deleted = new Set(state.deletedParagraphIds)
  const whole = storyFlowOrder(model, [], [], paragraphId)
  // One that has lost the paragraph it starts or ends in keeps the rest.
  const left = whole
    .slice(whole.indexOf(paragraphId), whole.indexOf(endParagraphId) + 1)
    .filter((id) => !deleted.has(id))
  const first = left[0]
  const last = left.at(-1)
  if (!first || !last) return []
  return anchorSegments(model, state, {
    paragraphId: first,
    startOffset:
      first === paragraphId ? moved(paragraphId, anchor.startOffset) : 0,
    endParagraphId: last,
    endOffset:
      last === endParagraphId
        ? moved(endParagraphId, anchor.endOffset)
        : blockText(model, state, last).length,
  })
}

/** Where a place in some text is once the text has been edited in one spot. */
export function movedOffset(before: string, after: string, offset: number) {
  if (before === after) return offset
  const shortest = Math.min(before.length, after.length)
  let start = 0
  while (start < shortest && before[start] === after[start]) start += 1
  if (offset <= start) return offset
  let end = 0
  while (
    end < shortest - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end += 1
  return offset >= before.length - end
    ? offset + after.length - before.length
    : Math.min(offset, after.length - end)
}

/**
 * Where a place in a paragraph is once what was typed is recorded as tracked
 * changes. Words added that way are not yet part of the paragraph's own text.
 */
function recordedOffset(
  { model, state }: InsertionDraft,
  before: DocumentModelWire,
  { paragraphId, offset }: EditorCaret,
  recordedId: string,
) {
  const saved = new Map(
    (
      editableParagraphs(model).find(({ id }) => id === paragraphId)?.runs ?? []
    ).map(({ id, text }) => [id, text]),
  )
  let typed = 0
  let own = 0
  let at: number | undefined
  let text = ''
  for (const run of blockRuns(model, state, paragraphId)) {
    const original = saved.get(run.id) ?? ''
    const { from, to, insert } = textDiff(original, run.text)
    const kept = original.slice(0, from) + original.slice(to)
    if (at === undefined && offset <= typed + run.text.length) {
      const inside = offset - typed
      at = own + Math.min(inside, Math.max(from, inside - insert.length))
    }
    typed += run.text.length
    own += kept.length
    text += kept
  }
  const now = blockText(before, emptyEditorState(), recordedId)
  return at !== undefined && text === now
    ? at
    : movedOffset(blockText(model, state, paragraphId), now, offset)
}

/** Every conversation, in the order of the words they are about. */
export function commentThreads(model: DocumentModelWire): CommentThread[] {
  const { comments } = model
  const byId = new Map(comments.map((comment) => [comment.id, comment]))
  const first = (comment: DocumentImportedComment) => {
    let top = comment
    const seen = new Set<string>()
    while (top.parentId !== null && !seen.has(top.id)) {
      seen.add(top.id)
      const parent = byId.get(top.parentId)
      if (!parent) break
      top = parent
    }
    return top
  }
  const order = new Map(
    model.stories
      .flatMap((story) => story.paragraphs)
      .map(({ id }, index) => [id, index]),
  )
  const position = ({ anchor }: DocumentImportedComment) =>
    anchor
      ? (order.get(anchor.paragraphId) ?? Number.MAX_SAFE_INTEGER)
      : Number.MAX_SAFE_INTEGER
  const state = emptyEditorState()
  return comments
    .filter((comment) => first(comment) === comment)
    .map((comment) => ({
      comment,
      replies: comments.filter(
        (item) => item !== comment && first(item) === comment,
      ),
      quote: comment.anchor
        ? commentSegments(model, state, comment.anchor)
            .map(({ paragraphId, from, to }) =>
              blockText(model, state, paragraphId).slice(from, to),
            )
            .join(' ')
        : '',
    }))
    .sort(
      ({ comment: left }, { comment: right }) =>
        position(left) - position(right) ||
        (left.anchor?.startOffset ?? 0) - (right.anchor?.startOffset ?? 0),
    )
}

/** Comments go on the text or one of its notes, but not a header, as in Word. */
export function commentAnchor(
  model: DocumentModelWire,
  state: EditorState,
  segments: readonly CommentSegment[],
): DocumentCommentAnchor | undefined {
  const words = segments.filter(({ from, to }) => to > from)
  const start = words[0]
  const end = words.at(-1)
  if (!start || !end) return undefined
  const story = editingStoryOfFlowId(model, state.inserts, start.paragraphId)
  if (story?.kind !== 'document' && !isNoteStory(story)) return undefined
  const order = storyFlowOrder(
    model,
    state.inserts,
    state.deletedParagraphIds,
    start.paragraphId,
  )
  if (!order.includes(start.paragraphId) || !order.includes(end.paragraphId))
    return undefined
  if (
    isNoteStory(story) &&
    !sameNoteEntry(
      story,
      state.inserts,
      new Set(editableParagraphs(model).map(({ id }) => id)),
      start.paragraphId,
      end.paragraphId,
    )
  )
    return undefined
  return {
    paragraphId: start.paragraphId,
    startOffset: start.from,
    ...(end.paragraphId === start.paragraphId
      ? {}
      : { endParagraphId: end.paragraphId }),
    endOffset: end.to,
  }
}

/**
 * Works out what the document is once its comments are changed, keeping what
 * has been typed since. A new comment is placed in the text as it is now.
 */
export async function stageComment(
  draft: InsertionDraft,
  caret: EditorCaret | null,
  edit: CommentEdit,
  stage: StageEdits,
  tracked?: { author: string; date: string },
): Promise<{ model: DocumentModelWire; caret: EditorCaret | undefined }> {
  const before = await stageTyped(draft, stage, tracked)
  const after = (paragraphId: string) =>
    paragraphAfterStage(draft, before, { paragraphId, offset: 0 })
  const recorded = (paragraphId: string, offset: number) =>
    tracked && before !== draft.model
      ? recordedOffset(
          draft,
          before,
          { paragraphId, offset },
          after(paragraphId),
        )
      : offset
  const placed = ({
    paragraphId,
    startOffset,
    endParagraphId,
    endOffset,
  }: DocumentCommentAnchor): DocumentCommentAnchor => ({
    paragraphId: after(paragraphId),
    startOffset: recorded(paragraphId, startOffset),
    ...(endParagraphId === undefined
      ? {}
      : { endParagraphId: after(endParagraphId) }),
    endOffset: recorded(endParagraphId ?? paragraphId, endOffset),
  })
  let model = await stage(
    before,
    edit.comment === 'add' ? { ...edit, anchor: placed(edit.anchor) } : edit,
  )
  if (!tracked && before !== draft.model)
    model = await stageCitations(model, stage)
  if (!caret) return { model, caret: undefined }
  const paragraphId = keptParagraph(before, model, after(caret.paragraphId))
  const paragraph = editableParagraphs(model).find(
    ({ id }) => id === paragraphId,
  )
  const length = paragraph ? paragraphPlainText(paragraph).length : 0
  return {
    model,
    caret: { paragraphId, offset: Math.min(caret.offset, length) },
  }
}
