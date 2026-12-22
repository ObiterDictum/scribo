import { z } from 'zod'

import {
  DOCUMENT_COMMENT_AUTHOR_NAME_MAX_LENGTH,
  commentBodySchema,
  documentCommentAnchorSchema,
} from './document-comments'
import { documentEditOperationsSchema } from './document-edit-request'
import { TRACKED_DECISION_MAX_IDS } from './document-tracked-changes'
import { isValidXmlText } from './xml-text'

/** Edits to record as tracked changes by the person named. */
export const trackedEditsSchema = z
  .object({
    tracked: z
      .object({
        author: z.string().min(1).max(200),
        date: z.string().datetime(),
      })
      .strict(),
    operations: documentEditOperationsSchema,
  })
  .strict()
export type TrackedEdits = z.infer<typeof trackedEditsSchema>

/** Accepts or rejects tracked changes that are already in the document. */
export const changeDecisionSchema = z
  .object({
    decision: z.enum(['accept', 'reject']),
    changeIds: z.array(z.string().min(1)).min(1).max(TRACKED_DECISION_MAX_IDS),
  })
  .strict()
export type ChangeDecision = z.infer<typeof changeDecisionSchema>

const commentIdSchema = z.string().min(1).max(64)
const writtenCommentShape = {
  body: commentBodySchema,
  author: z
    .string()
    .min(1)
    .max(DOCUMENT_COMMENT_AUTHOR_NAME_MAX_LENGTH)
    .refine(isValidXmlText),
  date: z.string().datetime(),
}

/** Adds to or changes the comments in a document. */
export const commentEditSchema = z.discriminatedUnion('comment', [
  z
    .object({
      comment: z.literal('add'),
      anchor: documentCommentAnchorSchema,
      ...writtenCommentShape,
    })
    .strict(),
  z
    .object({
      comment: z.literal('reply'),
      commentId: commentIdSchema,
      ...writtenCommentShape,
    })
    .strict(),
  z
    .object({
      comment: z.literal('edit'),
      commentId: commentIdSchema,
      body: writtenCommentShape.body,
    })
    .strict(),
  z
    .object({
      comment: z.literal('resolve'),
      commentId: commentIdSchema,
      resolved: z.boolean(),
    })
    .strict(),
  z
    .object({ comment: z.literal('delete'), commentId: commentIdSchema })
    .strict(),
])
export type CommentEdit = z.infer<typeof commentEditSchema>

/** One step from the saved document to the one being edited. */
export const documentEditBatchSchema = z.union([
  documentEditOperationsSchema,
  trackedEditsSchema,
  changeDecisionSchema,
  commentEditSchema,
])
