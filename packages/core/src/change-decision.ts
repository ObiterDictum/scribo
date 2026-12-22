import type { ChangeDecision } from '@scribo/contracts'
import {
  applyDocumentEdits,
  decideTrackedChanges,
  movesAsEdits,
  OoxmlError,
  parseDocx,
  serialiseDocx,
  type OoxmlDocument,
} from '@scribo/ooxml'

import { storyTableCellIds } from './document-page-tables'

/** A paragraph that a decision took all the words from goes with them. */
function removeEmptied(document: OoxmlDocument, touched: ReadonlySet<string>) {
  for (const story of document.model.stories) {
    const cells = storyTableCellIds(story)
    const emptied = story.paragraphs.filter(
      ({ id, runs }) => touched.has(id) && runs.length === 0,
    )
    for (const paragraph of emptied) {
      if (
        cells.has(paragraph.id) ||
        story.paragraphs.length < 2 ||
        document.model.changes.some(
          (change) => change.paragraphId === paragraph.id,
        )
      )
        continue
      try {
        applyDocumentEdits(document, [
          { type: 'delete_paragraph', paragraphId: paragraph.id },
        ])
      } catch (error) {
        // It holds something else, such as a section break, and has to stay.
        if (!(error instanceof OoxmlError)) throw error
      }
    }
  }
}

/** Accepts or rejects changes. The paragraphs need ids that will last. */
export async function applyChangeDecision(
  saved: OoxmlDocument,
  { decision, changeIds: chosen }: ChangeDecision,
) {
  let document = saved
  let changeIds = chosen
  const asked = new Set(chosen)
  if (
    saved.model.changes.some(
      ({ id, undecidable }) =>
        asked.has(id) && undecidable === 'unsupported-move',
    )
  ) {
    changeIds = movesAsEdits(saved, chosen).changeIds
    document = await parseDocx(await serialiseDocx(saved))
  }
  const ids = new Set(changeIds)
  const touched = new Set(
    document.model.changes
      .filter(
        (change) =>
          ids.has(change.id) &&
          change.kind !== 'property' &&
          change.paragraphId,
      )
      .map((change) => change.paragraphId ?? ''),
  )
  const { joinedParagraphIds } = decideTrackedChanges(
    document,
    changeIds,
    decision,
  )
  // A paragraph that took in another is one that was there before.
  for (const id of joinedParagraphIds) touched.delete(id)
  const decided = await parseDocx(await serialiseDocx(document))
  removeEmptied(decided, touched)
  return serialiseDocx(decided)
}
