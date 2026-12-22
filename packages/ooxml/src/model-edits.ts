import { documentEditOperationsSchema } from '@scribo/contracts'
import { carryComments } from './comment-carry'
import { OoxmlError, type ParagraphAnchor } from './model'
import {
  dropTrackedChanges,
  recordTrackedChanges,
  type LineageRecorder,
} from './document-lineage'
import { planOperation, trackedRunIdOf } from './model-edit-plan'
import {
  validatePlannedOperations,
  validateTrackedOperations,
} from './model-edit-validation'
import { applyPlannedOperation, newEditApplyState } from './model-edit-apply'
import {
  applyRunEmphasisRanges,
  applyTrackedRunEmphasisRanges,
} from './model-run-emphasis'
import { rememberEdits } from './paragraph-ids'
import { openTypedRuns } from './typed-runs'
import {
  createTrackedEditWriter,
  type TrackedEditContext,
} from './tracked-edits'

export type { TrackedEditContext } from './tracked-edits'

export function applyDocumentEdits(
  document: import('./model').OoxmlDocument,
  operations: readonly import('@scribo/contracts').DocumentEditOperation[],
  tracking?: TrackedEditContext,
  lineage?: LineageRecorder,
) {
  const parsed = documentEditOperationsSchema.safeParse(operations)
  if (!parsed.success) throw new OoxmlError('invalid-document-edit')
  rememberEdits(document, parsed.data)
  // Reading the document again would lose track of where its runs came from.
  const edits = lineage ? parsed.data : openTypedRuns(document, parsed.data)

  const mainStory = document.model.stories.find(
    (story) => story.kind === 'document',
  )
  if (!mainStory) throw new OoxmlError('model-node-not-editable')
  const mainPart = document.sourceParts.get(mainStory.partName)
  if (!mainPart?.overlay || mainPart.kind !== 'xml') {
    throw new OoxmlError('model-node-not-editable')
  }

  const styleIds = new Set(document.model.styles.map(({ styleId }) => styleId))
  const numberingIds = new Set(
    document.model.numbering.map(({ numberingId }) => numberingId),
  )
  const runParagraphs = new Map(
    [...document.paragraphAnchors.values()].flatMap((paragraph) =>
      paragraph.runs.map((run) => [run.wire.id, paragraph] as const),
    ),
  )
  const planned = edits.map((operation) =>
    planOperation(document, runParagraphs, operation, styleIds, numberingIds),
  )
  const deletedIds = validatePlannedOperations(
    document,
    planned,
    tracking !== undefined,
  )
  if (tracking) validateTrackedOperations(document, planned, deletedIds)
  const trackedWriter = tracking
    ? createTrackedEditWriter(document, tracking)
    : undefined

  const state = newEditApplyState()
  for (const [operationIndex, operation] of planned.entries()) {
    const paragraph = 'paragraph' in operation ? operation.paragraph : undefined
    applyPlannedOperation(
      { document, mainStory, trackedWriter, lineage, deletedIds, state },
      operation,
      operationIndex,
    )

    if (trackedWriter && lineage) {
      const created = trackedWriter.takeChanges()
      if (created.length > 0) {
        recordTrackedChanges(lineage, created, {
          operationIndex,
          fromParagraphId: paragraph?.wire.id ?? null,
          fromRunId: trackedRunIdOf(operation),
        })
      }
      dropTrackedChanges(lineage, trackedWriter.takeConsumedChanges())
    }
  }

  for (const [paragraph, ranges] of state.rangeEmphasis) {
    applyRunEmphasisRanges(document, paragraph, ranges, lineage)
  }
  if (!tracking) {
    const removed = new Map<string, ParagraphAnchor['paragraphRange'][]>()
    for (const operation of planned) {
      if (operation.type !== 'delete_paragraph') continue
      const { partName, paragraphRange } = operation.paragraph
      removed.set(partName, [...(removed.get(partName) ?? []), paragraphRange])
    }
    for (const [partName, ranges] of removed)
      carryComments(document, partName, ranges)
  }
  if (trackedWriter) {
    for (const [paragraph, entry] of state.trackedRangeEmphasis) {
      applyTrackedRunEmphasisRanges(
        document,
        paragraph,
        entry.ranges,
        trackedWriter,
        lineage,
      )
      if (lineage) {
        const created = trackedWriter.takeChanges()
        if (created.length > 0) {
          recordTrackedChanges(lineage, created, {
            operationIndex: entry.operationIndex,
            fromParagraphId: paragraph.wire.id,
            fromRunId: null,
          })
        }
        dropTrackedChanges(lineage, trackedWriter.takeConsumedChanges())
      }
    }
    trackedWriter.finishInsertions((operationIndex) => {
      const created = trackedWriter.takeChanges()
      if (!lineage || created.length === 0) return
      recordTrackedChanges(lineage, created, {
        operationIndex,
        fromParagraphId: null,
        fromRunId: null,
      })
    })
  }
}
