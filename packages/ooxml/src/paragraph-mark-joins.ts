import { OoxmlError, type OoxmlDocument, type TrackedChangeNode } from './model'
import { requireEditablePart } from './model-edit-overlay'
import {
  applyFragmentReplacements,
  parseXmlElements,
  setOverlayReplacement,
  type OverlayReplacement,
  type XmlOverlay,
} from './parts/overlay'
import { childrenByParent, isWord, type XmlElement } from './parts/xml-elements'

/** Markup that may sit between two paragraphs without separating them. */
const RANGE_MARKERS = new Set([
  'bookmarkStart',
  'bookmarkEnd',
  'commentRangeStart',
  'commentRangeEnd',
  'moveFromRangeStart',
  'moveFromRangeEnd',
  'moveToRangeStart',
  'moveToRangeEnd',
  'permStart',
  'permEnd',
  'proofErr',
])

type Shell = {
  paragraph: XmlElement
  properties: XmlElement | undefined
  /** End of the start tag and paragraph properties, where content begins. */
  headEnd: number
}

export type ParagraphJoin = {
  partName: string
  /** Paragraphs whose deleted mark is accepted, in order. */
  joined: Array<Shell & { mark: TrackedChangeNode }>
  /** The paragraph whose mark survives, and with it its properties. */
  survivor: Shell
}

/**
 * Plans the joins for accepted deletions of paragraph marks whose paragraph
 * still has content. A mark with no paragraph directly after it, or one that
 * also ends a section, is left out: accepting it only drops the revision.
 */
export function planParagraphJoins(
  document: OoxmlDocument,
  accepted: readonly TrackedChangeNode[],
): ParagraphJoin[] {
  const marksByPart = new Map<string, Map<number, TrackedChangeNode>>()
  const removedByPart = new Map<string, Set<number>>()
  for (const change of accepted) {
    if (change.joinParagraphRange) {
      const marks = marksByPart.get(change.partName) ?? new Map()
      marks.set(change.joinParagraphRange.start, change)
      marksByPart.set(change.partName, marks)
    } else if (change.paragraphMarkRange) {
      const removed = removedByPart.get(change.partName) ?? new Set()
      removed.add(change.paragraphMarkRange.start)
      removedByPart.set(change.partName, removed)
    }
  }
  return [...marksByPart].flatMap(([partName, marks]) =>
    planPart(
      partName,
      requireEditablePart(document, partName).overlay.source,
      marks,
      removedByPart.get(partName) ?? new Set(),
    ),
  )
}

function planPart(
  partName: string,
  source: string,
  marks: ReadonlyMap<number, TrackedChangeNode>,
  removed: ReadonlySet<number>,
): ParagraphJoin[] {
  const elements = parseXmlElements(source)
  const children = childrenByParent(elements)
  const shell = (paragraph: XmlElement): Shell => {
    const properties = children
      .get(paragraph)
      ?.find((element) => isWord(element, 'pPr'))
    return {
      paragraph,
      properties,
      headEnd: properties?.end ?? paragraph.startTagEnd,
    }
  }
  const endsSection = (item: Shell) =>
    item.properties !== undefined &&
    (children.get(item.properties) ?? []).some((element) =>
      isWord(element, 'sectPr'),
    )
  const paragraphAfter = (paragraph: XmlElement) => {
    const siblings = (paragraph.parent && children.get(paragraph.parent)) ?? []
    for (const next of siblings.slice(siblings.indexOf(paragraph) + 1)) {
      if (isWord(next, 'p')) {
        if (!removed.has(next.start)) return next
      } else if (
        !RANGE_MARKERS.has(next.localName) ||
        !isWord(next, next.localName)
      ) {
        return undefined
      }
    }
    return undefined
  }

  const joins: ParagraphJoin[] = []
  const visited = new Set<number>()
  for (const element of elements) {
    if (!isWord(element, 'p') || visited.has(element.start)) continue
    const joined: ParagraphJoin['joined'] = []
    let current = shell(element)
    for (;;) {
      const mark = marks.get(current.paragraph.start)
      const next =
        mark && !endsSection(current)
          ? paragraphAfter(current.paragraph)
          : undefined
      if (!mark || !next) break
      visited.add(current.paragraph.start)
      joined.push({ ...current, mark })
      current = shell(next)
    }
    if (joined.length > 0) joins.push({ partName, joined, survivor: current })
  }
  return joins
}

/** Changes inside the properties that disappear with an accepted mark. */
export function changesDroppedByJoins(
  document: OoxmlDocument,
  joins: readonly ParagraphJoin[],
): TrackedChangeNode[] {
  return joins.flatMap((join) =>
    join.joined.flatMap(({ mark, properties }) =>
      [...document.trackedChanges.values()].filter(
        (change) =>
          change !== mark &&
          change.partName === join.partName &&
          properties !== undefined &&
          change.range.start >= properties.start &&
          change.range.end <= properties.end,
      ),
    ),
  )
}

/**
 * Joins the text in place. The first paragraph takes the survivor's start tag
 * and properties, and the boundaries between them are removed, so other
 * replacements inside the paragraphs still apply. Runs after every other
 * decision so that those made in the survivor's properties move with them.
 */
export function applyParagraphJoins(
  document: OoxmlDocument,
  joins: readonly ParagraphJoin[],
) {
  for (const { partName, joined, survivor } of joins) {
    const part = requireEditablePart(document, partName)
    const { overlay } = part
    const first = joined[0]
    if (!first) continue
    const start = survivor.paragraph.start
    const value = applyFragmentReplacements(
      overlay.source.slice(start, survivor.headEnd),
      takeReplacements(overlay, start, survivor.headEnd).map((item) => ({
        ...item,
        start: item.start - start,
        end: item.end - start,
      })),
    )
    if (value === undefined) throw invalidDecision()

    const cut = (from: number, to: number, text = '') => {
      takeReplacements(overlay, from, to)
      setOverlayReplacement(overlay, `paragraph-join:${String(from)}`, {
        start: from,
        end: to,
        value: text,
      })
    }
    const selfClosing = survivor.paragraph.selfClosing
    cut(
      first.paragraph.start,
      first.headEnd,
      selfClosing ? value.replace(/\/\s*>$/u, '>') : value,
    )
    joined.forEach((item, index) => {
      const next = joined[index + 1] ?? survivor
      const keepsEndTag = next === survivor && selfClosing
      if (!keepsEndTag) cut(item.paragraph.endTagStart, item.paragraph.end)
      cut(next.paragraph.start, next.headEnd)
    })
    for (const change of document.trackedChanges.values()) {
      if (
        change.partName === partName &&
        change.range.start >= start &&
        change.range.end <= survivor.headEnd
      ) {
        change.relocated = true
      }
    }
    part.dirty = true
  }
}

/**
 * Takes the pending decisions inside a range that is about to be replaced.
 * Any other pending edit there would be lost, so the decision is refused.
 */
function takeReplacements(
  overlay: XmlOverlay,
  start: number,
  end: number,
): OverlayReplacement[] {
  const taken: OverlayReplacement[] = []
  for (const [key, item] of overlay.replacements) {
    const insertsProperties =
      item.start === end && /^<(?:[^\s:>]+:)?pPr\b/u.test(item.value)
    if (!insertsProperties && (item.start >= end || item.end <= start)) continue
    if (
      !key.startsWith('tracked-change:') ||
      item.start < start ||
      item.end > end
    ) {
      throw invalidDecision()
    }
    taken.push(item)
    overlay.replacements.delete(key)
  }
  return taken
}

function invalidDecision() {
  return new OoxmlError('invalid-tracked-change-decision')
}
