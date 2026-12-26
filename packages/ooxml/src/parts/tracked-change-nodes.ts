import {
  trackedDisplaySegments,
  trackedElementText,
} from './tracked-change-display'
import type { DocumentChangeWire } from '@scribo/contracts'

import type { ParagraphAnchor, TrackedChangeNode } from '../model'
import { changePlace, isOnParagraphMark } from './change-subjects'
import type { MoveRangeIndex } from './move-ranges'
import { elementFragment } from './overlay'
import {
  attributeValue,
  elementRange,
  isWord,
  nearestWordAncestor,
  WORD_NAMESPACE,
  type XmlElement,
} from './xml-elements'

const TRACKED_CHANGE_NAMES = new Set([
  'ins',
  'del',
  'moveFrom',
  'moveTo',
  'pPrChange',
  'rPrChange',
])

export function isTrackedChange(element: XmlElement) {
  return (
    element.namespaceUri === WORD_NAMESPACE &&
    TRACKED_CHANGE_NAMES.has(element.localName)
  )
}

function trackedChangeName(
  value: string,
): TrackedChangeNode['wire']['elementName'] | undefined {
  if (value === 'ins') return value
  if (value === 'del') return value
  if (value === 'moveFrom') return value
  if (value === 'moveTo') return value
  if (value === 'pPrChange') return value
  if (value === 'rPrChange') return value
  return undefined
}

function nearestTrackedChangeAncestor(element: XmlElement) {
  let parent = element.parent
  while (parent) {
    if (isTrackedChange(parent)) return parent
    parent = parent.parent
  }
  return undefined
}

const NO_ELEMENTS: readonly XmlElement[] = []

export type TrackedChangeLookup = {
  inside(element: XmlElement): readonly XmlElement[]
  childrenOf(element: XmlElement): readonly XmlElement[]
  paragraphAt(element: XmlElement): ParagraphAnchor | undefined
}

export function trackedChangeLookup(
  elements: readonly XmlElement[],
  paragraphs: readonly ParagraphAnchor[],
): TrackedChangeLookup {
  const inside = new Map<XmlElement, XmlElement[]>()
  const children = new Map<XmlElement, XmlElement[]>()
  for (const element of elements) {
    const parent = element.parent
    if (parent !== undefined) {
      const siblings = children.get(parent)
      if (siblings) siblings.push(element)
      else children.set(parent, [element])
    }
    const nearest = nearestTrackedChangeAncestor(element)
    if (nearest !== undefined) {
      const contained = inside.get(nearest)
      if (contained) contained.push(element)
      else inside.set(nearest, [element])
    }
  }
  const ordered = [...paragraphs].sort(
    (left, right) => left.paragraphRange.start - right.paragraphRange.start,
  )
  const enclosing = nearestEnclosing(ordered)
  return {
    inside: (element) => inside.get(element) ?? NO_ELEMENTS,
    childrenOf: (element) => children.get(element) ?? NO_ELEMENTS,
    paragraphAt: (element) => {
      let low = 0
      let high = ordered.length
      while (low < high) {
        const middle = (low + high) >> 1
        const anchor = ordered[middle]
        if (
          anchor !== undefined &&
          anchor.paragraphRange.start <= element.start
        )
          low = middle + 1
        else high = middle
      }
      for (let index = low - 1; index >= 0; index = enclosing[index] ?? -1) {
        const anchor = ordered[index]
        if (anchor === undefined) return undefined
        if (
          anchor.paragraphRange.start <= element.start &&
          anchor.paragraphRange.end >= element.end
        ) {
          return anchor
        }
      }
      return undefined
    },
  }
}

function nearestEnclosing(ordered: readonly ParagraphAnchor[]): number[] {
  const enclosing: number[] = []
  const open: number[] = []
  for (let index = 0; index < ordered.length; index += 1) {
    const end = ordered[index]?.paragraphRange.end
    if (end === undefined) continue
    while (open.length > 0) {
      const candidate = ordered[open[open.length - 1] ?? -1]
      if (candidate !== undefined && candidate.paragraphRange.end >= end) break
      open.pop()
    }
    enclosing.push(open.length > 0 ? (open[open.length - 1] ?? -1) : -1)
    open.push(index)
  }
  return enclosing
}

export function isParagraphMarkInsertion(element: XmlElement) {
  return isWord(element, 'ins') && isOnParagraphMark(element)
}

export function isParagraphMarkMove(element: XmlElement) {
  return (
    (isWord(element, 'moveFrom') || isWord(element, 'moveTo')) &&
    isOnParagraphMark(element)
  )
}

/** The properties a paragraph has now, when a record of others follows them. */
function currentLook(properties: XmlElement, children: readonly XmlElement[]) {
  const kept = children.findIndex(
    (child) =>
      isWord(child, 'rPr') ||
      isWord(child, 'sectPr') ||
      isWord(child, 'pPrChange'),
  )
  const first = children[kept]
  return first && kept + 3 >= children.length
    ? { start: properties.startTagEnd, end: first.start }
    : undefined
}

/** The look of a paragraph's mark, after a record of its being changed. */
function markLook(properties: XmlElement, children: readonly XmlElement[]) {
  const change = children.find((child) => isWord(child, 'rPrChange'))
  const marks = children.filter((child) =>
    ['ins', 'del', 'moveFrom', 'moveTo'].some((name) => isWord(child, name)),
  )
  return change && marks.length > 0
    ? {
        start: marks.at(-1)?.end ?? properties.startTagEnd,
        end: change.start,
      }
    : undefined
}

const movedTogether = (moveId: string | undefined) =>
  moveId === undefined ? {} : { moveId }

type ChangeWireCommon = Pick<
  DocumentChangeWire,
  'id' | 'storyPartName' | 'text' | 'inlinePosition'
> &
  Partial<
    Pick<
      DocumentChangeWire,
      'ooxmlId' | 'author' | 'date' | 'paragraphId' | 'runId' | 'moveId'
    >
  >

function changeWire(
  elementName: DocumentChangeWire['elementName'],
  common: ChangeWireCommon,
): DocumentChangeWire {
  if (elementName === 'ins') {
    return { ...common, kind: 'insert', elementName }
  }
  if (elementName === 'del') {
    return { ...common, kind: 'delete', elementName }
  }
  if (elementName === 'moveFrom') {
    return { ...common, kind: 'move', elementName, direction: 'from' }
  }
  if (elementName === 'moveTo') {
    return { ...common, kind: 'move', elementName, direction: 'to' }
  }
  if (elementName === 'rPrChange') {
    return { ...common, kind: 'property', elementName, scope: 'run' }
  }
  return { ...common, kind: 'property', elementName, scope: 'paragraph' }
}

const RESTORED_NAMES = new Map([
  ['delText', 't'],
  ['delInstrText', 'instrText'],
])

function rowText(
  source: string,
  row: XmlElement,
  childrenOf: TrackedChangeLookup['childrenOf'],
) {
  const paragraphs: string[] = []
  const stack = [row]
  while (stack.length > 0) {
    const element = stack.pop()
    if (!element) break
    if (isWord(element, 'p')) paragraphs.push('')
    if (
      paragraphs.length > 0 &&
      ['t', 'delText', 'tab', 'br', 'cr'].some((name) => isWord(element, name))
    )
      paragraphs[paragraphs.length - 1] += trackedElementText(source, element)
    if (isWord(element, 'pPr')) continue
    for (const child of [...childrenOf(element)].reverse()) stack.push(child)
  }
  return paragraphs.filter((text) => text.trim() !== '').join(' ')
}

export function trackedChange(
  partName: string,
  source: string,
  element: XmlElement,
  lookup: TrackedChangeLookup,
  id: string,
  moveRanges: MoveRangeIndex,
  hyperlinkTargets: ReadonlyMap<string, string> | undefined,
  isDeletedParagraph: (paragraph: XmlElement) => boolean,
): TrackedChangeNode {
  const elementName = trackedChangeName(element.localName)
  if (!elementName) throw new Error('Unknown tracked-change element')
  const author = attributeValue(element, WORD_NAMESPACE, 'author')
  const date = attributeValue(element, WORD_NAMESPACE, 'date')
  const ooxmlId = attributeValue(element, WORD_NAMESPACE, 'id')
  const paragraph = lookup.paragraphAt(element)
  const paragraphMark =
    isWord(element, 'del') && isOnParagraphMark(element)
      ? nearestWordAncestor(element, 'p')
      : undefined
  const run = paragraph?.runs.find(
    ({ runRange }) =>
      runRange.start <= element.start && runRange.end >= element.end,
  )
  const textElements = lookup
    .inside(element)
    .filter(
      (candidate) =>
        isWord(candidate, 't') ||
        isWord(candidate, 'delText') ||
        isWord(candidate, 'tab') ||
        isWord(candidate, 'br') ||
        isWord(candidate, 'cr'),
    )
  const wire = changeWire(elementName, {
    id,
    inlinePosition:
      paragraph &&
      !nearestWordAncestor(element, 'pPr') &&
      !nearestWordAncestor(element, 'rPr') &&
      elementName !== 'pPrChange' &&
      elementName !== 'rPrChange'
        ? {
            segments: trackedDisplaySegments(
              source,
              element,
              lookup.childrenOf,
              hyperlinkTargets,
            ),
            beforeRunId:
              paragraph.runs.find(
                ({ runRange }) => runRange.start >= element.end,
              )?.wire.id ?? null,
          }
        : null,
    ...(ooxmlId !== undefined ? { ooxmlId } : {}),
    ...(author !== undefined ? { author } : {}),
    ...(date !== undefined ? { date } : {}),
    storyPartName: partName,
    ...(paragraph ? { paragraphId: paragraph.wire.id } : {}),
    ...(run ? { runId: run.wire.id } : {}),
    ...(elementName === 'moveFrom' || elementName === 'moveTo'
      ? movedTogether(moveRanges.groupOf(element))
      : {}),
    text: textElements
      .map((candidate) => trackedElementText(source, candidate))
      .join(''),
  })
  const expectedPropertiesName =
    elementName === 'rPrChange'
      ? 'rPr'
      : elementName === 'pPrChange'
        ? 'pPr'
        : undefined
  const propertiesParent =
    expectedPropertiesName &&
    element.parent &&
    isWord(element.parent, expectedPropertiesName)
      ? element.parent
      : undefined
  const previousProperties = expectedPropertiesName
    ? lookup
        .childrenOf(element)
        .find((candidate) => isWord(candidate, expectedPropertiesName))
    : undefined
  const lookRange =
    elementName === 'pPrChange' && propertiesParent
      ? currentLook(propertiesParent, lookup.childrenOf(propertiesParent))
      : propertiesParent && isOnParagraphMark(element)
        ? markLook(propertiesParent, lookup.childrenOf(propertiesParent))
        : undefined
  const insertedMark = isParagraphMarkInsertion(element)
    ? nearestWordAncestor(element, 'p')
    : undefined
  const place = changePlace(element)
  const row = element.parent?.parent
  let moveGroup: string | undefined
  let moveMarkers: TrackedChangeNode['moveMarkers']
  if (
    (elementName === 'moveFrom' || elementName === 'moveTo') &&
    !isParagraphMarkMove(element) &&
    !place.subject
  ) {
    const membership = moveRanges.member(element)
    if (membership.kind === 'member') {
      moveGroup = membership.key
      moveMarkers = membership.markers
    } else if (membership.kind === 'uncontainered' && ooxmlId !== undefined) {
      moveGroup = `id:${ooxmlId}`
    }
  }
  return {
    wire,
    partName,
    range: elementRange(element),
    ...(moveGroup !== undefined ? { moveGroup } : {}),
    ...(moveMarkers !== undefined ? { moveMarkers } : {}),
    ...(lookRange ? { lookRange } : {}),
    ...place,
    ...(place.rowRange && row
      ? { rowText: rowText(source, row, lookup.childrenOf) }
      : {}),
    ...(insertedMark ? { insertedMarkRange: elementRange(insertedMark) } : {}),
    ...(propertiesParent
      ? { propertiesRange: elementRange(propertiesParent) }
      : {}),
    sourceFragment: elementFragment(source, element),
    innerFragment: source.slice(element.startTagEnd, element.endTagStart),
    ...(previousProperties
      ? {
          previousPropertiesFragment: elementFragment(
            source,
            previousProperties,
          ),
        }
      : {}),
    validMoveCounterpart: false,
    deletedTextElements: lookup.inside(element).flatMap((candidate) => {
      const restoredName = isWord(candidate, candidate.localName)
        ? RESTORED_NAMES.get(candidate.localName)
        : undefined
      return restoredName === undefined
        ? []
        : [
            {
              range: elementRange(candidate),
              qualifiedName: candidate.qualifiedName,
              restoredName,
            },
          ]
    }),
    ...(paragraphMark
      ? {
          [isDeletedParagraph(paragraphMark)
            ? 'paragraphMarkRange'
            : 'joinParagraphRange']: elementRange(paragraphMark),
        }
      : {}),
  }
}
