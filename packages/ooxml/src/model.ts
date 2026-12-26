import {
  documentEditOperationSchema,
  normaliseEditText,
  type DocumentChangeSubject,
  type DocumentChangeWire,
  type DocumentModelWire,
  type DocumentParagraphWire,
  type DocumentTextRunWire,
  type DocumentUndecidableChange,
} from '@scribo/contracts'

import type { XmlOverlay } from './parts/overlay'
import { replaceTextRunAtAnchor } from './text-run-edit'

export type SourcePartKind = 'xml' | 'binary'
export type SourcePartRole =
  | 'story'
  | 'styles'
  | 'numbering'
  | 'relationships'
  | 'content-types'
  | 'opaque'

export type TrackedChangeNode = {
  wire: DocumentChangeWire
  partName: string
  range: XmlElementRange
  propertiesRange?: XmlElementRange
  sourceFragment: string
  innerFragment: string
  previousPropertiesFragment?: string
  validMoveCounterpart: boolean
  moveGroup?: string
  moveMarkers?: XmlElementRange[]
  deletedTextElements: {
    range: XmlElementRange
    qualifiedName: string
    restoredName: string
  }[]
  subject?: DocumentChangeSubject['subject']
  rowRange?: XmlElementRange
  rowText?: string
  rowRemoved?: boolean
  refused?: Required<Pick<DocumentUndecidableChange, 'decision' | 'reason'>>
  numberingRange?: XmlElementRange
  /** The paragraph a deleted mark ends, when nothing in it survives. */
  paragraphMarkRange?: XmlElementRange
  /** The paragraph a deleted mark ends, when its content must be kept. */
  joinParagraphRange?: XmlElementRange
  /** The paragraph an added mark ends. */
  insertedMarkRange?: XmlElementRange
  /** The look a change to a paragraph's properties replaced, in place. */
  lookRange?: { start: number; end: number }
  /** Moved by a paragraph join, so its range is stale until a new parse. */
  relocated?: boolean
  absorbed?: 'accept' | 'reject'
}

export type SourcePart = {
  name: string
  kind: SourcePartKind
  role: SourcePartRole
  originalPayload: Uint8Array
  dirty: boolean
  overlay?: XmlOverlay
  trackedChanges: TrackedChangeNode[]
}

export type ModelIdAllocator = {
  nextParagraphId(): string
  nextTextRunId(): string
}

export type ParseDocxOptions = {
  idAllocator?: ModelIdAllocator
  limits?: import('./package-limits-defaults').OoxmlPackageLimits
}

type TextRange = { start: number; end: number }
export type XmlElementRange = TextRange & {
  startTagEnd: number
  endTagStart: number
}
export type TextRunAnchor = {
  partName: string
  wire: DocumentTextRunWire
  runRange: XmlElementRange
  textRanges: TextRange[]
  textElements: XmlElementRange[]
  textBreaks: XmlElementRange[]
  textTabs: XmlElementRange[]
  runProperties: string[]
  runPropertiesRange?: XmlElementRange
  runStyleRange?: XmlElementRange
}
export type ParagraphAnchor = {
  partName: string
  wire: DocumentParagraphWire
  paragraphRange: XmlElementRange
  paragraphPropertiesRange?: XmlElementRange
  paragraphStyleRange?: XmlElementRange
  hasTrackedChanges: boolean
  runs: TextRunAnchor[]
}

export type OoxmlDocument = {
  model: DocumentModelWire
  sourceParts: Map<string, SourcePart>
  textRunAnchors: Map<string, TextRunAnchor>
  paragraphAnchors: Map<string, ParagraphAnchor>
  trackedChanges: Map<string, TrackedChangeNode>
}

export function createSequentialModelIdAllocator(start = 1): ModelIdAllocator {
  let paragraph = start
  let textRun = start
  return {
    nextParagraphId() {
      const id = `para-${String(paragraph).padStart(6, '0')}`
      paragraph += 1
      return id
    },
    nextTextRunId() {
      const id = `text-${String(textRun).padStart(6, '0')}`
      textRun += 1
      return id
    },
  }
}

export function replaceTextRunText(
  document: OoxmlDocument,
  textRunId: string,
  text: string,
) {
  const operation = documentEditOperationSchema.safeParse({
    type: 'replace_run_text',
    runId: textRunId,
    text,
  })
  if (!operation.success) throw new OoxmlError('invalid-document-edit')
  const anchor = document.textRunAnchors.get(textRunId)
  if (!anchor) throw new OoxmlError('model-node-not-found')
  if (!replaceTextRunAtAnchor(document, anchor, normaliseEditText(text))) {
    throw new OoxmlError('model-node-not-editable')
  }
}

export { applyDocumentEdits, type TrackedEditContext } from './model-edits'

export type OoxmlErrorCode =
  | 'invalid-package'
  | 'package-limits-exceeded'
  | 'invalid-xml-part'
  | 'model-node-not-found'
  | 'model-node-not-editable'
  | 'invalid-document-edit'
  | 'last-paragraph-required'
  | 'invalid-tracked-change-decision'
  | 'invalid-model-json'
  | 'comment-anchor-unresolved'
  | 'comment-export-failed'
  | 'serialisation-failed'

/** Why a paragraph break can't be accepted or rejected as asked. */
export type ParagraphBreakRefusal =
  | 'content-control-boundary'
  | 'no-next-paragraph'
  | 'section-break'
  | 'table-cell'
  | 'undecided-cell-break'
  | 'undecided-cell-move'
  | 'undecided-table-row'

export class OoxmlError extends Error {
  readonly code: OoxmlErrorCode
  /** Why a paragraph break could not be decided, when that is the cause. */
  readonly reason?: ParagraphBreakRefusal

  constructor(
    code: OoxmlErrorCode,
    detail?: string,
    reason?: ParagraphBreakRefusal,
  ) {
    super(detail ?? errorMessage(code))
    this.name = 'OoxmlError'
    this.code = code
    if (reason) this.reason = reason
  }
}

function errorMessage(code: OoxmlErrorCode) {
  if (code === 'invalid-package') return 'The document package is invalid.'
  if (code === 'package-limits-exceeded') {
    return 'The document package exceeds resource limits.'
  }
  if (code === 'invalid-xml-part') return 'The document contains invalid XML.'
  if (code === 'model-node-not-found') return 'The document node was not found.'
  if (code === 'model-node-not-editable') {
    return 'The document node cannot be edited.'
  }
  if (code === 'invalid-document-edit') {
    return 'The document edit is invalid.'
  }
  if (code === 'last-paragraph-required') {
    return 'A document must contain at least one paragraph.'
  }
  if (code === 'invalid-tracked-change-decision') {
    return 'The tracked change decision is invalid.'
  }
  if (code === 'invalid-model-json') {
    return 'The document model JSON is invalid.'
  }
  if (code === 'comment-anchor-unresolved') {
    return 'A document comment anchor could not be resolved.'
  }
  if (code === 'comment-export-failed') {
    return 'The document comments could not be exported.'
  }
  return 'The document could not be serialised.'
}
