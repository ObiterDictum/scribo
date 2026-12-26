import type { OverlayReplacement } from './parts/overlay'
import {
  attributeValue,
  childrenByParent,
  isWord,
  nearestWordAncestor,
  WORD_NAMESPACE,
  type XmlElement,
} from './parts/xml-elements'

export type Range = { start: number; end: number }
type Children = ReturnType<typeof childrenByParent>

const RANGE_MARKER = /^(\w+)Range(Start|End)$|^(bookmark|perm)(Start|End)$/u
const NOT_BLOCKS = new Set([
  'tcPr',
  'sectPr',
  'sdtPr',
  'sdtEndPr',
  'customXmlPr',
  'proofErr',
  'commentRangeStart',
  'commentRangeEnd',
])

export const within = (inner: Range, outer: Range) =>
  inner.start >= outer.start && inner.end <= outer.end

export const withinAny = (inner: Range, ranges: readonly Range[]) =>
  ranges.some((outer) => within(inner, outer))

export function rangeFinder<Item extends Range>(ranges: readonly Item[]) {
  const ordered = [...ranges].sort((left, right) => left.start - right.start)
  const reaching: Item[] = []
  for (const range of ordered) {
    const furthest = reaching.at(-1)
    reaching.push(furthest && furthest.end >= range.end ? furthest : range)
  }
  return (inner: Range) => {
    let low = 0
    let high = ordered.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((ordered[middle]?.start ?? Infinity) <= inner.start) low = middle + 1
      else high = middle
    }
    const outer = reaching[low - 1]
    return outer && inner.end <= outer.end ? outer : undefined
  }
}

function hasGoneAncestor(element: XmlElement, gone: ReadonlySet<XmlElement>) {
  let { parent } = element
  while (parent && !gone.has(parent)) parent = parent.parent
  return parent !== undefined
}

function addEmptied(
  elements: readonly XmlElement[],
  gone: Set<XmlElement>,
  holderName: 'tr' | 'tbl',
  partName: 'tc' | 'tr',
) {
  const left = new Map<XmlElement, boolean>()
  for (const item of elements) {
    if (!isWord(item, partName)) continue
    for (let { parent } = item; parent; parent = parent.parent) {
      left.set(parent, (left.get(parent) ?? false) || !gone.has(item))
      if (isWord(parent, holderName)) break
    }
  }
  for (const [holder, any] of left)
    if (
      !any &&
      (isWord(holder, holderName) ||
        isWord(holder, 'sdt') ||
        isWord(holder, 'customXml'))
    )
      gone.add(holder)
}

export function removedTableRanges(
  elements: readonly XmlElement[],
  gone: Set<XmlElement>,
) {
  addEmptied(elements, gone, 'tr', 'tc')
  addEmptied(elements, gone, 'tbl', 'tr')
  return [...gone]
    .filter((element) => !hasGoneAncestor(element, gone))
    .sort((left, right) => left.start - right.start)
}

function markerKey(element: XmlElement) {
  if (!isWord(element, element.localName)) return undefined
  const match = RANGE_MARKER.exec(element.localName)
  const kind = match?.[1] ?? match?.[3]
  if (!match || !kind || kind === 'comment') return undefined
  const side = match[2] ?? match[4]
  const id = attributeValue(element, WORD_NAMESPACE, 'id') ?? ''
  return { own: `${kind}:${side}:${id}`, kind, side, id }
}

function nextCells(
  elements: readonly XmlElement[],
  children: Children,
  gone: (element: Range) => boolean,
) {
  const next = new Map<XmlElement, XmlElement | undefined>()
  const below = new Map<XmlElement, XmlElement>()
  for (const row of elements.filter((item) => isWord(item, 'tr')).reverse()) {
    const table = nearestWordAncestor(row, 'tbl')
    if (!table) continue
    next.set(row, below.get(table))
    if (!gone(row)) below.set(table, row)
  }
  const cells = new Map<XmlElement, XmlElement>()
  for (const cell of elements) {
    const row = isWord(cell, 'tc') && nearestWordAncestor(cell, 'tr')
    if (row && !gone(cell) && !cells.has(row)) cells.set(row, cell)
  }
  return (marker: XmlElement) => {
    let row = nearestWordAncestor(marker, 'tr')
    for (let outer = row; outer; outer = nearestWordAncestor(outer, 'tr'))
      if (gone(outer)) row = outer
    const following = row && next.get(row)
    const cell = following && cells.get(following)
    return (
      cell &&
      (children.get(cell) ?? []).find((element) => !isWord(element, 'tcPr'))
        ?.start
    )
  }
}

function strandedMarkers(
  elements: readonly XmlElement[],
  children: Children,
  removed: readonly Range[],
  gone: (element: Range) => boolean,
) {
  const holderOf = rangeFinder(removed)
  const markers = new Map<string, XmlElement[]>()
  for (const element of elements) {
    const key = markerKey(element)
    if (key) markers.set(key.own, [...(markers.get(key.own) ?? []), element])
  }
  const kept = new Map<Range, XmlElement[]>()
  const moved = new Map<number, XmlElement[]>()
  const nextCell = nextCells(elements, children, gone)
  for (const same of markers.values())
    same.forEach((marker, index) => {
      const holder = holderOf(marker)
      const key = markerKey(marker)
      if (!holder || !key) return
      const mateSide = key.side === 'Start' ? 'End' : 'Start'
      const mate = markers.get(`${key.kind}:${mateSide}:${key.id}`)?.[index]
      if (!mate || gone(mate)) return
      const at = key.side === 'Start' ? nextCell(marker) : undefined
      if (at !== undefined && at <= mate.start)
        moved.set(at, [...(moved.get(at) ?? []), marker])
      else kept.set(holder, [...(kept.get(holder) ?? []), marker])
    })
  return { kept, moved }
}

function blocksIn(children: Children, parent: XmlElement) {
  return (children.get(parent) ?? []).filter(
    (element) => !NOT_BLOCKS.has(element.localName) && !markerKey(element),
  )
}

function endsWithParagraph(
  children: Children,
  parent: XmlElement,
  gone: (element: Range) => boolean,
): boolean {
  const last = blocksIn(children, parent)
    .filter((element) => !gone(element))
    .at(-1)
  if (!last) return false
  if (isWord(last, 'p')) return true
  return (
    ['sdt', 'sdtContent', 'customXml'].some((name) => isWord(last, name)) &&
    endsWithParagraph(children, last, gone)
  )
}

function neededParagraphs(
  elements: readonly XmlElement[],
  children: Children,
  gone: (element: Range) => boolean,
) {
  const needed = new Map<number, string>()
  const lastGone = new Map<XmlElement, XmlElement>()
  for (const element of elements)
    if (
      element.parent &&
      (isWord(element, 'p') || isWord(element, 'tbl')) &&
      gone(element) &&
      !gone(element.parent)
    )
      lastGone.set(element.parent, element)
  for (const [parent, last] of lastGone) {
    const blocks = blocksIn(children, parent)
    if (
      blocks
        .slice(blocks.indexOf(last) + 1)
        .some((element) => !gone(element)) ||
      endsWithParagraph(children, parent, gone)
    )
      continue
    const prefix = last.qualifiedName.slice(0, -last.localName.length)
    needed.set(last.start, `<${prefix}p/>`)
  }
  return needed
}

type PlacedCell = {
  cell: XmlElement
  start: number
  span: number
  merge?: XmlElement
}

function childNumber(
  children: Children,
  parent: XmlElement | undefined,
  name: string,
  fallback: number,
) {
  const child =
    parent && children.get(parent)?.find((element) => isWord(element, name))
  const value = child && Number(attributeValue(child, WORD_NAMESPACE, 'val'))
  return value !== undefined && Number.isInteger(value) ? value : fallback
}

function movedMergeStarts(
  elements: readonly XmlElement[],
  children: Children,
  gone: ReadonlySet<XmlElement>,
): OverlayReplacement[] {
  if (![...gone].some((element) => isWord(element, 'tr'))) return []
  const rows = new Map<XmlElement, XmlElement[]>()
  const cells = new Map<XmlElement, XmlElement[]>()
  const group = (
    into: Map<XmlElement, XmlElement[]>,
    holder: XmlElement | undefined,
    item: XmlElement,
  ) => {
    if (!holder) return
    const items = into.get(holder)
    if (items) items.push(item)
    else into.set(holder, [item])
  }
  for (const element of elements) {
    if (isWord(element, 'tr'))
      group(rows, nearestWordAncestor(element, 'tbl'), element)
    if (isWord(element, 'tc'))
      group(cells, nearestWordAncestor(element, 'tr'), element)
  }
  const property = (element: XmlElement, name: string) =>
    children.get(element)?.find((child) => isWord(child, name))
  const place = (row: XmlElement): PlacedCell[] => {
    let start = childNumber(children, property(row, 'trPr'), 'gridBefore', 0)
    return (cells.get(row) ?? []).map((cell) => {
      const properties = property(cell, 'tcPr')
      const span = childNumber(children, properties, 'gridSpan', 1)
      const merge = properties && property(properties, 'vMerge')
      const placed = { cell, start, span, ...(merge ? { merge } : {}) }
      start += span
      return placed
    })
  }
  const isStart = (merge: XmlElement) =>
    attributeValue(merge, WORD_NAMESPACE, 'val') === 'restart'
  const edits: OverlayReplacement[] = []
  for (const [table, tableRows] of rows) {
    if (gone.has(table) || hasGoneAncestor(table, gone)) continue
    if (!tableRows.some((row) => gone.has(row))) continue
    const placed = tableRows.map(place)
    tableRows.forEach((row, index) => {
      if (gone.has(row)) return
      const above = tableRows[index - 1]
      if (!above || !gone.has(above)) return
      for (const { cell, start, span, merge } of placed[index] ?? []) {
        if (!merge || gone.has(cell) || isStart(merge)) continue
        let from = index - 1
        let loses = false
        for (; from >= 0; from -= 1) {
          const aligned = placed[from]?.find(
            (other) => other.start === start && other.span === span,
          )
          const source = tableRows[from]
          if (!source || !gone.has(source)) break
          if (!aligned?.merge || isStart(aligned.merge)) {
            loses = true
            break
          }
        }
        if (!loses && from >= 0) continue
        const prefix = merge.qualifiedName.slice(0, -merge.localName.length)
        edits.push({
          start: merge.start,
          end: merge.end,
          value: `<${prefix}vMerge ${prefix}val="restart"/>`,
        })
      }
    })
  }
  return edits
}

export function planTableRemoval(
  source: string,
  elements: readonly XmlElement[],
  goneElements: ReadonlySet<XmlElement>,
  removed: readonly XmlElement[],
  alsoGone: readonly Range[] = [],
) {
  const children = childrenByParent(elements)
  const holderOf = rangeFinder<Range>([...removed, ...alsoGone])
  const gone = (element: Range) => holderOf(element) !== undefined
  const markers = strandedMarkers(elements, children, removed, gone)
  const paragraphs = neededParagraphs(elements, children, gone)
  const written = (items: readonly XmlElement[] = []) =>
    [...items]
      .sort((left, right) => left.start - right.start)
      .map(({ start, end }) => source.slice(start, end))
      .join('')
  return {
    edits: [
      ...removed.map((element) => ({
        start: element.start,
        end: element.end,
        value:
          written(markers.kept.get(element)) +
          (paragraphs.get(element.start) ?? ''),
      })),
      ...[...markers.moved].map(([at, items]) => ({
        start: at,
        end: at,
        value: written(items),
      })),
      ...movedMergeStarts(elements, children, goneElements),
    ],
    paragraphs,
  }
}
