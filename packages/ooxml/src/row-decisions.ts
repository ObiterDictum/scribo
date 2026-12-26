import { OoxmlError, type OoxmlDocument, type TrackedChangeNode } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { parseXmlElements, setOverlayReplacement } from './parts/overlay'
import type { XmlElement } from './parts/xml-elements'
import {
  planTableRemoval,
  rangeFinder,
  removedTableRanges,
  within,
  withinAny,
  type Range,
} from './table-removal'
import {
  decisionRemovesContent,
  removesRow,
  type DecisionAction,
} from './tracked-change-replacement'

type RowPlan = {
  elements: readonly XmlElement[]
  gone: ReadonlySet<XmlElement>
  removed: readonly XmlElement[]
}
type RowRemovals = ReadonlyMap<string, RowPlan>

const DECISION_EDIT =
  /^(?:tracked-change:|move-marker:|paragraph-join:|table-removal:)|:decision-remove$/u

export function planRowRemovals(
  document: OoxmlDocument,
  requested: readonly TrackedChangeNode[],
  action: DecisionAction,
): RowRemovals {
  const starts = new Map<string, Set<number>>()
  for (const change of requested) {
    if (!removesRow(change, action) || !change.rowRange) continue
    const rows = starts.get(change.partName) ?? new Set()
    rows.add(change.rowRange.start)
    starts.set(change.partName, rows)
  }
  if (starts.size === 0) return new Map()
  for (const {
    partName,
    rowRange,
    rowRemoved,
  } of document.trackedChanges.values())
    if (rowRemoved && rowRange) starts.get(partName)?.add(rowRange.start)
  const plans = new Map(
    [...starts].map(([partName, rows]) => {
      const elements = parseXmlElements(
        requireEditablePart(document, partName).overlay.source,
      )
      const gone = new Set(elements.filter(({ start }) => rows.has(start)))
      const removed = removedTableRanges(elements, gone)
      return [partName, { elements, gone, removed }] as const
    }),
  )
  refuseSplitMoves(document, plans, requested, action)
  return plans
}

function refuseSplitMoves(
  document: OoxmlDocument,
  rows: RowRemovals,
  requested: readonly TrackedChangeNode[],
  action: DecisionAction,
) {
  const decided = new Set(requested)
  const finders = new Map(
    [...rows].map(([partName, { removed }]) => [
      partName,
      rangeFinder(removed),
    ]),
  )
  const moves = new Map<string, { gone: boolean; allowed: boolean }[]>()
  for (const change of document.trackedChanges.values()) {
    const move = change.wire.moveId ?? change.moveGroup
    if (move === undefined || decided.has(change) || change.absorbed) continue
    const gone = !!finders.get(change.partName)?.(change.range)
    const members = moves.get(move) ?? []
    members.push({
      gone,
      allowed:
        change.wire.undecidable !== undefined &&
        (!gone || decisionRemovesContent(change, action)),
    })
    moves.set(move, members)
  }
  for (const members of moves.values())
    if (
      members.some(({ gone }) => gone) &&
      members.some(({ gone }) => !gone) &&
      members.some(({ allowed }) => !allowed)
    )
      throw new OoxmlError(
        'invalid-tracked-change-decision',
        'This row holds one side of a move that has not been decided.',
      )
}

export function changesInRemovedRows(
  document: OoxmlDocument,
  rows: RowRemovals,
) {
  if (rows.size === 0) return []
  return [...document.trackedChanges.values()].filter(
    ({ absorbed, partName, range }) =>
      !absorbed && withinAny(range, rows.get(partName)?.removed ?? []),
  )
}

export function applyRowRemovals(
  document: OoxmlDocument,
  partName: string,
  rows: RowPlan,
  otherRemovals: readonly Range[],
  decided: readonly TrackedChangeNode[],
) {
  const part = requireEditablePart(document, partName)
  const { overlay } = part
  const { edits, paragraphs } = planTableRemoval(
    overlay.source,
    rows.elements,
    rows.gone,
    rows.removed,
    [
      ...otherRemovals,
      ...decided.flatMap((change) =>
        change.partName === partName ? (change.moveMarkers ?? []) : [],
      ),
      ...[...overlay.replacements.values()].filter(
        ({ start, end, value }) => end > start && value === '',
      ),
    ],
  )
  if (rows.removed.length === 0) return paragraphs
  for (const [key, edit] of overlay.replacements) {
    if (key.startsWith('table-removal:')) {
      overlay.replacements.delete(key)
      continue
    }
    const row = rows.removed.find(
      ({ start, end }) => edit.start < end && edit.end > start,
    )
    if (!row) continue
    if (!within(edit, row) || !DECISION_EDIT.test(key)) throw invalidDecision()
    overlay.replacements.delete(key)
  }
  for (const edit of edits)
    setOverlayReplacement(
      overlay,
      `table-removal:${String(edit.start)}:${String(edit.end)}`,
      edit,
    )
  part.dirty = true
  for (const story of document.model.stories) {
    if (story.partName !== partName) continue
    story.paragraphs = story.paragraphs.filter(({ id }) => {
      const anchor = document.paragraphAnchors.get(id)
      return !anchor || !withinAny(anchor.paragraphRange, rows.removed)
    })
  }
  return paragraphs
}

function invalidDecision() {
  return new OoxmlError('invalid-tracked-change-decision')
}
