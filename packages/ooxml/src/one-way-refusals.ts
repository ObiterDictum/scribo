import type { DocumentUndecidableChange } from '@scribo/contracts'

import { isBare } from './bare-paragraphs'
import { OoxmlError, type OoxmlDocument, type TrackedChangeNode } from './model'
import { requireEditablePart } from './model-edit-overlay'
import {
  firstCellParagraph,
  nextBlock,
  paragraphShell,
} from './paragraph-mark-joins'
import { parseXmlElements } from './parts/overlay'
import {
  childrenByParent,
  isWord,
  nearestWordAncestor,
  type XmlElement,
} from './parts/xml-elements'
import { rangeFinder, removedTableRanges, type Range } from './table-removal'
import {
  decisionRemovesContent,
  removesRow,
  type DecisionAction,
} from './tracked-change-replacement'

type Children = ReturnType<typeof childrenByParent>
type PartRange = Range & { partName: string }
type Refusal =
  | 'content-control-boundary'
  | 'no-next-paragraph'
  | 'section-break'
  | 'table-cell'
  | 'undecided-table-row'

const MESSAGES: Record<Refusal, string> = {
  'content-control-boundary':
    'A paragraph can’t be joined to one across the edge of a content control.',
  'no-next-paragraph':
    'There is no paragraph after this one for its text to join.',
  'section-break': 'This paragraph ends a section, so it can’t be joined on.',
  'table-cell':
    'The table cell after this paragraph was itself added, deleted or merged.',
  'undecided-table-row': 'Decide on the table row after this paragraph first.',
}

const isWrapper = (element: XmlElement) =>
  ['sdt', 'sdtContent', 'customXml'].some((name) => isWord(element, name))
const isBlock = (element: XmlElement) =>
  isWord(element, 'p') || isWord(element, 'tbl') || isWrapper(element)

function startsWithParagraph(children: Children, element: XmlElement): boolean {
  if (isWord(element, 'p')) return true
  if (!isWrapper(element)) return false
  const first = (children.get(element) ?? []).find(isBlock)
  return first !== undefined && startsWithParagraph(children, first)
}

function meetsContentControl(
  children: Children,
  paragraph: XmlElement,
  removed: ReadonlySet<number>,
) {
  let from: XmlElement | undefined = paragraph
  while (from) {
    const next = nextBlock(children, from, removed)
    if (next) return startsWithParagraph(children, next)
    from = from.parent && isWrapper(from.parent) ? from.parent : undefined
  }
  return false
}

const CARRIED = [
  'del',
  'bookmarkStart',
  'bookmarkEnd',
  'commentRangeStart',
  'commentRangeEnd',
  'commentReference',
]
const holdsOnlyDeletions = (children: Children, paragraph: XmlElement) =>
  isBare(children, paragraph, (element) =>
    CARRIED.some((name) => isWord(element, name)),
  ) &&
  !(children.get(paragraph) ?? []).some((element) =>
    isWord(element, 'moveFrom'),
  )

const CELL_MARKS = ['cellIns', 'cellDel', 'cellMerge']

function whyNotIntoCell(
  children: Children,
  place: XmlElement,
  undecidedRows: ReadonlySet<number>,
): Refusal | undefined {
  const cell = nearestWordAncestor(place, 'tc')
  const row = nearestWordAncestor(place, 'tr')
  if (row && undecidedRows.has(row.start)) return 'undecided-table-row'
  const properties =
    cell && children.get(cell)?.find((element) => isWord(element, 'tcPr'))
  return properties &&
    (children.get(properties) ?? []).some((element) =>
      CELL_MARKS.some((name) => isWord(element, name)),
    )
    ? 'table-cell'
    : undefined
}

function movesIntoCell(
  children: Children,
  paragraph: XmlElement,
  breaks: ReadonlySet<number>,
  removed: ReadonlySet<number>,
) {
  if (!holdsOnlyDeletions(children, paragraph)) return false
  const siblings = (paragraph.parent && children.get(paragraph.parent)) ?? []
  for (const before of siblings
    .slice(0, siblings.indexOf(paragraph))
    .reverse()) {
    if (removed.has(before.start) || !isBlock(before)) continue
    if (!isWord(before, 'p') || !breaks.has(before.start)) return true
    if (paragraphShell(children, before).endsSection) return true
    if (!holdsOnlyDeletions(children, before)) return false
  }
  return true
}

function settleBreaks(
  elements: readonly XmlElement[],
  children: Children,
  breaks: ReadonlySet<number>,
  gone: ReadonlySet<number>,
  isTaken: (element: XmlElement) => boolean,
  action: DecisionAction,
  undecidedRows: ReadonlySet<number>,
  chosen: ReadonlySet<number> = new Set(),
) {
  const removed = new Set(gone)
  const taken: XmlElement[] = []
  const refused = new Map<number, Refusal>()
  for (const paragraph of elements
    .filter((element) => isWord(element, 'p') && breaks.has(element.start))
    .reverse()) {
    if (removed.has(paragraph.start)) continue
    if (paragraphShell(children, paragraph).endsSection) {
      refused.set(paragraph.start, 'section-break')
      continue
    }
    const next = nextBlock(children, paragraph, removed)
    if (next && isWord(next, 'p')) continue
    const beside = nextBlock(children, paragraph, new Set())
    if (beside && chosen.has(beside.start)) continue
    if (!isBare(children, paragraph, isTaken)) {
      const place =
        action === 'accept' && firstCellParagraph(children, paragraph, removed)
      if (place && movesIntoCell(children, paragraph, breaks, removed)) {
        const reason = whyNotIntoCell(children, place, undecidedRows)
        if (reason) refused.set(paragraph.start, reason)
        continue
      }
      refused.set(
        paragraph.start,
        meetsContentControl(children, paragraph, removed)
          ? 'content-control-boundary'
          : 'no-next-paragraph',
      )
      continue
    }
    const siblings = (paragraph.parent && children.get(paragraph.parent)) ?? []
    if (
      !siblings.some(
        (element) =>
          element !== paragraph &&
          isBlock(element) &&
          !removed.has(element.start),
      )
    )
      continue
    removed.add(paragraph.start)
    taken.push(paragraph)
  }
  return { taken, refused }
}

const breakStart = (change: TrackedChangeNode, action: DecisionAction) =>
  (action === 'accept' ? change.joinParagraphRange : change.insertedMarkRange)
    ?.start

const goneParagraph = (change: TrackedChangeNode, action: DecisionAction) =>
  action === 'accept' && change.paragraphMarkRange
    ? [change.paragraphMarkRange.start]
    : []

function rowsLeftUndecided(
  document: OoxmlDocument,
  partName: string,
  decided: ReadonlySet<TrackedChangeNode>,
) {
  const { replacements } = requireEditablePart(document, partName).overlay
  return new Set(
    [...document.trackedChanges.values()].flatMap((change) =>
      change.rowRange &&
      change.partName === partName &&
      !change.absorbed &&
      !decided.has(change) &&
      !replacements.has(`tracked-change:${change.wire.id}`)
        ? [change.rowRange.start]
        : [],
    ),
  )
}

export function settleChosenBreaks(
  document: OoxmlDocument,
  decided: readonly TrackedChangeNode[],
  action: DecisionAction,
  rows: readonly PartRange[],
  chosen: readonly PartRange[],
) {
  return [...new Set(decided.map(({ partName }) => partName))].flatMap(
    (partName) => {
      const own = decided.filter((change) => change.partName === partName)
      const breaks = new Set(
        own.flatMap((change) => breakStart(change, action) ?? []),
      )
      if (breaks.size === 0) return []
      const elements = parseXmlElements(
        requireEditablePart(document, partName).overlay.source,
      )
      const contentGone = rangeFinder(
        own.flatMap((change) =>
          decisionRemovesContent(change, action) ? [change.range] : [],
        ),
      )
      const { taken, refused } = settleBreaks(
        elements,
        childrenByParent(elements),
        breaks,
        new Set([
          ...[...rows, ...chosen].flatMap((range) =>
            range.partName === partName ? [range.start] : [],
          ),
          ...own.flatMap((change) => goneParagraph(change, action)),
        ]),
        (element) => contentGone(element) !== undefined,
        action,
        rowsLeftUndecided(document, partName, new Set(own)),
        new Set(
          chosen.flatMap((range) =>
            range.partName === partName ? [range.start] : [],
          ),
        ),
      )
      return [
        {
          taken: taken.map(({ start, end }) => ({ partName, start, end })),
          refused: own.flatMap((change) => {
            const reason = refused.get(breakStart(change, action) ?? -1)
            return reason ? [{ change, reason }] : []
          }),
        },
      ]
    },
  )
}

export function paragraphsLeftUnjoined(
  ...settling: Parameters<typeof settleChosenBreaks>
): PartRange[] {
  const settled = settleChosenBreaks(...settling)
  const [refusal] = settled.flatMap(({ refused }) => refused)
  if (refusal)
    throw new OoxmlError(
      'invalid-tracked-change-decision',
      MESSAGES[refusal.reason],
      refusal.reason,
    )
  return settled.flatMap(({ taken }) => taken)
}

const TAKEN = {
  accept: ['del', 'moveFrom'],
  reject: ['ins', 'moveTo'],
} as const

export function markOneWayRefusals(
  elements: readonly XmlElement[],
  changes: readonly TrackedChangeNode[],
) {
  let children: Children | undefined
  for (const action of ['accept', 'reject'] as const) {
    const breaks = new Map(
      changes.flatMap((change) => {
        const start = breakStart(change, action)
        return start === undefined ? [] : [[start, change] as const]
      }),
    )
    if (breaks.size === 0) continue
    children ??= childrenByParent(elements)
    const rows = new Set(
      changes.flatMap((change) =>
        change.rowRange && removesRow(change, action)
          ? [change.rowRange.start]
          : [],
      ),
    )
    const { refused } = settleBreaks(
      elements,
      children,
      new Set(breaks.keys()),
      new Set([
        ...changes.flatMap((change) => goneParagraph(change, action)),
        ...(rows.size === 0
          ? []
          : removedTableRanges(
              elements,
              new Set(elements.filter(({ start }) => rows.has(start))),
            ).map(({ start }) => start)),
      ]),
      (element) => TAKEN[action].some((name) => isWord(element, name)),
      action,
      new Set(),
    )
    for (const [start, reason] of refused) {
      const change = breaks.get(start)
      if (change && reason !== 'undecided-table-row')
        change.refused = {
          decision: action,
          reason: reason satisfies DocumentUndecidableChange['reason'],
        }
    }
  }
}
