import {
  TRACKED_DECISION_MAX_IDS,
  type DocumentModelWire,
} from '@scribo/contracts'
import {
  acceptCellsAndFormatting,
  OoxmlError,
  parseDocx,
  serialiseDocx,
} from '@scribo/ooxml'

import { decidableChanges, reviewItems, sameChanges } from './change-review'
import {
  keptParagraph,
  paragraphAfterStage,
  type InsertionDraft,
} from './document-insertions'
import { applyEditBatch, type EditBatch } from './document-working-copy'

/** How a document reads with its tracked changes accepted. Only to look at. */
export type CleanCopy = {
  readonly model: DocumentModelWire
  /** The document as it is, with what has been typed. */
  readonly before: DocumentModelWire
  readonly hidden: number
  /** Changes that could not be worked out, and are marked as they were. */
  readonly stillShown: number
}

type Copy = { bytes: Uint8Array; model: DocumentModelWire }

/** Accepts what it can, leaving out only the changes that are refused. */
async function accept(copy: Copy, changeIds: readonly string[]): Promise<Copy> {
  if (changeIds.length === 0) return copy
  if (changeIds.length <= TRACKED_DECISION_MAX_IDS) {
    try {
      const bytes = await applyEditBatch(copy.bytes, {
        decision: 'accept',
        changeIds: [...changeIds],
      })
      return { bytes, model: (await parseDocx(bytes)).model }
    } catch (error) {
      if (!(error instanceof OoxmlError)) throw error
      if (changeIds.length === 1) return copy
    }
  }
  // Later changes first, so that each part leaves the ones before it alone.
  const half = Math.ceil(changeIds.length / 2)
  const later = await accept(copy, changeIds.slice(half))
  return accept(
    later,
    sameChanges(copy.model, later.model, changeIds.slice(0, half)),
  )
}

function changesOnPage(model: DocumentModelWire) {
  const filled = new Set(
    model.stories
      .flatMap((story) => story.paragraphs)
      .filter(({ runs }) => runs.length > 0)
      .map(({ id }) => id),
  )
  // An empty last paragraph has to stay, and there is nothing in it to see.
  return reviewItems(model).filter(
    ({ text, paragraphId, subject }) =>
      text !== '' || subject === 'table-row' || filled.has(paragraphId ?? ''),
  ).length
}

/**
 * Works out how a document reads with every tracked change accepted, including
 * those in `typed`. The bytes given are left as they were.
 */
export async function cleanCopy(
  saved: Uint8Array,
  typed: EditBatch,
): Promise<CleanCopy> {
  const bytes = await applyEditBatch(saved, typed)
  const document = await parseDocx(bytes)
  const before = document.model
  const cells = acceptCellsAndFormatting(document)
  let copy: Copy = { bytes, model: before }
  if (cells.changed) {
    const without = await serialiseDocx(document)
    copy = { bytes: without, model: (await parseDocx(without)).model }
  }
  // A deletion inside somebody else's addition is only found once that is in.
  for (;;) {
    const next = await accept(copy, decidableChanges(copy.model, 'accept'))
    if (next === copy) break
    copy = next
  }
  const mergedCells = (copy.model.undecidableChanges ?? []).filter(
    ({ elementName }) => elementName === 'cellMerge',
  ).length
  const all = reviewItems(before).length + cells.deletedCells + mergedCells
  const stillShown = changesOnPage(copy.model) + mergedCells
  return {
    model: copy.model,
    before,
    hidden: Math.max(0, all - stillShown),
    stillShown,
  }
}

/** Where a paragraph is in the clean copy, or the one now in its place. */
export function paragraphInCleanCopy(
  draft: InsertionDraft,
  { before, model }: CleanCopy,
  paragraphId: string,
) {
  return keptParagraph(
    before,
    model,
    paragraphAfterStage(draft, before, { paragraphId, offset: 0 }),
  )
}
