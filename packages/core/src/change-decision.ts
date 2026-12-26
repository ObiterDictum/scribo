import type { ChangeDecision, DocumentChangeWire } from '@scribo/contracts'
import {
  applyDocumentEdits,
  bareParagraphIds,
  decideTrackedChanges,
  movesAsEdits,
  OoxmlError,
  parseDocx,
  serialiseDocx,
  tableParagraphIds,
  type OoxmlDocument,
} from '@scribo/ooxml'

function takesContent(
  change: DocumentChangeWire,
  decision: ChangeDecision['decision'],
) {
  if (change.kind === 'property') return false
  const added =
    change.kind === 'insert' ||
    (change.kind === 'move' && change.direction === 'to')
  return added === (decision === 'reject')
}

/** A paragraph that a decision took everything from goes with it. */
function removeEmptied(document: OoxmlDocument, touched: ReadonlySet<string>) {
  if (touched.size === 0) return
  const inTables = tableParagraphIds(document)
  const bare = bareParagraphIds(document)
  for (const story of document.model.stories) {
    const emptied = story.paragraphs.filter(
      ({ id }) => touched.has(id) && bare.has(id),
    )
    for (const paragraph of emptied) {
      if (
        inTables.has(paragraph.id) ||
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
  const elsewhere = new Set(
    document.model.changeSubjects?.map(({ changeId }) => changeId),
  )
  const touched = new Set(
    document.model.changes
      .filter(
        (change) =>
          ids.has(change.id) &&
          takesContent(change, decision) &&
          !elsewhere.has(change.id) &&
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
