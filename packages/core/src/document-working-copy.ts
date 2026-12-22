import type {
  ChangeDecision,
  CommentEdit,
  DocumentEditOperation,
  DocumentModelWire,
  TrackedEdits,
} from '@scribo/contracts'
import {
  applyDocumentEdits,
  canonicaliseParagraphIdentities,
  dropLostComments,
  fillMissingIds,
  isParagraphId,
  parseDocx,
  serialiseDocx,
  serialiseDocxWithCommentEdit,
  type OoxmlDocument,
} from '@scribo/ooxml'

import { applyChangeDecision } from './change-decision'
import { editableParagraphs } from './document-model-text'

/** Edits that belong together, applied after the batches before them. */
export type EditBatch =
  readonly DocumentEditOperation[] | TrackedEdits | ChangeDecision | CommentEdit

/** A document with edits applied to it that have not been saved. */
export type WorkingCopy = {
  readonly bytes: Uint8Array
  readonly model: DocumentModelWire
  /** What to apply to the saved document, in order, to arrive here. */
  readonly batches: readonly EditBatch[]
}

export async function openWorkingCopy(bytes: Uint8Array): Promise<WorkingCopy> {
  const { model } = await parseDocx(bytes)
  return { bytes, model, batches: [] }
}

/** An id that is only a position names another paragraph after an edit. */
export function hasLastingIds(model: DocumentModelWire) {
  const seen = new Set<string>()
  return editableParagraphs(model).every(({ sourceParaId }) => {
    if (!isParagraphId(sourceParaId) || seen.has(sourceParaId)) return false
    seen.add(sourceParaId)
    return true
  })
}

/** True if there were paragraphs or table rows without a lasting id. */
function giveLastingIds(document: OoxmlDocument) {
  const lasting = hasLastingIds(document.model)
  if (!lasting) canonicaliseParagraphIdentities(document)
  return fillMissingIds(document) || !lasting
}

/** Every paragraph is left with an id that later edits will not move. */
export async function applyEditBatch(bytes: Uint8Array, batch: EditBatch) {
  const document = await parseDocx(bytes)
  const dropLost = dropLostComments(document)
  if ('decision' in batch || 'comment' in batch) {
    let lasting = document
    if (giveLastingIds(document)) {
      lasting = await parseDocx(await serialiseDocx(document))
    }
    return 'decision' in batch
      ? dropLost(await applyChangeDecision(lasting, batch))
      : serialiseDocxWithCommentEdit(lasting, batch)
  }
  if ('tracked' in batch) {
    applyDocumentEdits(document, batch.operations, batch.tracked)
  } else if (batch.length > 0) applyDocumentEdits(document, batch)
  giveLastingIds(document)
  return dropLost(await serialiseDocx(document))
}

/** Applies one more batch. The copy it started from stays as it was. */
export async function editWorkingCopy(
  copy: WorkingCopy,
  batch: EditBatch,
): Promise<WorkingCopy> {
  const bytes = await applyEditBatch(copy.bytes, batch)
  const { model } = await parseDocx(bytes)
  return { bytes, model, batches: [...copy.batches, batch] }
}
