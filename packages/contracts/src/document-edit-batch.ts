import { z } from 'zod'

import { documentEditOperationsSchema } from './document-edit-request'
import { TRACKED_DECISION_MAX_IDS } from './document-tracked-changes'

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

/** One step from the saved document to the one being edited. */
export const documentEditBatchSchema = z.union([
  documentEditOperationsSchema,
  trackedEditsSchema,
  changeDecisionSchema,
])
