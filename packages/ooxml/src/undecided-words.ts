import type { OoxmlDocument, TrackedChangeNode } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { paragraphShell } from './paragraph-mark-joins'
import { parseXmlElements } from './parts/overlay'
import { isTrackedChange } from './parts/tracked-change-nodes'
import { childrenByParent, isWord, type XmlElement } from './parts/xml-elements'
import { within, type Range } from './table-removal'
import { decisionRemovesContent } from './tracked-change-replacement'

type RefusedBreaks = (
  accepted: readonly TrackedChangeNode[],
) => ReadonlySet<TrackedChangeNode>

function isTakenOut(document: OoxmlDocument, change: TrackedChangeNode) {
  const { overlay } = requireEditablePart(document, change.partName)
  return (
    change.absorbed !== undefined ||
    overlay.replacements.get(`tracked-change:${change.wire.id}`)?.value === ''
  )
}

function changesInsideKept(
  elements: readonly XmlElement[],
  accepted: readonly TrackedChangeNode[],
): Range[] {
  const kept = new Set(
    accepted.flatMap((change) =>
      decisionRemovesContent(change, 'accept') ? [] : [change.range.start],
    ),
  )
  if (kept.size === 0) return []
  return elements.filter((element) => {
    if (!isTrackedChange(element)) return false
    for (let { parent } = element; parent; parent = parent.parent)
      if (kept.has(parent.start)) return true
    return false
  })
}

export function joinWhereWordsAreUndecided(
  document: OoxmlDocument,
  accepted: readonly TrackedChangeNode[],
  refusedBreaks: RefusedBreaks,
): ReadonlySet<TrackedChangeNode> {
  const chosen = new Set(accepted)
  const revealed = new Map<
    TrackedChangeNode,
    NonNullable<TrackedChangeNode['paragraphMarkRange']>
  >()
  const parts = new Set(
    accepted.flatMap((change) =>
      change.paragraphMarkRange ? [change.partName] : [],
    ),
  )
  for (const partName of parts) {
    const inPart = (change: TrackedChangeNode) => change.partName === partName
    const elements = parseXmlElements(
      requireEditablePart(document, partName).overlay.source,
    )
    const left = [...document.trackedChanges.values()].filter(
      (change) =>
        inPart(change) && !chosen.has(change) && !isTakenOut(document, change),
    )
    const isUnreadable = ({ wire }: TrackedChangeNode) =>
      wire.undecidable === 'missing-property-snapshot'
    const undecided = left.filter((change) => !isUnreadable(change))
    const hidden = [
      ...left.filter(isUnreadable).map(({ range }) => range),
      ...changesInsideKept(elements, accepted.filter(inPart)),
    ]
    if (left.length === 0 && hidden.length === 0) continue
    const children = childrenByParent(elements)
    const paragraphs = new Map(
      elements
        .filter((element) => isWord(element, 'p'))
        .map((element) => [element.start, element]),
    )
    for (const mark of accepted) {
      const range = mark.paragraphMarkRange
      const paragraph = range && inPart(mark) && paragraphs.get(range.start)
      if (!paragraph) continue
      const content = {
        start: paragraphShell(children, paragraph).headEnd,
        end: paragraph.end,
      }
      const isUndecided = undecided.some(({ range }) => within(range, content))
      if (!isUndecided && !hidden.some((item) => within(item, content)))
        continue
      if (!isUndecided) revealed.set(mark, range)
      mark.joinParagraphRange = range
      delete mark.paragraphMarkRange
    }
  }
  const waiting = new Set<TrackedChangeNode>()
  while (waiting.size < revealed.size) {
    const refused = refusedBreaks(
      accepted.filter((change) => !waiting.has(change)),
    )
    const next = [...revealed].filter(([mark]) => refused.has(mark))
    if (next.length === 0 || next.length + waiting.size === accepted.length)
      break
    for (const [mark, range] of next) {
      waiting.add(mark)
      mark.paragraphMarkRange = range
      delete mark.joinParagraphRange
    }
  }
  return waiting
}
