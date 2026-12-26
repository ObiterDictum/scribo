import {
  TRACKED_DECISION_MAX_IDS,
  type DocumentChangeWire,
} from '@scribo/contracts'

import { carryComments } from './comment-carry'
import { applyWhole } from './decision-safeguard'
import { fieldBoundarySplit } from './field-spans'
import { OoxmlError, type OoxmlDocument, type TrackedChangeNode } from './model'
import { requireEditablePart } from './model-edit-overlay'
import {
  applyCellJoins,
  applyParagraphJoins,
  changesDroppedByJoins,
  planParagraphJoins,
  planReturnedJoins,
} from './paragraph-mark-joins'
import { hasUnsupportedPlace } from './parts/change-subjects'
import { parseXmlElements, setOverlayReplacement } from './parts/overlay'
import { paragraphsLeftUnjoined, settleChosenBreaks } from './one-way-refusals'
import {
  applyRowRemovals,
  changesInRemovedRows,
  planRowRemovals,
} from './row-decisions'
import { within, withinAny, type Range } from './table-removal'
import {
  decisionRange,
  decisionRemovesContent,
  decisionReplacement,
  previousLook,
  removesRow,
  replacedRanges,
  type DecisionAction,
} from './tracked-change-replacement'
import { joinWhereWordsAreUndecided } from './undecided-words'

export function applyTrackedChangeDecisions(
  document: OoxmlDocument,
  changeIds: readonly string[],
  action: DecisionAction,
  removeParagraphIds: readonly string[] = [],
) {
  return decideTrackedChanges(document, changeIds, action, removeParagraphIds)
    .changeIds
}

/** Also says which paragraphs took in the ones next to them. */
export function decideTrackedChanges(
  document: OoxmlDocument,
  changeIds: readonly string[],
  action: DecisionAction,
  removeParagraphIds: readonly string[] = [],
) {
  return applyWhole(document, () =>
    decide(document, changeIds, action, removeParagraphIds),
  )
}

function decide(
  document: OoxmlDocument,
  changeIds: readonly string[],
  action: DecisionAction,
  removeParagraphIds: readonly string[],
) {
  const chosen = resolveTargets(document, changeIds, action)
  const rows = planRowRemovals(document, chosen, action)
  const inRemovedRow = (partName: string, range: Range) =>
    withinAny(range, rows.get(partName)?.removed ?? [])
  const rowRanges = [...rows].flatMap(([partName, { removed }]) =>
    removed.map(({ start, end }) => ({ partName, start, end })),
  )
  const outsideRows = chosen.filter(
    ({ partName, range }) => !inRemovedRow(partName, range),
  )
  const waiting =
    action === 'accept'
      ? joinWhereWordsAreUndecided(
          document,
          outsideRows,
          (accepted) =>
            new Set(
              settleChosenBreaks(document, accepted, action, rowRanges, [])
                .flatMap(({ refused }) => refused)
                .map(({ change }) => change),
            ),
        )
      : new Set<TrackedChangeNode>()
  const requested = chosen.filter((change) => !waiting.has(change))
  const live = outsideRows.filter((change) => !waiting.has(change))
  const chosenRemovals =
    action === 'reject'
      ? resolveRemovalParagraphs(
          document,
          requested,
          removeParagraphIds,
        ).filter((removal) => !inRemovedRow(removal.partName, removal))
      : []
  const removals = [
    ...chosenRemovals,
    ...paragraphsLeftUnjoined(
      document,
      live,
      action,
      rowRanges,
      chosenRemovals,
    ).map((range) => {
      const anchor = [...document.paragraphAnchors.values()].find(
        ({ partName, paragraphRange }) =>
          partName === range.partName && paragraphRange.start === range.start,
      )
      return { ...range, anchor }
    }),
  ]
  const joins =
    action === 'accept'
      ? planParagraphJoins(document, live, [...removals, ...rowRanges])
      : planReturnedJoins(document, live, [...removals, ...rowRanges])
  const joinedMarks = new Set(
    joins.flatMap(({ joined, keeper }) =>
      joined
        .filter(({ paragraph }) => paragraph !== keeper.paragraph)
        .map(({ mark }) => mark),
    ),
  )
  const absorbed = uniqueChanges([
    ...changesInRemovedRows(document, rows),
    ...(action === 'accept'
      ? collectParagraphMarkSiblings(document, live)
      : replacedNumbering(live)),
    ...changesDroppedByJoins(document, joins),
    ...changesInside(document, removals),
  ])
  const absorbedIds = new Set(absorbed.map((change) => change.wire.id))
  const pending = uniqueChanges([...live, ...absorbed]).filter(
    (target) =>
      !target.absorbed &&
      !absorbedIds.has(target.wire.id) &&
      !removals.some(
        (removal) =>
          removal.partName === target.partName && within(target.range, removal),
      ),
  )
  validateTargets(pending, action)
  const mainPart = document.model.stories.find(
    (story) => story.kind === 'document',
  )?.partName
  if (
    !(mainPart !== undefined && rows.has(mainPart)) &&
    wouldRemoveLastParagraph(document, action, removals, pending)
  ) {
    throw new OoxmlError('last-paragraph-required')
  }
  const removalsByPart = new Map<string, Range[]>()
  const addRemoval = (partName: string, range: Range) => {
    const ranges = removalsByPart.get(partName) ?? []
    ranges.push(range)
    removalsByPart.set(partName, ranges)
  }
  for (const removal of removals) addRemoval(removal.partName, removal)
  for (const target of pending) {
    const range = decisionRange(target, action)
    if (range !== undefined && decisionRemovesContent(target, action)) {
      addRemoval(target.partName, range)
    }
  }
  const decided = uniqueChanges([...requested, ...absorbed])
  const parsed = new Map(
    [...new Set([...removalsByPart.keys(), ...rows.keys()])].map((partName) => [
      partName,
      rows.get(partName)?.elements ??
        parseXmlElements(
          requireEditablePart(document, partName).overlay.source,
        ),
    ]),
  )
  const paragraphs = new Map<string, ReadonlyMap<number, string>>()
  for (const [partName, elements] of parsed) {
    paragraphs.set(
      partName,
      applyRowRemovals(
        document,
        partName,
        rows.get(partName) ?? { elements, gone: new Set(), removed: [] },
        removalsByPart.get(partName) ?? [],
        decided,
      ),
    )
  }
  for (const [partName, { removed }] of rows)
    for (const range of removed) addRemoval(partName, range)
  for (const [partName, elements] of parsed) {
    const { source } = requireEditablePart(document, partName).overlay
    if (
      fieldBoundarySplit(elements, source, removalsByPart.get(partName) ?? [])
    )
      throw invalidDecision()
  }
  const paragraphNeededAt = (partName: string, { start }: Range) =>
    paragraphs.get(partName)?.get(start) ?? ''
  commitAbsorbed(document, absorbed, action)
  for (const target of requested) {
    if (!target.rowRange || !removesRow(target, action)) continue
    target.absorbed = action
    target.rowRemoved = true
  }

  for (const removal of removals) {
    const part = requireEditablePart(document, removal.partName)
    setOverlayReplacement(
      part.overlay,
      `${removal.anchor?.wire.id ?? String(removal.start)}:decision-remove`,
      {
        start: removal.start,
        end: removal.end,
        value: paragraphNeededAt(removal.partName, removal),
      },
    )
    part.dirty = true
    for (const story of document.model.stories) {
      const at = story.paragraphs.findIndex(
        (paragraph) => paragraph === removal.anchor?.wire,
      )
      if (at >= 0) story.paragraphs.splice(at, 1)
    }
  }

  const decisionRanges = new Map(
    pending.map((target) => [target, decisionRange(target, action)]),
  )
  for (const target of pending) {
    if (joinedMarks.has(target)) continue
    const part = requireEditablePart(document, target.partName)
    const range = decisionRanges.get(target)
    if (!range) throw invalidDecision()
    if (action === 'reject' && target.lookRange) {
      setOverlayReplacement(
        part.overlay,
        `tracked-change:${target.wire.id}:look`,
        { ...target.lookRange, value: previousLook(target) },
      )
    }
    setOverlayReplacement(part.overlay, `tracked-change:${target.wire.id}`, {
      start: range.start,
      end: range.end,
      value:
        decisionReplacement(target, action) +
        (decisionRemovesContent(target, action)
          ? paragraphNeededAt(target.partName, range)
          : ''),
    })
    part.dirty = true
  }

  applyParagraphJoins(document, joins)

  const cleared = new Set<string>()
  for (const target of decided) {
    if (!target.moveMarkers?.length) continue
    const part = requireEditablePart(document, target.partName)
    for (const marker of target.moveMarkers) {
      const key = `${target.partName}:${marker.start}:${marker.end}`
      if (cleared.has(key)) continue
      cleared.add(key)
      if (
        inRemovedRow(target.partName, marker) ||
        removals.some(
          (removal) =>
            removal.partName === target.partName && within(marker, removal),
        ) ||
        pending.some((pendingTarget) => {
          const range = decisionRanges.get(pendingTarget)
          return (
            pendingTarget.partName === target.partName &&
            range !== undefined &&
            within(marker, range)
          )
        })
      ) {
        continue
      }
      setOverlayReplacement(part.overlay, `move-marker:${key}`, {
        start: marker.start,
        end: marker.end,
        value: '',
      })
      part.dirty = true
    }
  }
  for (const [partName, ranges] of removalsByPart)
    carryComments(document, partName, ranges)
  applyCellJoins(document, joins)

  const kept = new Set(
    joins.map(
      ({ partName, keeper, named = keeper }) =>
        `${partName}:${named.paragraph.start}`,
    ),
  )
  return {
    changeIds: decided.map(({ wire }) => wire.id),
    joinedParagraphIds: [...document.paragraphAnchors.values()]
      .filter(({ partName, paragraphRange }) =>
        kept.has(`${partName}:${paragraphRange.start}`),
      )
      .map(({ wire }) => wire.id),
  }
}

function changesInside(
  document: OoxmlDocument,
  removals: readonly (Range & { partName: string })[],
) {
  if (removals.length === 0) return []
  return [...document.trackedChanges.values()].filter(
    (change) =>
      !change.absorbed &&
      removals.some(
        ({ partName, ...range }) =>
          partName === change.partName && within(change.range, range),
      ),
  )
}

function replacedNumbering(rejected: readonly TrackedChangeNode[]) {
  return rejected.filter(
    ({ partName, numberingRange }) =>
      numberingRange &&
      rejected.some(
        (other) =>
          other.wire.elementName === 'pPrChange' &&
          other.partName === partName &&
          withinAny(numberingRange, replacedRanges(other, 'reject')),
      ),
  )
}

export function undecidableReason(
  change: TrackedChangeNode,
): NonNullable<DocumentChangeWire['undecidable']> | undefined {
  if (change.wire.kind === 'move') {
    return change.validMoveCounterpart && change.moveGroup !== undefined
      ? undefined
      : 'unsupported-move'
  }
  if (hasUnsupportedPlace(change)) return 'missing-property-snapshot'
  // An empty record says there was no formatting. Anything else in place of
  // the earlier formatting can't be read, so it can't be put back.
  if (
    change.wire.kind === 'property' &&
    (!change.propertiesRange ||
      (!change.previousPropertiesFragment &&
        change.innerFragment.trim() !== ''))
  ) {
    return 'missing-property-snapshot'
  }
  return undefined
}

export function markUndecidableChanges(changes: readonly TrackedChangeNode[]) {
  for (const change of changes) {
    const reason = undecidableReason(change)
    if (reason) change.wire.undecidable = reason
  }
}

function resolveTargets(
  document: OoxmlDocument,
  changeIds: readonly string[],
  action: DecisionAction,
) {
  if (
    changeIds.length === 0 ||
    changeIds.length > TRACKED_DECISION_MAX_IDS ||
    new Set(changeIds).size !== changeIds.length
  ) {
    throw invalidDecision()
  }

  const targets = new Map<string, TrackedChangeNode>()
  for (const id of changeIds) {
    const target = document.trackedChanges.get(id)
    if (!target) throw invalidDecision()
    targets.set(target.wire.id, target)
    if (target.wire.kind === 'move') {
      if (undecidableReason(target)) throw invalidDecision()
      for (const member of document.trackedChanges.values()) {
        if (member.moveGroup !== target.moveGroup) continue
        if (undecidableReason(member)) throw invalidDecision()
        targets.set(member.wire.id, member)
      }
    }
  }
  if (
    [...targets.values()].some(
      ({ absorbed }) => absorbed !== undefined && absorbed !== action,
    )
  )
    throw invalidDecision()
  return [...targets.values()]
}

function resolveRemovalParagraphs(
  document: OoxmlDocument,
  requested: readonly TrackedChangeNode[],
  removeParagraphIds: readonly string[],
) {
  if (removeParagraphIds.length === 0) return []
  if (
    removeParagraphIds.length > TRACKED_DECISION_MAX_IDS ||
    new Set(removeParagraphIds).size !== removeParagraphIds.length
  ) {
    throw invalidDecision()
  }
  const removals: Array<{
    anchor: NonNullable<ReturnType<typeof anchorFor>>
    partName: string
    start: number
    end: number
  }> = []
  for (const paragraphId of removeParagraphIds) {
    const anchor = anchorFor(document, paragraphId)
    if (!anchor) throw invalidDecision()
    if (anchor.runs.length > 0) throw invalidDecision()
    const inside = requested.filter(
      (target) =>
        target.partName === anchor.partName &&
        target.range.start >= anchor.paragraphRange.start &&
        target.range.end <= anchor.paragraphRange.end,
    )
    if (inside.length === 0) throw invalidDecision()
    if (!inside.every((target) => target.wire.kind === 'insert')) {
      throw invalidDecision()
    }
    const insideIds = new Set(inside.map((target) => target.wire.id))
    for (const change of document.trackedChanges.values()) {
      if (
        change.partName === anchor.partName &&
        change.range.start >= anchor.paragraphRange.start &&
        change.range.end <= anchor.paragraphRange.end &&
        !insideIds.has(change.wire.id)
      ) {
        throw invalidDecision()
      }
    }
    removals.push({
      anchor,
      partName: anchor.partName,
      start: anchor.paragraphRange.start,
      end: anchor.paragraphRange.end,
    })
  }
  return removals
}

function anchorFor(document: OoxmlDocument, paragraphId: string) {
  return document.paragraphAnchors.get(paragraphId)
}

function wouldRemoveLastParagraph(
  document: OoxmlDocument,
  action: DecisionAction,
  removals: readonly { start: number; end: number }[],
  pending: readonly TrackedChangeNode[],
) {
  const mainStory = document.model.stories.find(
    (story) => story.kind === 'document',
  )
  if (!mainStory) return false
  const mainParagraphIds = new Set(
    mainStory.paragraphs.map((paragraph) => paragraph.id),
  )
  const markRanges: Array<{ start: number; end: number }> = []
  let bodyCount = 0
  const listed = new Set<number>()
  for (const anchor of document.paragraphAnchors.values()) {
    if (!mainParagraphIds.has(anchor.wire.id)) continue
    listed.add(anchor.paragraphRange.start)
    bodyCount += 1
  }
  for (const change of document.trackedChanges.values()) {
    if (change.partName !== mainStory.partName) continue
    if (!change.paragraphMarkRange) continue
    if (listed.has(change.paragraphMarkRange.start)) continue
    markRanges.push(change.paragraphMarkRange)
    bodyCount += 1
  }
  const removedRanges: Array<{ start: number; end: number }> = removals.map(
    (removal) => ({ start: removal.start, end: removal.end }),
  )
  if (action === 'accept') {
    for (const target of pending) {
      if (target.partName !== mainStory.partName) continue
      if (target.paragraphMarkRange) {
        removedRanges.push(target.paragraphMarkRange)
      }
    }
  }
  const contained = (range: { start: number; end: number }) =>
    removedRanges.some(
      (removed) => range.start >= removed.start && range.end <= removed.end,
    )
  let removed = 0
  for (const anchor of document.paragraphAnchors.values()) {
    if (!mainParagraphIds.has(anchor.wire.id)) continue
    if (contained(anchor.paragraphRange)) removed += 1
  }
  for (const range of markRanges) {
    if (contained(range)) removed += 1
  }
  return bodyCount - removed < 1
}

function validateTargets(
  targets: readonly TrackedChangeNode[],
  action: DecisionAction,
) {
  for (const target of targets) {
    if (target.relocated || undecidableReason(target)) throw invalidDecision()
    if (target.subject === 'equation' && target.refused?.decision === action)
      throw new OoxmlError(
        'invalid-tracked-change-decision',
        'Part of an equation can’t be taken out on its own.',
      )
  }

  const ordered = [...targets].sort((left, right) => {
    const leftRange = decisionRange(left, action)
    const rightRange = decisionRange(right, action)
    return (
      left.partName.localeCompare(right.partName) ||
      (leftRange?.start ?? 0) - (rightRange?.start ?? 0)
    )
  })
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]
    const current = ordered[index]
    const previousRange = previous ? decisionRange(previous, action) : undefined
    const currentRange = current ? decisionRange(current, action) : undefined
    if (
      previous &&
      current &&
      previousRange &&
      currentRange &&
      previous.partName === current.partName &&
      currentRange.start < previousRange.end
    ) {
      throw invalidDecision()
    }
  }
}

function collectParagraphMarkSiblings(
  document: OoxmlDocument,
  accepted: readonly TrackedChangeNode[],
) {
  const absorbed: TrackedChangeNode[] = []
  for (const mark of accepted) {
    const range = mark.paragraphMarkRange
    if (!range) continue
    for (const change of document.trackedChanges.values()) {
      if (change.wire.id === mark.wire.id) continue
      if (change.partName !== mark.partName) continue
      if (change.absorbed) continue
      if (change.range.start < range.start || change.range.end > range.end) {
        continue
      }
      if (absorbed.some((item) => item.wire.id === change.wire.id)) continue
      absorbed.push(change)
    }
  }
  return absorbed
}

function commitAbsorbed(
  document: OoxmlDocument,
  absorbed: readonly TrackedChangeNode[],
  action: DecisionAction,
) {
  for (const change of absorbed) {
    change.absorbed ??= action
    const part = requireEditablePart(document, change.partName)
    part.overlay.replacements.delete(`tracked-change:${change.wire.id}`)
  }
}

function uniqueChanges(changes: readonly TrackedChangeNode[]) {
  return [
    ...new Map(changes.map((change) => [change.wire.id, change])).values(),
  ]
}

function invalidDecision() {
  return new OoxmlError('invalid-tracked-change-decision')
}
