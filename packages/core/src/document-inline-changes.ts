import {
  NO_PENDING_CHANGES,
  type PendingInlineChange,
} from './document-pending-redlines'
import type { ParagraphLinkOverlay } from './document-structure-overlays'
import {
  parseTypingPoint,
  typingPointId,
  type DocumentChangeWire,
  type DocumentParagraphWire,
  type DocumentTextRunWire,
} from '@scribo/contracts'
import { paragraphChanges } from './document-inline-index'
import { paragraphPlainText, textDiff } from './document-model-text'
import {
  endPoint,
  isInsertedText,
  type DividedChange,
} from './document-typing-points'

export type InlineSpan = {
  from: number
  to: number
  offset: number
  change: DocumentChangeWire
  runId: string
  tabStop: boolean
  /** The typing point after this span, when it is stored inserted text. */
  point?: string
  deleted: boolean
  pending?: boolean
  editable?: boolean
  author?: string
  hyperlinkTarget?: string
}

export const markBreaks = (text: string) =>
  text.replace(/[\f\v]/gu, (mark) => (mark === '\f' ? '\u21df' : '\u21e5'))

function projectInlineChanges(
  paragraph: DocumentParagraphWire,
  changes: readonly DocumentChangeWire[],
  partName?: string,
  pendingChanges: readonly PendingInlineChange[] = NO_PENDING_CHANGES,
) {
  const relevant: PendingInlineChange[] = [
    ...paragraphChanges(paragraph, changes, partName),
    ...pendingChanges,
  ].filter((change) => change.inlinePosition && change.kind !== 'property')
  const pending = relevant.filter((change) => change.pending)
  const paragraphDeleted = pending.some(
    (change) => change.pending?.paragraphDelete,
  )
  const runIds = new Set(paragraph.runs.map((run) => run.id))
  const byRun = new Map<string | null, PendingInlineChange[]>()
  for (const change of relevant) {
    if (change.pending && !change.pending.paragraphDelete) continue
    const anchor = change.inlinePosition?.beforeRunId
    const before = anchor && runIds.has(anchor) ? anchor : null
    const bucket = byRun.get(before) ?? []
    bucket.push(change)
    byRun.set(before, bucket)
  }
  const runs: DocumentParagraphWire['runs'] = []
  const spans: InlineSpan[] = []
  const runSources = new Map<
    string,
    { run: DocumentTextRunWire; from: number; to: number }
  >()
  const editableRuns: Array<{
    from: number
    to: number
    displayFrom: number
    point?: boolean
  }> = []
  let offset = 0
  let displayOffset = 0
  function append(beforeRunId: string | null) {
    for (const change of byRun.get(beforeRunId) ?? []) {
      const { from = 0 }: DividedChange = change
      let end = from
      const segments = change.inlinePosition?.segments ?? [
        {
          text: change.text,
          deleted:
            change.kind === 'delete' ||
            (change.kind === 'move' && change.direction === 'from'),
          author: change.author,
        },
      ]
      for (const [index, segment] of segments.entries()) {
        const runId = `${change.id}:inline:${index}${from ? `@${from}` : ''}`
        const text = markBreaks(segment.text)
        const source = change.pending?.paragraphDelete
          ? paragraph.runs.find((run) => run.id === change.runId)
          : undefined
        runs.push({
          ...source,
          id: runId,
          text,
          preservedXmlFragments: source?.preservedXmlFragments ?? [],
        })
        end += text.length
        spans.push({
          ...segment,
          ...(!change.pending && isInsertedText(change)
            ? {
                point: typingPointId({ changeId: change.id, offset: end }),
              }
            : {}),
          pending: !!change.pending,
          from: displayOffset,
          to: displayOffset + text.length,
          offset,
          runId,
          tabStop: index === 0,
          change,
        })
        displayOffset += text.length
      }
    }
  }

  const emitted = new Set<string>()
  for (const run of paragraph.runs) {
    append(run.id)
    if (paragraphDeleted) continue
    if (run.text.length === 0) {
      runs.push(run)
      editableRuns.push({
        from: offset,
        to: offset,
        displayFrom: displayOffset,
        point: !!parseTypingPoint(run.id),
      })
    }
    const runStart = offset
    const runEnd = runStart + run.text.length
    const boundaries = [
      ...new Set([
        runStart,
        runEnd,
        ...pending.flatMap((change) => {
          const range = change.pending
          return range
            ? [range.from, range.to].filter(
                (at) => at >= runStart && at <= runEnd,
              )
            : []
        }),
      ]),
    ].sort((a, b) => a - b)
    for (const [index, at] of boundaries.entries()) {
      for (const change of pending) {
        if (
          (change.kind !== 'delete' && !change.pending?.displayOnly) ||
          change.pending?.from !== at ||
          (change.runId !== undefined && !paintedFrom(run.id, change.runId)) ||
          emitted.has(change.id)
        )
          continue
        emitted.add(change.id)
        const text = markBreaks(change.text)
        const runId = `${change.id}:inline`
        const sourceRun =
          paragraph.runs.find((source) => source.id === change.runId) ?? run
        runSources.set(runId, {
          run: sourceRun,
          from: displayOffset - (at - runStart),
          to: displayOffset + (runEnd - at),
        })
        runs.push({ ...sourceRun, id: runId, text })
        spans.push({
          from: displayOffset,
          to: displayOffset + text.length,
          offset,
          change,
          runId,
          tabStop: false,
          deleted: change.kind === 'delete',
          pending: true,
        })
        displayOffset += text.length
      }
      const end = boundaries[index + 1]
      if (end === undefined) continue
      const text = run.text.slice(at - runStart, end - runStart)
      const runId = pending.length ? `${run.id}:paint:${index}` : run.id
      const change = pending.find(
        (change) =>
          change.kind === 'insert' &&
          change.pending &&
          change.pending.from <= at &&
          change.pending.to >= end,
      )
      editableRuns.push({
        from: offset,
        to: offset + text.length,
        displayFrom: displayOffset,
      })
      runSources.set(runId, {
        run,
        from: displayOffset - (at - runStart),
        to: displayOffset + (runEnd - at),
      })
      runs.push({ ...run, id: runId, text })
      if (change)
        spans.push({
          from: displayOffset,
          to: displayOffset + text.length,
          offset,
          change,
          runId,
          tabStop: false,
          deleted: false,
          pending: true,
          editable: true,
        })
      offset += text.length
      displayOffset += text.length
    }
  }
  append(null)
  const projected = { ...paragraph, runs }
  const text = paragraphPlainText(projected)
  const editableText = paragraphDeleted ? '' : paragraphPlainText(paragraph)
  const toEditable = (at: number) => {
    let removed = 0
    for (const span of spans)
      if (!span.editable)
        removed += Math.max(0, Math.min(at, span.to) - span.from)
    return at - removed
  }
  const toDisplay = (at: number, side?: 'before' | 'after') => {
    if (side === undefined) {
      const pendingEdge = spans
        .filter((span) => span.pending && !span.editable && span.offset === at)
        .at(-1)
      if (pendingEdge) return pendingEdge.to
      const run =
        editableRuns.find((run) => run.point && run.from === at) ??
        editableRuns.find((run) => run.to >= at)
      return run ? run.displayFrom + at - run.from : text.length
    }
    let added = 0
    for (const span of spans) {
      if (span.editable) continue
      if (span.offset < at || (span.offset === at && side === 'after'))
        added += span.to - span.from
    }
    return at + added
  }
  const firstInserted = (byRun.get(paragraph.runs[0]?.id ?? null) ?? []).find(
    (change) => !change.pending && isInsertedText(change),
  )
  /** Where words typed at a place in the shown text go, if not in a run. */
  const pointAt = (at: number): string | undefined => {
    let edge = at
    for (const span of [...spans].reverse()) {
      if (span.from >= edge) continue
      if (span.editable || span.to < edge) break
      if (span.point) return pointWithin(span, edge)
      edge = span.from
    }
    if (toEditable(edge) > 0) return undefined
    if (!firstInserted) {
      const only = paragraph.runs.length === 0 && byRun.get(null)?.at(-1)
      return only && !only.pending ? endPoint(only) : undefined
    }
    return at === 0 || edge === 0
      ? firstInserted.text
        ? typingPointId({ changeId: firstInserted.id, offset: 0 })
        : endPoint(firstInserted)
      : undefined
  }
  return {
    pointAt,
    paragraph: projected,
    runSources,
    text,
    editableText,
    spans,
    toEditable,
    toDisplay,
  }
}

function pointWithin(span: InlineSpan, at: number) {
  const point = span.point && parseTypingPoint(span.point)
  if (!point || at === span.to) return span.point
  if (span.hyperlinkTarget) return endPoint(span.change)
  return span.deleted
    ? span.point
    : typingPointId({ ...point, offset: point.offset - (span.to - at) })
}

export type InlineProjection = ReturnType<typeof projectInlineChanges>
type ProjectionCache = WeakMap<
  readonly DocumentChangeWire[],
  WeakMap<DocumentParagraphWire, Map<string, InlineProjection>>
>
const projections = new WeakMap<
  readonly PendingInlineChange[],
  ProjectionCache
>()

export function inlineChanges(
  paragraph: DocumentParagraphWire,
  changes: readonly DocumentChangeWire[],
  partName?: string,
  pendingChanges: readonly PendingInlineChange[] = NO_PENDING_CHANGES,
): InlineProjection {
  let cache = projections.get(pendingChanges)
  if (!cache) {
    cache = new WeakMap()
    projections.set(pendingChanges, cache)
  }
  let paragraphs = cache.get(changes)
  if (!paragraphs) {
    paragraphs = new WeakMap()
    cache.set(changes, paragraphs)
  }
  let parts = paragraphs.get(paragraph)
  if (!parts) {
    parts = new Map()
    paragraphs.set(paragraph, parts)
  }
  const key = partName ?? ''
  let projection = parts.get(key)
  if (!projection) {
    projection = projectInlineChanges(
      paragraph,
      changes,
      partName,
      pendingChanges,
    )
    parts.set(key, projection)
  }
  return projection
}

export function inlineDescription({ spans }: InlineProjection) {
  const authors = new Set(
    spans
      .filter((span) => !span.pending)
      .map((span) => span.author ?? 'Unknown author'),
  )
  const descriptions = authors.size
    ? [`Tracked changes by ${[...authors].join(', ')}`]
    : []
  if (spans.some((span) => span.pending))
    descriptions.push('Unsaved tracked changes')
  return descriptions.join('. ') || undefined
}

export function inlineSlice(
  projection: InlineProjection,
  from: number,
  to: number,
) {
  const start = projection.toEditable(from)
  const end = projection.toEditable(to)
  const text = projection.text.slice(from, to)
  const editableText = projection.editableText.slice(start, end)
  const toEditable = (at: number) => projection.toEditable(from + at) - start
  const toDisplay = (at: number) =>
    Math.max(0, Math.min(to - from, projection.toDisplay(start + at) - from))
  const pointAt = (at: number) => projection.pointAt(from + at)
  /** Whether a character is a saved insertion's, which typing can't take out. */
  const recordedAt = (at: number) =>
    projection.spans.some(
      (span) =>
        span.point &&
        !span.deleted &&
        from + at >= span.from &&
        from + at < span.to,
    )
  return {
    text,
    editableText,
    toEditable,
    toDisplay,
    pointAt,
    recordedAt,
    /** What typing makes of the editable text, and where it leaves off. */
    edit(next: string, caret?: number) {
      const diff = textDiff(text, next, caret)
      const before = editableText.slice(0, toEditable(diff.from)) + diff.insert
      const point = diff.insert ? pointAt(diff.from) : undefined
      return {
        ...(point ? { point } : {}),
        text: before + editableText.slice(toEditable(diff.to)),
        caret: before.length,
      }
    },
  }
}
export type InlineSlice = ReturnType<typeof inlineSlice>

export function inlineLinkOverlay(
  projection: InlineProjection,
  overlay?: ParagraphLinkOverlay,
) {
  if (!overlay) return undefined
  return {
    links: overlay.links.map((link) => ({
      ...link,
      from: projection.toDisplay(link.from, 'after'),
      to: projection.toDisplay(link.to, 'before'),
    })),
    marks: overlay.marks.map((mark) => ({
      from: projection.toDisplay(mark.from, 'after'),
      to: projection.toDisplay(mark.to, 'before'),
    })),
    fieldMarkers: overlay.fieldMarkers.map((marker) => ({
      ...marker,
      offset: projection.toDisplay(marker.offset),
    })),
  }
}

function paintedFrom(runId: string, sourceRunId: string) {
  return runId === sourceRunId || runId.startsWith(`${sourceRunId}:`)
}
