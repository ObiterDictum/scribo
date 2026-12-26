import {
  OoxmlError,
  type OoxmlDocument,
  type ParagraphAnchor,
  type TrackedChangeNode,
} from './model'
import { isBare } from './bare-paragraphs'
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
  /** The paragraph whose mark and properties survive. */
  survivor: Shell
  /** The paragraph whose properties the joined one takes. */
  keeper: Shell
  /** The paragraph whose identity it takes, if not the same. */
  named?: Shell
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

/** Plans the joins that take back added paragraph marks. */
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
    const gone = new Set(
      removed
        .filter((item) => item.partName === partName)
        .map(({ start }) => start),
    )
    const elements = parseXmlElements(source)
    const children = childrenByParent(elements)
    const taken = new Set(
      rejected
        .filter(
          (change) =>
            change.partName === partName &&
            (change.wire.elementName === 'ins' ||
              change.wire.elementName === 'moveTo'),
        )
        .map(({ range }) => range.start),
    )
    const holdsNothing = ({ paragraph }: Shell) =>
      isBare(children, paragraph, ({ start }) => taken.has(start))
    return planPart(partName, source, marks, gone, elements).map((join) => {
      if (!holdsNothing(join.survivor)) return join
      const named = [...join.joined]
        .reverse()
        .find((item) => !holdsNothing(item))
      return named ? { ...join, named } : join
    })
  })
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

const CELL_BLOCKS = ['tr', 'tc', 'p', 'tbl', 'sdt', 'customXml']

/**
 * The paragraph that starts the table directly after this one. When all of a
 * cell's paragraphs go, its last one is where an empty one is put instead.
 */
export function firstCellParagraph(
  children: ReturnType<typeof childrenByParent>,
  paragraph: XmlElement,
  removed: ReadonlySet<number>,
) {
  let place = nextBlock(children, paragraph, removed)
  if (!place || !isWord(place, 'tbl')) return undefined
  for (const name of ['tr', 'tc', 'p']) {
    const blocks: XmlElement[] = (children.get(place) ?? []).filter((element) =>
      CELL_BLOCKS.some((block) => isWord(element, block)),
    )
    place =
      blocks.find(({ start }) => !removed.has(start)) ??
      (name === 'p' ? blocks.at(-1) : undefined)
    if (!place || !isWord(place, name)) return undefined
  }
  return place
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
    if (removed.has(element.start)) continue
    const joined: ParagraphJoin['joined'] = []
    let current = paragraphShell(children, element)
    for (;;) {
      const mark = marks.get(current.paragraph.start)
      const next =
        mark && !current.endsSection
          ? (nextParagraph(children, current.paragraph, removed) ??
            firstCellParagraph(children, current.paragraph, removed))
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
  return joins.flatMap((join) =>
    [...join.joined, join.survivor].flatMap(({ paragraph, properties }) =>
      [...document.trackedChanges.values()].filter(
        (change) =>
          paragraph !== join.keeper.paragraph &&
          !marks.has(change) &&
          change.partName === join.partName &&
          properties !== undefined &&
          change.range.start >= properties.start &&
          change.range.end <= properties.end,
      ),
    ),
  )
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
  for (const { partName, joined: all, survivor, keeper, named } of joins) {
    const joined = all.filter((item) => isBeside(item, survivor))
    const part = requireEditablePart(document, partName)
    const { overlay } = part
    const first = joined[0]
    if (!first) continue
    const start = keeper.paragraph.start
    const value = applyFragmentReplacements(
      overlay.source.slice(start, keeper.headEnd),
      takeReplacements(overlay, start, keeper.headEnd).map((item) => ({
        ...item,
        start: item.start - start,
        end: item.end - start,
      })),
    )
    if (value === undefined) throw invalidDecision()
    const open = named
      ? overlay.source.slice(named.paragraph.start, named.paragraph.startTagEnd)
      : undefined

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
      open
        ? open + value.slice(keeper.paragraph.startTagEnd - start)
        : keeper.paragraph.selfClosing
          ? value.replace(/\/\s*>$/u, '>')
          : value,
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

const DECIDED = ['tracked-change:', 'move-marker:', 'comment-carry:']

const isBeside = (item: Shell, survivor: Shell) =>
  item.paragraph.parent === survivor.paragraph.parent

/**
 * Moves what is left of the paragraphs before a table into its first cell.
 * Runs last, so that everything decided in them moves too.
 */
export function applyCellJoins(
  document: OoxmlDocument,
  joins: readonly ParagraphJoin[],
) {
  for (const { partName, joined, survivor } of joins) {
    const outside = joined.filter((item) => !isBeside(item, survivor))
    if (outside.length === 0) continue
    const part = requireEditablePart(document, partName)
    const { overlay } = part
    const settled = (start: number, end: number) => {
      const value = applyFragmentReplacements(
        overlay.source.slice(start, end),
        takeReplacements(overlay, start, end).map((item) => ({
          ...item,
          start: item.start - start,
          end: item.end - start,
        })),
      )
      if (value === undefined) throw invalidDecision()
      return value
    }
    const moved = outside.map(({ paragraph, headEnd }) => {
      const content = settled(headEnd, paragraph.endTagStart)
      takeReplacements(overlay, paragraph.start, paragraph.end)
      setOverlayReplacement(
        overlay,
        `paragraph-join:${String(paragraph.start)}`,
        { start: paragraph.start, end: paragraph.end, value: '' },
      )
      return content
    })
    const place = joined.find((item) => isBeside(item, survivor)) ?? survivor
    const { start, end, selfClosing } = place.paragraph
    part.dirty = true
    for (const change of document.trackedChanges.values())
      if (
        change.partName === partName &&
        [...outside, place].some(({ paragraph, headEnd }) =>
          paragraph === place.paragraph
            ? change.range.start >= start && change.range.end <= headEnd
            : change.range.start >= paragraph.start &&
              change.range.end <= paragraph.end,
        )
      )
        change.relocated = true
    const emptied = [...overlay.replacements].find(
      ([, item]) => item.start === start && item.end === end,
    )
    if (emptied) {
      const [key, item] = emptied
      const name = item.value.match(/^<([^\s/>]+)\/>$/u)?.[1]
      if (!name) throw invalidDecision()
      setOverlayReplacement(overlay, key, {
        ...item,
        value: `<${name}>${moved.join('')}</${name}>`,
      })
      continue
    }
    const key = `paragraph-join:${String(start)}`
    const head =
      overlay.replacements.get(key)?.value ?? settled(start, place.headEnd)
    setOverlayReplacement(overlay, key, {
      start,
      end: place.headEnd,
      value: selfClosing
        ? `${head.replace(/\/\s*>$/u, '>')}${moved.join('')}</${head.match(/^<([^\s/>]+)/u)?.[1] ?? 'w:p'}>`
        : head + moved.join(''),
    })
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
      !DECIDED.some((prefix) => key.startsWith(prefix)) ||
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
