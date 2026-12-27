import {
  EDITABLE_STORY_KINDS,
  PAGE_STORY_KINDS,
  type DocumentEditOperation,
} from '@scribo/contracts'

import type { LineageRecorder } from './document-lineage'
import { OoxmlError, type OoxmlDocument, type ParagraphAnchor } from './model'
import type { PlannedOperation } from './model-edit-validation'
import type { RunEmphasis } from './model-property-edits'

export function planOperation(
  document: OoxmlDocument,
  runParagraphs: ReadonlyMap<string, ParagraphAnchor>,
  operation: DocumentEditOperation,
  styleIds: ReadonlySet<string>,
  numberingIds: ReadonlySet<string>,
): PlannedOperation {
  validateStyle(operation, styleIds)
  validateEmphasis(operation)
  validateParagraphFormat(operation)
  validateNumbering(operation, numberingIds)
  validateCellEdits(operation, styleIds, numberingIds)
  if (
    operation.type === 'set_section_properties' ||
    operation.type === 'insert_footer' ||
    operation.type === 'update_citation'
  )
    return operation
  if (operation.type === 'insert_citation') {
    const paragraph = requireEditableParagraph(document, operation.paragraphId)
    const kind = storyOfParagraph(document, paragraph)?.kind
    // A note can hold a citation, but not a note of its own.
    if (
      kind !== 'document' &&
      !(kind === 'footnotes' && operation.placement === 'text')
    )
      throw new OoxmlError('model-node-not-editable')
    return { ...operation, paragraph }
  }
  if (
    operation.type === 'insert_break' ||
    operation.type === 'insert_section_break' ||
    operation.type === 'insert_table' ||
    operation.type === 'insert_image' ||
    operation.type === 'set_hyperlink' ||
    operation.type === 'split_paragraph' ||
    operation.type === 'insert_footnote' ||
    operation.type === 'insert_table_of_contents' ||
    operation.type === 'insert_table_of_authorities' ||
    operation.type === 'update_table_of_authorities' ||
    operation.type === 'mark_defined_term'
  ) {
    const paragraph = requireMainParagraph(document, operation.paragraphId)
    return { ...operation, paragraph }
  }
  if (operation.type === 'delete_footnote') {
    const run = requireEditableRun(
      document,
      runParagraphs,
      operation.runId,
      false,
    )
    const paragraph = runParagraphs.get(operation.runId)
    if (
      !paragraph ||
      storyOfParagraph(document, paragraph)?.kind !== 'document'
    )
      throw new OoxmlError('model-node-not-editable')
    return { ...operation, run, paragraph }
  }
  if (operation.type === 'insert_cross_reference') {
    return {
      ...operation,
      paragraph: requireMainParagraph(document, operation.paragraphId),
      targetParagraph: requireMainParagraph(
        document,
        operation.targetParagraphId,
      ),
    }
  }
  if (operation.type === 'insert_page_number') {
    const paragraph = requireEditableParagraph(document, operation.paragraphId)
    const story = storyOfParagraph(document, paragraph)
    if (!(story && PAGE_STORY_KINDS.has(story.kind))) {
      throw new OoxmlError('model-node-not-editable')
    }
    return { ...operation, paragraph }
  }
  if (operation.type === 'set_image_size') {
    const run = requireEditableRun(
      document,
      runParagraphs,
      operation.runId,
      false,
    )
    const paragraph = runParagraphs.get(operation.runId)
    if (!paragraph) throw new OoxmlError('model-node-not-editable')
    return { ...operation, run, paragraph }
  }
  if (operation.type === 'set_run_emphasis') {
    const runId = operation.runId
    if (runId === undefined) {
      if (
        operation.paragraphId === undefined ||
        operation.from === undefined ||
        operation.to === undefined
      ) {
        throw new OoxmlError('invalid-document-edit')
      }
      return {
        ...operation,
        paragraph: requireEditableParagraph(document, operation.paragraphId),
      }
    }
    const run = requireEditableRun(document, runParagraphs, runId, false)
    const paragraph = runParagraphs.get(runId)
    if (!paragraph) throw new OoxmlError('model-node-not-editable')
    return { ...operation, run, paragraph }
  }
  if (
    operation.type === 'replace_run_text' ||
    operation.type === 'set_run_style'
  ) {
    const run = requireEditableRun(
      document,
      runParagraphs,
      operation.runId,
      operation.type === 'replace_run_text',
    )
    const paragraph = runParagraphs.get(operation.runId)
    if (!paragraph) throw new OoxmlError('model-node-not-editable')
    return { ...operation, run, paragraph }
  }
  return {
    ...operation,
    paragraph: requireEditableParagraph(document, operation.paragraphId),
  }
}

const RUN_EMPHASIS_KEYS = [
  'bold',
  'italic',
  'underline',
  'fontFamily',
  'fontSize',
  'colour',
  'highlight',
  'strikethrough',
  'vertAlign',
  'smallCaps',
] as const

function validateEmphasis(operation: DocumentEditOperation) {
  if (operation.type !== 'set_run_emphasis') return
  if (!RUN_EMPHASIS_KEYS.some((key) => operation[key] !== undefined)) {
    throw new OoxmlError('invalid-document-edit')
  }
}

function validateParagraphFormat(operation: DocumentEditOperation) {
  if (operation.type !== 'set_paragraph_format') return
  const keys = [
    'alignment',
    'lineSpacing',
    'spaceBefore',
    'spaceAfter',
    'indentation',
  ] as const
  if (!keys.some((key) => operation[key] !== undefined)) {
    throw new OoxmlError('invalid-document-edit')
  }
}

function validateNumbering(
  operation: DocumentEditOperation,
  numberingIds: ReadonlySet<string>,
) {
  if (
    operation.type === 'insert_paragraph_after' ||
    operation.type === 'insert_paragraph_before'
  ) {
    if (
      operation.numbering !== undefined &&
      !numberingIds.has(operation.numbering.numId)
    ) {
      throw new OoxmlError('invalid-document-edit')
    }
    return
  }
  if (operation.type !== 'set_paragraph_numbering') return
  if (operation.numId !== null) {
    if (!numberingIds.has(operation.numId) || operation.ilvl === undefined) {
      throw new OoxmlError('invalid-document-edit')
    }
  }
}

function validateCellEdits(
  operation: DocumentEditOperation,
  styleIds: ReadonlySet<string>,
  numberingIds: ReadonlySet<string>,
) {
  if (!('cellEdits' in operation) || !operation.cellEdits) return
  for (const edit of operation.cellEdits) {
    const paragraph = edit.paragraph
    if (
      paragraph?.styleId !== undefined &&
      paragraph.styleId !== null &&
      !styleIds.has(paragraph.styleId)
    ) {
      throw new OoxmlError('invalid-document-edit')
    }
    if (
      paragraph?.numbering !== undefined &&
      !numberingIds.has(paragraph.numbering.numId)
    ) {
      throw new OoxmlError('invalid-document-edit')
    }
    for (const run of edit.runs ?? []) {
      if (run.styleId && !styleIds.has(run.styleId)) {
        throw new OoxmlError('invalid-document-edit')
      }
    }
  }
}

export function isSectionOperation(operation: PlannedOperation) {
  return (
    operation.type === 'set_section_properties' ||
    operation.type === 'insert_break' ||
    operation.type === 'insert_section_break'
  )
}

function validateStyle(
  operation: DocumentEditOperation,
  styleIds: ReadonlySet<string>,
) {
  if (
    'styleId' in operation &&
    operation.styleId !== null &&
    operation.styleId !== undefined &&
    !styleIds.has(operation.styleId)
  ) {
    throw new OoxmlError('invalid-document-edit')
  }
  if (
    operation.type !== 'insert_paragraph_after' &&
    operation.type !== 'insert_paragraph_before'
  ) {
    return
  }
  if (!operation.runs) return
  for (const run of operation.runs) {
    if (run.styleId && !styleIds.has(run.styleId)) {
      throw new OoxmlError('invalid-document-edit')
    }
  }
}

export function storyOfParagraph(
  document: OoxmlDocument,
  paragraph: ParagraphAnchor,
) {
  return document.model.stories.find((item) =>
    item.paragraphs.includes(paragraph.wire),
  )
}

function requireEditableRun(
  document: OoxmlDocument,
  runParagraphs: ReadonlyMap<string, ParagraphAnchor>,
  id: string,
  requireText: boolean,
) {
  const run = document.textRunAnchors.get(id)
  if (!run) throw new OoxmlError('model-node-not-found')
  const paragraph = runParagraphs.get(id)
  const story = paragraph ? storyOfParagraph(document, paragraph) : undefined
  if (
    !(story && EDITABLE_STORY_KINDS.has(story.kind)) ||
    (requireText &&
      run.textRanges.length + run.textBreaks.length + run.textTabs.length === 0)
  ) {
    throw new OoxmlError('model-node-not-editable')
  }
  return run
}

function requireMainParagraph(document: OoxmlDocument, id: string) {
  const paragraph = document.paragraphAnchors.get(id)
  if (!paragraph) throw new OoxmlError('model-node-not-found')
  if (storyOfParagraph(document, paragraph)?.kind !== 'document') {
    throw new OoxmlError('model-node-not-editable')
  }
  return paragraph
}

function requireEditableParagraph(document: OoxmlDocument, id: string) {
  const paragraph = document.paragraphAnchors.get(id)
  if (!paragraph) throw new OoxmlError('model-node-not-found')
  const story = storyOfParagraph(document, paragraph)
  if (!(story && EDITABLE_STORY_KINDS.has(story.kind))) {
    throw new OoxmlError('model-node-not-editable')
  }
  return paragraph
}

export function runEmphasisFields(
  operation: Extract<DocumentEditOperation, { type: 'set_run_emphasis' }>,
): RunEmphasis {
  return {
    ...(operation.bold !== undefined ? { bold: operation.bold } : {}),
    ...(operation.italic !== undefined ? { italic: operation.italic } : {}),
    ...(operation.underline !== undefined
      ? { underline: operation.underline }
      : {}),
    ...(operation.fontFamily !== undefined
      ? { fontFamily: operation.fontFamily }
      : {}),
    ...(operation.fontSize !== undefined
      ? { fontSize: operation.fontSize }
      : {}),
    ...(operation.colour !== undefined ? { colour: operation.colour } : {}),
    ...(operation.highlight !== undefined
      ? { highlight: operation.highlight }
      : {}),
    ...(operation.strikethrough !== undefined
      ? { strikethrough: operation.strikethrough }
      : {}),
    ...(operation.vertAlign !== undefined
      ? { vertAlign: operation.vertAlign }
      : {}),
    ...(operation.smallCaps !== undefined
      ? { smallCaps: operation.smallCaps }
      : {}),
  }
}

export function trackedRunIdOf(
  operation: PlannedOperation,
  lineage: LineageRecorder,
): string | null {
  if (
    operation.type !== 'replace_run_text' &&
    operation.type !== 'set_run_style' &&
    operation.type !== 'set_run_emphasis'
  )
    return null
  if (!operation.run) return null
  const { wire } = operation.run
  return lineage.runOrigins.get(wire)?.[0]?.fromRunId ?? wire.id
}
