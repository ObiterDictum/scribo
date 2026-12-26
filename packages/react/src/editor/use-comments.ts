import { useMemo, useRef, useState } from 'react'
import type {
  CommentEdit,
  DocumentCommentAnchor,
  DocumentImportedComment,
  DocumentModelWire,
} from '@scribo/contracts'
import {
  anchorSegments,
  commentAnchor,
  commentSegments,
  commentThreads,
  movedOffset,
  blockText,
  stageComment,
  type CommentSegment,
  type CommentThread,
  type EditorCaret,
  type EditorState,
  type FormatDrafts,
} from '@scribo/core'

import { useLatestCallback } from '../use-latest-callback'
import type { EditorWorkingCopy } from '../use-working-copy'
import { revealParagraph } from './document-actions'

type CommentsContext = {
  model: DocumentModelWire
  editorState: EditorState
  formatDrafts: FormatDrafts
  workingCopy: EditorWorkingCopy | undefined
  readOnly: boolean
  author: string
  trackChanges: boolean
  caret: EditorCaret | null
  externalComments?: readonly DocumentImportedComment[]
  activeCommentId?: string
  /** The words chosen, or the word the caret is in. */
  chosen: readonly CommentSegment[]
  onStaged: (model: DocumentModelWire, caret?: EditorCaret) => void
  onNotice: (message: string) => void
  /** There is something to see in the list of comments. */
  onOpen: () => void
}

/** A comment being written, and the words it will be about. */
type NewComment = {
  anchor: DocumentCommentAnchor
  quote: string
  /** The paragraphs it starts and ends in, as they were. */
  texts: readonly [string, string]
}

export type Comments = {
  threads: readonly CommentThread[]
  active: CommentThread | undefined
  /** Why comments can't be changed now. */
  unavailable: string | undefined
  /** Why a comment can't be started here. */
  startUnavailable: string | undefined
  writing: NewComment | undefined
  start: () => void
  cancel: () => void
  select: (thread: CommentThread | undefined) => void
  /** Each of these says whether it worked. */
  add: (body: string) => Promise<boolean>
  reply: (thread: CommentThread, body: string) => Promise<boolean>
  /** Whether these are this person's own words, to change. */
  canReword: (comment: DocumentImportedComment) => boolean
  reword: (commentId: string, body: string) => Promise<boolean>
  resolve: (thread: CommentThread, resolved: boolean) => void
  remove: (commentId: string) => void
  /** The words to mark in the document. */
  marks: readonly CommentMark[]
  /** A place in the document was clicked. */
  onMarkClick: (id: string) => void
}

export type CommentMark = {
  /** The comment, or nothing for one being written. */
  id: string | undefined
  active: boolean
  segments: readonly CommentSegment[]
}

/** The words that open comments, and the one chosen, are about. */
export function commentMarks(
  model: DocumentModelWire,
  state: EditorState,
  threads: readonly CommentThread[],
  chosenId: string | null | undefined,
  writing = false,
): CommentMark[] {
  return threads.flatMap(({ comment }) =>
    comment.anchor && (!comment.resolved || comment.id === chosenId)
      ? {
          id: comment.id,
          active: comment.id === chosenId && !writing,
          segments: commentSegments(model, state, comment.anchor),
        }
      : [],
  )
}

const segmentText = (
  model: DocumentModelWire,
  state: EditorState,
  segments: readonly CommentSegment[],
) =>
  segments
    .map(({ paragraphId, from, to }) =>
      blockText(model, state, paragraphId).slice(from, to),
    )
    .join(' ')

export function useComments(context: CommentsContext): Comments {
  const { model, editorState, readOnly, workingCopy } = context
  const all = useMemo(
    () =>
      commentThreads(
        context.externalComments
          ? { ...model, comments: [...context.externalComments] }
          : model,
      ),
    [model, context.externalComments],
  )
  // A comment goes with the last of its words, unless that is only recorded.
  const threads = useMemo(
    () =>
      context.trackChanges
        ? all
        : all.filter(
            ({ comment: { anchor }, quote }) =>
              !anchor ||
              !quote ||
              commentSegments(model, editorState, anchor).some(
                ({ from, to }) => to > from,
              ),
          ),
    [all, model, editorState, context.trackChanges],
  )
  const [activeId, setActiveId] = useState<string | null>(null)
  const [started, setWriting] = useState<NewComment>()
  const [busy, setBusy] = useState(false)
  const latest = useRef(context)
  latest.current = context
  const chosenId = context.activeCommentId ?? activeId
  const active = threads.find(({ comment }) => comment.id === chosenId)

  const unavailable = readOnly
    ? 'This document can’t be edited.'
    : !workingCopy
      ? 'Comments can’t be changed here.'
      : undefined

  const endsOf = ({ paragraphId, endParagraphId }: DocumentCommentAnchor) =>
    [paragraphId, endParagraphId ?? paragraphId] as const
  const textsOf = (anchor: DocumentCommentAnchor) => {
    const [start, end] = endsOf(anchor)
    return [
      blockText(model, editorState, start),
      blockText(model, editorState, end),
    ] as const
  }
  /** The words may have moved while the comment was being written. */
  const placed = ({ anchor, texts }: NewComment): DocumentCommentAnchor => {
    const now = textsOf(anchor)
    return {
      ...anchor,
      startOffset: movedOffset(texts[0], now[0], anchor.startOffset),
      endOffset: movedOffset(texts[1], now[1], anchor.endOffset),
    }
  }

  const writingSegments = started
    ? anchorSegments(model, editorState, placed(started))
    : []
  // The words may have been deleted, or another document opened.
  const writing = writingSegments.length > 0 ? started : undefined

  const anchor = useMemo(
    () => commentAnchor(model, editorState, context.chosen),
    [model, editorState, context.chosen],
  )
  const startUnavailable =
    unavailable ??
    (anchor
      ? undefined
      : context.chosen.length === 0
        ? 'Select some words first.'
        : 'Word doesn’t allow comments in headers and footers.')

  const change = useLatestCallback(async (edit: CommentEdit) => {
    const start = latest.current
    if (!start.workingCopy || start.readOnly || busy) return false
    setBusy(true)
    try {
      const staged = await stageComment(
        {
          model: start.model,
          state: start.editorState,
          format: start.formatDrafts,
        },
        start.caret,
        edit,
        start.workingCopy.stage,
        start.trackChanges
          ? { author: start.author, date: new Date().toISOString() }
          : undefined,
      )
      const now = latest.current
      if (
        now.model !== start.model ||
        now.editorState !== start.editorState ||
        now.formatDrafts !== start.formatDrafts ||
        now.readOnly
      ) {
        now.onNotice('The document changed. Try that again.')
        return false
      }
      now.onStaged(staged.model, staged.caret)
      const known = new Set(start.model.comments.map(({ id }) => id))
      const added = staged.model.comments.find(({ id }) => !known.has(id))
      if (added && added.parentId === null) setActiveId(added.id)
      return true
    } catch {
      latest.current.onNotice(
        'That comment couldn’t be changed. Nothing was lost.',
      )
      return false
    } finally {
      setBusy(false)
    }
  })

  const written = (body: string) => ({
    body: body.trim(),
    author: context.author,
    date: `${new Date().toISOString().slice(0, 19)}Z`,
  })

  const marks = useMemo(() => {
    const placedMarks = commentMarks(
      model,
      editorState,
      threads,
      chosenId,
      Boolean(writing),
    )
    if (writing)
      placedMarks.push({
        id: undefined,
        active: true,
        segments: writingSegments,
      })
    return placedMarks
  }, [threads, chosenId, writing, model, editorState])

  return {
    threads,
    active,
    unavailable: unavailable ?? (busy ? 'Working…' : undefined),
    startUnavailable,
    writing,
    start: () => {
      if (!anchor || unavailable) return
      setWriting({
        anchor,
        quote: segmentText(model, editorState, context.chosen),
        texts: textsOf(anchor),
      })
      setActiveId(null)
      context.onOpen()
    },
    cancel: () => setWriting(undefined),
    select: (thread) => {
      setActiveId(thread?.comment.id ?? null)
      const paragraphId = thread?.comment.anchor?.paragraphId
      if (paragraphId) revealParagraph(paragraphId, { keepFocus: true })
    },
    add: async (body) => {
      if (!writing) return false
      const added = await change({
        comment: 'add',
        anchor: placed(writing),
        ...written(body),
      })
      if (added) setWriting(undefined)
      return added
    },
    reply: (thread, body) =>
      change({
        comment: 'reply',
        commentId: thread.comment.id,
        ...written(body),
      }),
    // What someone else said stays as they said it.
    canReword: (comment) =>
      comment.author === context.author && !comment.bodyTruncated,
    reword: (commentId, body) =>
      change({ comment: 'edit', commentId, body: body.trim() }),
    resolve: (thread, resolved) =>
      void change({
        comment: 'resolve',
        commentId: thread.comment.id,
        resolved,
      }),
    remove: (commentId) => void change({ comment: 'delete', commentId }),
    marks,
    onMarkClick: (id) => {
      if (writing) return
      setActiveId(id)
      context.onOpen()
    },
  }
}
