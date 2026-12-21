import { z } from 'zod'
import {
  DOCUMENT_EDIT_TWIP_MAX,
  DOCUMENT_EDIT_TWIP_MIN,
} from '@scribo/contracts'

const twip = z
  .number()
  .int()
  .min(DOCUMENT_EDIT_TWIP_MIN)
  .max(DOCUMENT_EDIT_TWIP_MAX)

export const paragraphFormatDraftSchema = z
  .object({
    alignment: z
      .enum(['left', 'center', 'right', 'both'])
      .nullable()
      .optional(),
    lineSpacing: z
      .object({
        line: twip,
        lineRule: z.enum(['auto', 'exact', 'atLeast']).optional(),
      })
      .strict()
      .nullable()
      .optional(),
    indentation: z
      .object({
        left: twip.nullable().optional(),
        right: twip.nullable().optional(),
        firstLine: twip.nullable().optional(),
        hanging: twip.nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    spaceBefore: twip.nullable().optional(),
    spaceAfter: twip.nullable().optional(),
  })
  .strict()
