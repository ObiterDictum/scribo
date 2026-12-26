import type { OoxmlDocument, TrackedChangeNode } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { paragraphShell } from './paragraph-mark-joins'
import { parseXmlElements } from './parts/overlay'
import { childrenByParent, isWord } from './parts/xml-elements'

function isTakenOut(document: OoxmlDocument, change: TrackedChangeNode) {
  if (change.absorbed) return change.absorbed === 'accept'
  const { overlay } = requireEditablePart(document, change.partName)
  return (
    overlay.replacements.get(`tracked-change:${change.wire.id}`)?.value === ''
  )
}

export function joinWhereWordsAreUndecided(
  document: OoxmlDocument,
  accepted: readonly TrackedChangeNode[],
) {
  const chosen = new Set(accepted)
  const marksByPart = new Map<string, TrackedChangeNode[]>()
  for (const mark of accepted) {
    if (!mark.paragraphMarkRange) continue
    const marks = marksByPart.get(mark.partName) ?? []
    marks.push(mark)
    marksByPart.set(mark.partName, marks)
  }
  for (const [partName, marks] of marksByPart) {
    const undecided = [...document.trackedChanges.values()].filter(
      (change) =>
        change.partName === partName &&
        !chosen.has(change) &&
        !isTakenOut(document, change),
    )
    if (undecided.length === 0) continue
    const elements = parseXmlElements(
      requireEditablePart(document, partName).overlay.source,
    )
    const children = childrenByParent(elements)
    const contentStarts = new Map(
      elements
        .filter((element) => isWord(element, 'p'))
        .map((element) => [
          element.start,
          paragraphShell(children, element).headEnd,
        ]),
    )
    for (const mark of marks) {
      const range = mark.paragraphMarkRange
      const contentStart = range && contentStarts.get(range.start)
      if (
        !range ||
        contentStart === undefined ||
        !undecided.some(
          (change) =>
            change.range.start >= contentStart && change.range.end <= range.end,
        )
      )
        continue
      mark.joinParagraphRange = range
      delete mark.paragraphMarkRange
    }
  }
}
