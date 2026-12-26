import { z } from 'zod'

import { documentImportedCommentSchema } from './document-comments'
import { documentEditHyperlinkTargetSchema } from './document-edit-structural'
import { documentMarkingsStateSchema } from './document-markings'

export const documentStoryKindSchema = z.enum([
  'document',
  'header',
  'footer',
  'footnotes',
  'endnotes',
  'comments',
])
export type DocumentStoryKind = z.infer<typeof documentStoryKindSchema>

export const EDITABLE_STORY_KINDS: ReadonlySet<DocumentStoryKind> = new Set([
  'document',
  'header',
  'footer',
  'footnotes',
])

export const PAGE_STORY_KINDS: ReadonlySet<DocumentStoryKind> = new Set([
  'document',
  'header',
  'footer',
])

export const documentTextRunWireSchema = z.object({
  id: z.string().min(1),
  sourceTextId: z.string().min(1).optional(),
  styleId: z.string().min(1).optional(),
  hyperlinkTarget: z.string().min(1).optional(),
  textRevisionEligible: z.boolean().optional(),
  textRevisionTextRanges: z
    .array(
      z.object({
        from: z.number().int().nonnegative(),
        to: z.number().int().nonnegative(),
      }),
    )
    .optional(),
  textRevisionTokens: z
    .array(
      z.object({
        kind: z.literal('retained'),
        offset: z.number().int().nonnegative(),
        textIndex: z.number().int().nonnegative(),
        text: z.string(),
      }),
    )
    .optional(),
  text: z.string(),
  preservedXmlFragments: z.array(z.string()),
})
export type DocumentTextRunWire = z.infer<typeof documentTextRunWireSchema>

export const documentParagraphWireSchema = z.object({
  id: z.string().min(1),
  sourceParaId: z.string().min(1).optional(),
  sourceTextId: z.string().min(1).optional(),
  styleId: z.string().min(1).optional(),
  runs: z.array(documentTextRunWireSchema),
  preservedXmlFragments: z.array(z.string()),
})
export type DocumentParagraphWire = z.infer<typeof documentParagraphWireSchema>

export const documentFieldWireSchema = z.object({
  headId: z.string().min(1),
  tailId: z.string().min(1).optional(),
  closed: z.boolean(),
  boundaryIds: z.array(z.string().min(1)).min(1),
  paragraphIds: z.array(z.string().min(1)).min(1),
  resultIds: z.array(z.string().min(1)),
  instruction: z.string(),
  rangeReplaceable: z.boolean(),
  boundariesAnchored: z.boolean(),
})
export type DocumentFieldWire = z.infer<typeof documentFieldWireSchema>

export const documentStoryWireSchema = z.object({
  partName: z.string().min(1),
  kind: documentStoryKindSchema,
  paragraphs: z.array(documentParagraphWireSchema),
  preservedXmlFragments: z.array(z.string()),
  fields: z.array(documentFieldWireSchema),
  unanchoredFieldParagraphIds: z.array(z.string().min(1)),
  footnoteEntries: z
    .array(
      z.object({
        id: z.string(),
        paragraphIds: z.array(z.string()),
        readOnly: z.boolean().optional(),
      }),
    )
    .optional(),
})
export type DocumentStoryWire = z.infer<typeof documentStoryWireSchema>

export const documentStyleWireSchema = z.object({
  styleId: z.string().min(1),
  basedOnStyleId: z.string().min(1).optional(),
  linkedStyleId: z.string().min(1).optional(),
  sourceFragment: z.string().min(1),
})
export type DocumentStyleWire = z.infer<typeof documentStyleWireSchema>

export const documentNumberingLevelWireSchema = z.object({
  ilvl: z.number().int().nonnegative().max(8),
  start: z.number().int().positive().optional(),
  numFmt: z.string().min(1).max(64),
  lvlText: z.string().max(64).optional(),
  indentLeftTwips: z.number().int().optional(),
  hangingTwips: z.number().int().optional(),
})
export type DocumentNumberingLevelWire = z.infer<
  typeof documentNumberingLevelWireSchema
>

export const documentNumberingWireSchema = z.object({
  numberingId: z.string().min(1),
  abstractNumberingId: z.string().min(1).optional(),
  startOverride: z.number().int().optional(),
  sourceFragment: z.string().min(1),
  levels: z.array(documentNumberingLevelWireSchema).optional(),
})
export type DocumentNumberingWire = z.infer<typeof documentNumberingWireSchema>

export const documentRelationshipWireSchema = z.object({
  sourcePartName: z.string(),
  id: z.string().min(1),
  type: z.string().min(1),
  target: z.string().min(1),
  targetMode: z.string().min(1).optional(),
  sourceFragment: z.string().min(1),
})
export type DocumentRelationshipWire = z.infer<
  typeof documentRelationshipWireSchema
>

export const preservedDocumentXmlFragmentSchema = z.object({
  partName: z.string().min(1),
  xml: z.string(),
})
export type PreservedDocumentXmlFragment = z.infer<
  typeof preservedDocumentXmlFragmentSchema
>

const documentChangeWireBaseSchema = z.object({
  id: z.string().min(1),
  ooxmlId: z.string().optional(),
  pairId: z.string().min(1).optional(),
  /** Shared by everything that was moved in one go, and where it went. */
  moveId: z.string().min(1).optional(),
  author: z.string().optional(),
  date: z.string().optional(),
  storyPartName: z.string().min(1),
  paragraphId: z.string().min(1).optional(),
  runId: z.string().min(1).optional(),
  inlinePosition: z
    .object({
      beforeRunId: z.string().min(1).nullable(),
      segments: z
        .array(
          z.object({
            text: z.string(),
            deleted: z.boolean(),
            author: z.string().optional(),
            hyperlinkTarget: documentEditHyperlinkTargetSchema.optional(),
          }),
        )
        .optional(),
    })
    .nullable(),
  text: z.string(),
  undecidable: z
    .enum(['unsupported-move', 'missing-property-snapshot'])
    .optional(),
})

export const documentChangeWireSchema = z.discriminatedUnion('elementName', [
  documentChangeWireBaseSchema
    .extend({ kind: z.literal('insert'), elementName: z.literal('ins') })
    .strict(),
  documentChangeWireBaseSchema
    .extend({ kind: z.literal('delete'), elementName: z.literal('del') })
    .strict(),
  documentChangeWireBaseSchema
    .extend({
      kind: z.literal('move'),
      elementName: z.literal('moveFrom'),
      direction: z.literal('from'),
    })
    .strict(),
  documentChangeWireBaseSchema
    .extend({
      kind: z.literal('move'),
      elementName: z.literal('moveTo'),
      direction: z.literal('to'),
    })
    .strict(),
  documentChangeWireBaseSchema
    .extend({
      kind: z.literal('property'),
      elementName: z.literal('rPrChange'),
      scope: z.literal('run'),
    })
    .strict(),
  documentChangeWireBaseSchema
    .extend({
      kind: z.literal('property'),
      elementName: z.literal('pPrChange'),
      scope: z.literal('paragraph'),
    })
    .strict(),
])
export type DocumentChangeWire = z.infer<typeof documentChangeWireSchema>

export const documentChangeSubjectSchema = z.object({
  changeId: z.string().min(1),
  subject: z.enum([
    'table-row',
    'paragraph-numbering',
    'equation',
    'properties',
  ]),
  rowChangeIds: z.array(z.string().min(1)).optional(),
  text: z.string().optional(),
})
export type DocumentChangeSubject = z.infer<typeof documentChangeSubjectSchema>

export const documentUndecidableChangeSchema = z.object({
  changeId: z.string().min(1).optional(),
  storyPartName: z.string().min(1),
  elementName: z.string().min(1),
  reason: z.enum([
    'table-cell',
    'table-formatting',
    'section-formatting',
    'paragraph-numbering',
    'custom-xml',
    'equation',
    'unsupported-place',
    'content-control-boundary',
    'no-next-paragraph',
    'section-break',
  ]),
  decision: z.enum(['accept', 'reject']).optional(),
  ooxmlId: z.string().optional(),
  author: z.string().optional(),
  date: z.string().optional(),
})
export type DocumentUndecidableChange = z.infer<
  typeof documentUndecidableChangeSchema
>

export const documentModelWireSchema = z.object({
  version: z.literal(1),
  stories: z.array(documentStoryWireSchema),
  styles: z.array(documentStyleWireSchema),
  numbering: z.array(documentNumberingWireSchema),
  relationships: z.array(documentRelationshipWireSchema),
  preservedXmlFragments: z.array(preservedDocumentXmlFragmentSchema),
  changes: z.array(documentChangeWireSchema).default([]),
  changeSubjects: z.array(documentChangeSubjectSchema).optional(),
  undecidableChanges: z.array(documentUndecidableChangeSchema).optional(),
  trackRevisions: z.boolean(),
  defaultTabStopTwips: z.number().int().positive().optional(),
  comments: z.array(documentImportedCommentSchema),
  markings: documentMarkingsStateSchema,
})
export type DocumentModelWire = z.infer<typeof documentModelWireSchema>

export const documentModelResponseSchema = z.object({
  documentId: z.string().min(1),
  versionId: z.string().min(1),
  versionNumber: z.number().int().positive(),
  model: documentModelWireSchema,
})
export type DocumentModelResponse = z.infer<typeof documentModelResponseSchema>
