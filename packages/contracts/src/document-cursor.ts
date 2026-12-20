import { z } from 'zod'

import {
  DOCUMENT_EDIT_TEXT_MAX_LENGTH,
  editIdSchema,
} from './document-edit-shared'

export const documentCursorSchema = z
  .object({
    paragraphId: editIdSchema,
    runId: editIdSchema,
    offset: z.number().int().nonnegative().max(DOCUMENT_EDIT_TEXT_MAX_LENGTH),
  })
  .strict()
export type DocumentCursor = z.infer<typeof documentCursorSchema>
