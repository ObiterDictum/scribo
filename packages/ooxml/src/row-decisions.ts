import { OoxmlError, type OoxmlDocument, type TrackedChangeNode } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { parseXmlElements, setOverlayReplacement } from './parts/overlay'
import type { XmlElement } from './parts/xml-elements'
import {
  planTableRemoval,
  removedTableRanges,
  within,
  withinAny,
  type Range,
} from './table-removal'
import type { DecisionAction } from './tracked-change-replacement'

type RowPlan = {
  elements: readonly XmlElement[]
  gone: ReadonlySet<XmlElement>
  removed: readonly XmlElement[]
}
type RowRemovals = ReadonlyMap<string, RowPlan>

const DECISION_EDIT =
  /^(?:tracked-change:|move-marker:|paragraph-join:|table-removal:)|:decision-remove$/u

export function removesRow(change: TrackedChangeNode, action: DecisionAction) {
  return (
    change.rowRange !== undefined &&
    change.wire.kind === (action === 'accept' ? 'delete' : 'insert')
  )
}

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
  refuseSplitMoves(document, plans, requested)
  return plans
}

function refuseSplitMoves(
  document: OoxmlDocument,
  rows: RowRemovals,
  requested: readonly TrackedChangeNode[],
) {
  const decided = new Set(requested)
  const sides = new Map<string, Set<boolean>>()
  for (const change of document.trackedChanges.values()) {
    const move = change.wire.moveId ?? change.moveGroup
    if (move === undefined || decided.has(change) || change.absorbed) continue
    const gone = withinAny(
      change.range,
      rows.get(change.partName)?.removed ?? [],
    )
    sides.set(move, (sides.get(move) ?? new Set()).add(gone))
  }
  if ([...sides.values()].some(({ size }) => size > 1)) throw invalidDecision()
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
  plan: RowPlan | undefined,
  otherRemovals: readonly Range[],
  decided: readonly TrackedChangeNode[],
) {
  const part = requireEditablePart(document, partName)
  const { overlay } = part
  const rows = plan ?? {
    elements: parseXmlElements(overlay.source),
    gone: new Set<XmlElement>(),
    removed: [],
  }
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
    setOverlayReplacement(overlay, `table-removal:${String(edit.start)}`, edit)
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
