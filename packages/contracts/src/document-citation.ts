import { z } from 'zod'

import {
  characterOffsetSchema,
  editIdSchema,
  editTextSchema,
} from './document-edit-shared'
import { isValidXmlText } from './xml-text'

export const DOCUMENT_CITATION_FIELD_MAX_LENGTH = 1_000
export const DOCUMENT_CITATION_RUN_MAX_COUNT = 32

export const documentCitationStyleSchema = z.enum(['oscola-5', 'oscola-4'])
export type DocumentCitationStyle = z.infer<typeof documentCitationStyleSchema>

export const citationSourceTypeSchema = z.enum([
  'case',
  'legislation',
  'instrument',
  'book',
  'chapter',
  'article',
  'newspaper',
  'report',
  'website',
  'other',
])
export type CitationSourceType = z.infer<typeof citationSourceTypeSchema>

const citationFieldSchema = z
  .string()
  .min(1)
  .max(DOCUMENT_CITATION_FIELD_MAX_LENGTH)
  .refine(isValidXmlText, {
    message: 'Citation contains an unsupported XML character.',
  })

/** What was cited, kept as its parts so any style can set it out. */
export const citationSourceSchema = z
  .object({
    id: editIdSchema,
    type: citationSourceTypeSchema,
    title: citationFieldSchema,
    authors: z.array(citationFieldSchema).max(50).optional(),
    /** Medium neutral citation, such as `[2008] UKHL 13`. */
    neutral: citationFieldSchema.optional(),
    /** Law report citation, such as `[2008] 1 AC 884`. */
    report: citationFieldSchema.optional(),
    court: citationFieldSchema.optional(),
    /** Statutory instrument, command paper or Law Commission number. */
    number: citationFieldSchema.optional(),
    /** The book, journal, newspaper or website the work appeared in. */
    container: citationFieldSchema.optional(),
    editors: z.array(citationFieldSchema).max(50).optional(),
    edition: citationFieldSchema.optional(),
    publisher: citationFieldSchema.optional(),
    year: citationFieldSchema.optional(),
    date: citationFieldSchema.optional(),
    volume: citationFieldSchema.optional(),
    page: citationFieldSchema.optional(),
    url: citationFieldSchema.optional(),
    accessed: citationFieldSchema.optional(),
    /** What later citations call it, when not the usual short form. */
    short: citationFieldSchema.optional(),
  })
  .strict()
export type CitationSource = z.infer<typeof citationSourceSchema>

/** A list of what a document cites, which keeps itself up to date. */
export const citationTableSchema = z.enum([
  'cases',
  'legislation',
  'bibliography',
])
export type CitationTable = z.infer<typeof citationTableSchema>

export const documentCitationSchema = z
  .object({
    id: editIdSchema,
    style: documentCitationStyleSchema,
    source: citationSourceSchema,
    pinpoint: citationFieldSchema.optional(),
    /** The text already names the case, so the note leaves the name out. */
    named: z.boolean().optional(),
    /** Set on a line of a table, which is not itself a citation. */
    table: citationTableSchema.optional(),
    /** The wording last written, to tell a hand edit from a stale number. */
    shown: citationFieldSchema.max(20_000),
  })
  .strict()
export type DocumentCitation = z.infer<typeof documentCitationSchema>

export const citationRunSchema = z
  .object({ text: editTextSchema, italic: z.boolean().optional() })
  .strict()
export type CitationRun = z.infer<typeof citationRunSchema>

const citationRunsSchema = z
  .array(citationRunSchema)
  .min(1)
  .max(DOCUMENT_CITATION_RUN_MAX_COUNT)

export const insertCitationOperationSchema = z
  .object({
    type: z.literal('insert_citation'),
    paragraphId: editIdSchema,
    offset: characterOffsetSchema,
    placement: z.enum(['footnote', 'text']),
    citation: documentCitationSchema,
    runs: citationRunsSchema,
  })
  .strict()

export const updateCitationOperationSchema = z
  .object({
    type: z.literal('update_citation'),
    /** Which one, when a copied citation left several with the same id. */
    occurrence: z.number().int().min(0).max(100_000),
    citation: documentCitationSchema,
    runs: citationRunsSchema,
  })
  .strict()

const CITATION_INSTRUCTION = 'ADDIN SCRIBO_CITATION'

/** The Word field instruction that carries a citation's parts. */
export function citationInstruction(citation: DocumentCitation) {
  return ` ${CITATION_INSTRUCTION} ${JSON.stringify(citation)} `
}

export function readCitationInstruction(
  instruction: string,
): DocumentCitation | undefined {
  const trimmed = instruction.trim()
  if (!trimmed.startsWith(`${CITATION_INSTRUCTION} `)) return undefined
  try {
    const parsed = documentCitationSchema.safeParse(
      JSON.parse(trimmed.slice(CITATION_INSTRUCTION.length)),
    )
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}
