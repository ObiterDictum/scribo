import {
  OoxmlError,
  type OoxmlDocument,
  type ParagraphAnchor,
  type TrackedChangeNode,
} from './model'
import { requireEditablePart } from './model-edit-overlay'
import {
  applyFragmentReplacements,
  parseXmlElements,
  setOverlayReplacement,
  type OverlayReplacement,
  type XmlOverlay,
} from './parts/overlay'
import {
  childrenByParent,
  isWord,
  nearestWordAncestor,
  type XmlElement,
} from './parts/xml-elements'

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

export type Shell = {
  paragraph: XmlElement
  properties: XmlElement | undefined
  /** End of the start tag and paragraph properties, where content begins. */
  headEnd: number
  endsSection: boolean
}

export type ParagraphJoin = {
  partName: string
  /** Paragraphs whose deleted mark is accepted, in order. */
  joined: Array<Shell & { mark: TrackedChangeNode }>
  /** The paragraph whose mark survives, and usually its properties. */
  survivor: Shell
  /** The paragraph whose properties and identity the joined one takes. */
  keeper: Shell
  breakMarks?: { kept: TrackedChangeNode[]; dropped: TrackedChangeNode[] }
}

/**
 * Plans the joins for accepted deletions of paragraph marks whose paragraph
 * still has content.
 */
export function planParagraphJoins(
  document: OoxmlDocument,
  accepted: readonly TrackedChangeNode[],
  removals: readonly { partName: string; start: number }[],
): ParagraphJoin[] {
  const marksByPart = new Map<string, Map<number, TrackedChangeNode>>()
  const removedByPart = new Map<string, Set<number>>()
  for (const { partName, start } of removals) {
    const removed = removedByPart.get(partName) ?? new Set()
    removed.add(start)
    removedByPart.set(partName, removed)
  }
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

/**
 * Plans the joins that take back added paragraph marks. A paragraph with
 * nothing left in it gives way to the one it is joined to.
 */
export function planReturnedJoins(
  document: OoxmlDocument,
  rejected: readonly TrackedChangeNode[],
  removed: readonly { partName: string; start: number }[],
): ParagraphJoin[] {
  const marksByPart = new Map<string, Map<number, TrackedChangeNode>>()
  for (const change of rejected) {
    if (!change.insertedMarkRange) continue
    const marks = marksByPart.get(change.partName) ?? new Map()
    marks.set(change.insertedMarkRange.start, change)
    marksByPart.set(change.partName, marks)
  }
  return [...marksByPart].flatMap(([partName, marks]) => {
    const { source } = requireEditablePart(document, partName).overlay
    const elements = parseXmlElements(source)
    const taken = rejected.filter(
      (change) =>
        change.partName === partName &&
        (change.wire.elementName === 'ins' ||
          change.wire.elementName === 'moveTo'),
    )
    const filled = new Set(
      elements.flatMap((element) => {
        const paragraph = nearestWordAncestor(element, 'p')
        const content =
          element.localName === 'oMath' ||
          (element.parent &&
            isWord(element.parent, 'r') &&
            !isWord(element, 'rPr') &&
            !isWord(element, 'commentReference'))
        return content &&
          paragraph &&
          !taken.some(
            ({ range }) =>
              range.start <= element.start && range.end >= element.end,
          )
          ? [paragraph.start]
          : []
      }),
    )
    const gone = new Set(
      removed
        .filter((item) => item.partName === partName)
        .map(({ start }) => start),
    )
    for (const start of gone) marks.delete(start)
    return planPart(partName, source, marks, gone, elements).map((join) => {
      const { survivor, joined } = join
      if (filled.has(survivor.paragraph.start) || survivor.endsSection)
        return join
      const keeper = [...joined]
        .reverse()
        .find(({ paragraph }) => filled.has(paragraph.start))
      return keeper
        ? {
            ...join,
            keeper,
            breakMarks: {
              kept: undecidedMarksOn(document, partName, survivor, rejected),
              dropped: undecidedMarksOn(document, partName, keeper, rejected),
            },
          }
        : join
    })
  })
}

function undecidedMarksOn(
  document: OoxmlDocument,
  partName: string,
  { properties }: Shell,
  decided: readonly TrackedChangeNode[],
) {
  const { overlay } = requireEditablePart(document, partName)
  return [...document.trackedChanges.values()].filter(
    (change) =>
      change.partName === partName &&
      properties !== undefined &&
      change.range.start >= properties.start &&
      change.range.end <= properties.end &&
      change.wire.kind !== 'property' &&
      !change.subject &&
      !decided.includes(change) &&
      !overlay.replacements.has(`tracked-change:${change.wire.id}`),
  )
}

/** Whether a paragraph has another directly after it, which it could join. */
export function followingParagraph(source: string, anchor: ParagraphAnchor) {
  const elements = parseXmlElements(source)
  const paragraph = elements.find(
    (element) =>
      isWord(element, 'p') && element.start === anchor.paragraphRange.start,
  )
  return (
    paragraph && nextParagraph(childrenByParent(elements), paragraph, new Set())
  )
}

/** Whether a paragraph can go without leaving a place that needs one. */
export function canGoWhole(source: string, anchor: ParagraphAnchor) {
  const elements = parseXmlElements(source)
  const children = childrenByParent(elements)
  const paragraph = elements.find(
    (element) =>
      isWord(element, 'p') && element.start === anchor.paragraphRange.start,
  )
  if (!paragraph || paragraphShell(children, paragraph).endsSection)
    return false
  const siblings = (paragraph.parent && children.get(paragraph.parent)) ?? []
  const next = siblings
    .slice(siblings.indexOf(paragraph) + 1)
    .find(
      (element) =>
        !isWord(element, element.localName) ||
        !RANGE_MARKERS.has(element.localName),
    )
  return !!next && (isWord(next, 'p') || isWord(next, 'tbl'))
}

/** The parts of a paragraph that a join takes apart. */
export function paragraphShell(
  children: ReturnType<typeof childrenByParent>,
  paragraph: XmlElement,
): Shell {
  const properties = children
    .get(paragraph)
    ?.find((element) => isWord(element, 'pPr'))
  return {
    paragraph,
    properties,
    headEnd: properties?.end ?? paragraph.startTagEnd,
    endsSection:
      properties !== undefined &&
      (children.get(properties) ?? []).some((element) =>
        isWord(element, 'sectPr'),
      ),
  }
}

/** The paragraph directly before another, which it could be joined onto. */
export function precedingParagraph(
  children: ReturnType<typeof childrenByParent>,
  paragraph: XmlElement,
) {
  const siblings = (paragraph.parent && children.get(paragraph.parent)) ?? []
  return siblings
    .slice(0, siblings.indexOf(paragraph))
    .reverse()
    .find(
      (element) =>
        (isWord(element, 'p') &&
          nextParagraph(children, element, new Set()) === paragraph) ||
        !isWord(element, element.localName) ||
        !RANGE_MARKERS.has(element.localName),
    )
}

const positions = new WeakMap<
  readonly XmlElement[],
  ReadonlyMap<XmlElement, number>
>()

function positionIn(siblings: readonly XmlElement[], element: XmlElement) {
  let known = positions.get(siblings)
  if (!known) {
    known = new Map(siblings.map((sibling, index) => [sibling, index]))
    positions.set(siblings, known)
  }
  return known.get(element) ?? -1
}

export function nextBlock(
  children: ReturnType<typeof childrenByParent>,
  element: XmlElement,
  removed: ReadonlySet<number>,
) {
  const siblings = (element.parent && children.get(element.parent)) ?? []
  for (
    let index = positionIn(siblings, element) + 1;
    index < siblings.length;
    index += 1
  ) {
    const next = siblings[index]
    if (!next || removed.has(next.start)) continue
    if (isWord(next, next.localName) && RANGE_MARKERS.has(next.localName))
      continue
    return next
  }
  return undefined
}

/** The paragraph that another runs into when its mark is deleted. */
export function nextParagraph(
  children: ReturnType<typeof childrenByParent>,
  paragraph: XmlElement,
  removed: ReadonlySet<number>,
) {
  const next = nextBlock(children, paragraph, removed)
  return next && isWord(next, 'p') ? next : undefined
}

function planPart(
  partName: string,
  source: string,
  marks: ReadonlyMap<number, TrackedChangeNode>,
  removed: ReadonlySet<number>,
  elements = parseXmlElements(source),
): ParagraphJoin[] {
  const children = childrenByParent(elements)
  const joins: ParagraphJoin[] = []
  const visited = new Set<number>()
  for (const element of elements) {
    if (!isWord(element, 'p') || visited.has(element.start)) continue
    const joined: ParagraphJoin['joined'] = []
    let current = paragraphShell(children, element)
    for (;;) {
      const mark = marks.get(current.paragraph.start)
      const next =
        mark && !current.endsSection
          ? nextParagraph(children, current.paragraph, removed)
          : undefined
      if (!mark || !next) break
      visited.add(current.paragraph.start)
      joined.push({ ...current, mark })
      current = paragraphShell(children, next)
    }
    if (joined.length > 0)
      joins.push({ partName, joined, survivor: current, keeper: current })
  }
  return joins
}

/** Changes inside the properties that disappear with an accepted mark. */
export function changesDroppedByJoins(
  document: OoxmlDocument,
  joins: readonly ParagraphJoin[],
): TrackedChangeNode[] {
  const marks = new Set(
    joins.flatMap(({ joined }) => joined.map(({ mark }) => mark)),
  )
  return joins.flatMap((join) => [
    ...(join.breakMarks?.dropped ?? []),
    ...[...join.joined, join.survivor].flatMap(({ paragraph, properties }) =>
      [...document.trackedChanges.values()].filter(
        (change) =>
          paragraph !== join.keeper.paragraph &&
          !marks.has(change) &&
          !join.breakMarks?.kept.includes(change) &&
          change.partName === join.partName &&
          properties !== undefined &&
          change.range.start >= properties.start &&
          change.range.end <= properties.end,
      ),
    ),
  ])
}

/**
 * Joins the text in place. The first paragraph takes the keeper's start tag
 * and properties, and the boundaries between them are removed, so other
 * replacements inside the paragraphs still apply. Runs after every other
 * decision so that those made in the keeper's properties move with them.
 */
export function applyParagraphJoins(
  document: OoxmlDocument,
  joins: readonly (Omit<ParagraphJoin, 'joined'> & { joined: Shell[] })[],
) {
  for (const {
    partName,
    joined,
    survivor,
    keeper,
    breakMarks = { kept: [], dropped: [] },
  } of joins) {
    const part = requireEditablePart(document, partName)
    const { overlay } = part
    const first = joined[0]
    if (!first) continue
    const start = keeper.paragraph.start
    for (const { wire, range } of breakMarks.dropped)
      setOverlayReplacement(overlay, `tracked-change:${wire.id}`, {
        start: range.start,
        end: range.end,
        value: '',
      })
    if (breakMarks.kept.length > 0) {
      const decided = [...document.trackedChanges.values()].find(
        (change) =>
          change.partName === partName &&
          change.insertedMarkRange?.start === start,
      )
      const key = `tracked-change:${decided?.wire.id ?? ''}`
      const place = overlay.replacements.get(key)
      if (!place) throw invalidDecision()
      setOverlayReplacement(overlay, key, {
        ...place,
        value: breakMarks.kept.map((mark) => mark.sourceFragment).join(''),
      })
    }
    const value = applyFragmentReplacements(
      overlay.source.slice(start, keeper.headEnd),
      takeReplacements(overlay, start, keeper.headEnd).map((item) => ({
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
    const { selfClosing } = survivor.paragraph
    cut(
      first.paragraph.start,
      first.headEnd,
      keeper.paragraph.selfClosing ? value.replace(/\/\s*>$/u, '>') : value,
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
        change.range.end <= keeper.headEnd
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
