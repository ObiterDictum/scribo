import { useState, type ReactNode } from 'react'

import type {
  AttributedChange,
  DocumentBlame,
  ParagraphComparison,
  ParagraphBlame,
  SentenceBlame,
  TextDeltaSegment,
  VersionComparison,
  TrackerRefusal,
} from '@scribo/tracker'

export function formatTimestamp(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatShortDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function relativeTime(value: string) {
  const date = new Date(value)
  const time = date.getTime()
  if (Number.isNaN(time)) return value
  const diffSeconds = Math.round((time - Date.now()) / 1000)
  const abs = Math.abs(diffSeconds)
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  if (abs < 60) return formatter.format(diffSeconds, 'second')
  if (abs < 3600)
    return formatter.format(Math.round(diffSeconds / 60), 'minute')
  if (abs < 86_400)
    return formatter.format(Math.round(diffSeconds / 3600), 'hour')
  if (abs < 2_592_000)
    return formatter.format(Math.round(diffSeconds / 86_400), 'day')
  if (abs < 31_536_000)
    return formatter.format(Math.round(diffSeconds / 2_592_000), 'month')
  return formatter.format(Math.round(diffSeconds / 31_536_000), 'year')
}

type AuthorColorStyle = {
  readonly ink: string
  readonly surface: string
}

/* Muted palette chosen to sit calmly on the warm neutral Scribo surfaces. */
const AUTHOR_PALETTE: readonly AuthorColorStyle[] = [
  { ink: '#4f6d8a', surface: 'rgba(79, 109, 138, 0.12)' }, // slate blue
  { ink: '#5f7d5a', surface: 'rgba(95, 125, 90, 0.12)' }, // sage
  { ink: '#a0624a', surface: 'rgba(160, 98, 74, 0.12)' }, // terracotta
  { ink: '#7a5878', surface: 'rgba(122, 88, 120, 0.12)' }, // plum
  { ink: '#9a7a3a', surface: 'rgba(154, 122, 58, 0.12)' }, // ochre
  { ink: '#3f7b7d', surface: 'rgba(63, 123, 125, 0.12)' }, // teal
]

const FIXED_AUTHOR_INDEX: Readonly<Record<string, number>> = {
  'Elena Vance': 0,
  'Marcus Reid': 2,
  'A. Smith': 3,
  'Priya Nair': 5,
  'Local user': 1,
}

function normaliseAuthorName(name: string | null | undefined) {
  if (!name) return null
  const trimmed = name.trim()
  return trimmed.length > 0 ? trimmed : null
}

function nameHash(label: string) {
  let hash = 0
  for (let index = 0; index < label.length; index += 1) {
    hash = (hash * 31 + label.charCodeAt(index)) | 0
  }
  return Math.abs(hash)
}

export type AuthorPalette = {
  readonly ink: (name: string | null | undefined) => string
  readonly surface: (name: string | null | undefined) => string
}

/*
 * Known personas keep fixed colours; everyone else is assigned the next
 * palette slot in first-appearance order so a document's colours stay stable.
 */
export function createAuthorPalette(
  names: readonly (string | null | undefined)[],
): AuthorPalette {
  const assigned = new Map<string, number>()
  const used = new Set<number>()
  let cursor = 0

  for (const raw of names) {
    const name = normaliseAuthorName(raw)
    if (!name || assigned.has(name)) continue
    const fixed = FIXED_AUTHOR_INDEX[name]
    if (fixed !== undefined) {
      assigned.set(name, fixed)
      used.add(fixed)
      continue
    }
    while (cursor < AUTHOR_PALETTE.length && used.has(cursor)) cursor += 1
    const index =
      cursor < AUTHOR_PALETTE.length
        ? cursor
        : assigned.size % AUTHOR_PALETTE.length
    assigned.set(name, index)
    if (index < AUTHOR_PALETTE.length) used.add(index)
  }

  function entry(name: string | null | undefined) {
    const key = normaliseAuthorName(name)
    if (!key) return null
    const fixed = FIXED_AUTHOR_INDEX[key]
    const index =
      assigned.get(key) ?? fixed ?? nameHash(key) % AUTHOR_PALETTE.length
    return AUTHOR_PALETTE[index] ?? AUTHOR_PALETTE[0] ?? null
  }

  return {
    ink(name) {
      return entry(name)?.ink ?? 'var(--scribo-line-strong)'
    },
    surface(name) {
      return entry(name)?.surface ?? 'rgba(120, 115, 106, 0.12)'
    },
  }
}

export function authorColor(name: string | null | undefined) {
  const key = normaliseAuthorName(name)
  if (!key) return 'var(--scribo-line-strong)'
  const fixed = FIXED_AUTHOR_INDEX[key]
  const index = fixed ?? nameHash(key) % AUTHOR_PALETTE.length
  return (AUTHOR_PALETTE[index] ?? AUTHOR_PALETTE[0])?.ink ?? '#4f6d8a'
}

export function versionLabel(
  versions: readonly { readonly versionId: string }[],
  versionId: string | null | undefined,
) {
  if (!versionId) return '—'
  const index = versions.findIndex((version) => version.versionId === versionId)
  return index >= 0 ? `Version ${String(index + 1)}` : 'Version'
}

export function changeKindLabel(kind: AttributedChange['kind']) {
  switch (kind) {
    case 'insert':
      return 'Inserted'
    case 'delete':
      return 'Deleted'
    case 'move':
      return 'Moved'
    case 'property':
      return 'Formatted'
    default:
      return 'Changed'
  }
}

function plainRefusal(
  refusal: TrackerRefusal | undefined,
  fallback = 'No author could be determined for this paragraph.',
) {
  if (!refusal) return fallback
  switch (refusal.code) {
    case 'unresolvable_identity':
      return 'This paragraph changed in a way that cannot be traced to one author.'
    case 'ambiguous_identity':
      return 'This paragraph matches more than one earlier version, so its author is unclear.'
    case 'missing_property_snapshot':
      return 'Formatting changed without enough history to identify the author.'
    case 'anchor_mismatch':
      return 'The paragraph anchor no longer matches the original text.'
    case 'unsupported_construct':
      return 'This paragraph uses a structure authorship tracking does not support.'
    default:
      return refusal.message
  }
}

function refusalTooltip(refusal: TrackerRefusal | undefined) {
  const explanation = plainRefusal(refusal)
  return refusal ? `${explanation} (${refusal.code})` : explanation
}

export function Redline({
  deltas,
}: {
  readonly deltas: readonly TextDeltaSegment[]
}) {
  if (deltas.length === 0) {
    return <p className="pg-redline pg-redline-empty">(empty paragraph)</p>
  }
  return (
    <p className="pg-redline">
      {deltas.map((delta, index) => {
        if (delta.kind === 'removed') {
          return (
            <del key={String(index)} className="pg-redline-del">
              {delta.text}
            </del>
          )
        }
        if (delta.kind === 'added') {
          return (
            <ins key={String(index)} className="pg-redline-ins">
              {delta.text}
            </ins>
          )
        }
        return <span key={String(index)}>{delta.text}</span>
      })}
    </p>
  )
}

function paragraphKey(paragraph: ParagraphComparison, index: number) {
  return `${paragraph.storyPartName}::${paragraph.paragraphId}::${String(index)}`
}

/** Where a moved clause went, by its number or else by what it now follows. */
function movedNote(
  paragraph: ParagraphComparison,
  paragraphs: readonly ParagraphComparison[],
) {
  const { fromNumber, toNumber } = paragraph
  if (paragraph.renumbered) {
    return `Moved from ${numberText(fromNumber)} to ${numberText(toNumber)}`
  }
  const before = paragraphs
    .slice(0, paragraphs.indexOf(paragraph))
    .filter(
      ({ kind, storyPartName, toText }) =>
        kind !== 'removed' &&
        storyPartName === paragraph.storyPartName &&
        toText.trim() !== '',
    )
    .at(-1)
  if (!before) return 'Moved to the start'
  const words = before.toText.trim().split(/\s+/u)
  const start = words.slice(0, 6).join(' ')
  return `Moved, now after “${start}${words.length > 6 ? '…' : ''}”`
}

/** A number as it reads in a sentence, without its closing full stop. */
function numberText(number: string | undefined) {
  return number?.replace(/\.$/u, '') ?? ''
}

function changeNote(
  paragraph: ParagraphComparison,
  paragraphs: readonly ParagraphComparison[],
) {
  if (paragraph.moved) return movedNote(paragraph, paragraphs)
  // A typed number is part of the wording, where the change already shows.
  const typed = paragraph.toText
    .trimStart()
    .startsWith(paragraph.toNumber ?? '\0')
  return paragraph.renumbered && !typed
    ? `Renumbered from ${numberText(paragraph.fromNumber)} to ${numberText(paragraph.toNumber)}`
    : null
}

function compareSummarySentence(comparison: VersionComparison) {
  if (comparison.equal) return 'No differences'
  const { summary } = comparison
  const parts: string[] = []
  if (summary.modified > 0) parts.push(`${String(summary.modified)} changed`)
  if (summary.added > 0) parts.push(`${String(summary.added)} added`)
  if (summary.removed > 0) parts.push(`${String(summary.removed)} removed`)
  if (summary.reformatted > 0)
    parts.push(`${String(summary.reformatted)} reformatted`)
  if (summary.moved > 0) parts.push(`${String(summary.moved)} moved`)
  // The note on a moved clause already gives its new number.
  const renumbered = comparison.paragraphs.filter(
    (paragraph) => paragraph.renumbered && !paragraph.moved,
  ).length
  if (renumbered > 0) parts.push(`${String(renumbered)} renumbered`)
  const tableChanges =
    summary.tables.added + summary.tables.removed + summary.tables.modified
  if (tableChanges > 0) {
    parts.push(
      `${String(tableChanges)} table${tableChanges === 1 ? '' : 's'} changed`,
    )
  }
  return parts.length > 0 ? parts.join(', ') : 'No differences'
}

function trackedChangeTooltip(change: AttributedChange) {
  const parts = [change.storyPartName]
  if (change.introducedInTarget) parts.push('Introduced in target')
  else parts.push('Present in source')
  if (change.removedFromTarget) parts.push('Removed from target')
  if (change.undecidable) parts.push(`Undecidable: ${change.undecidable}`)
  return parts.join(' · ')
}

export function SemanticCompareView({
  comparison,
  packageNote,
}: {
  readonly comparison: VersionComparison
  readonly packageNote: string | null
}) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const changedParagraphs = comparison.paragraphs.filter(
    ({ kind, moved }) => kind !== 'unchanged' || moved,
  )
  const onlyRenumbered = comparison.paragraphs.filter(
    ({ kind, moved, renumbered }) =>
      kind === 'unchanged' && !moved && renumbered,
  )
  const changedTables = comparison.tables.filter(
    (table) => table.kind !== 'unchanged',
  )
  const hasDetails =
    Boolean(packageNote) || comparison.nonStoryChanges.length > 0

  return (
    <>
      <p className="pg-compare-summary">{compareSummarySentence(comparison)}</p>
      {comparison.refusals.length > 0 ? (
        <p
          className="pg-warning-line"
          role="alert"
          title={comparison.refusals
            .map((refusal) => `${refusal.code}: ${refusal.message}`)
            .join('\n')}
        >
          {String(comparison.refusals.length)}{' '}
          {comparison.refusals.length === 1 ? 'part' : 'parts'} could not be
          compared.
        </p>
      ) : null}
      {changedParagraphs.length > 0 ? (
        <ul className="pg-diff-paragraphs">
          {changedParagraphs.map((paragraph, index) => {
            const note = changeNote(paragraph, comparison.paragraphs)
            return (
              <li
                key={paragraphKey(paragraph, index)}
                className={`pg-diff-paragraph is-${paragraph.kind}`}
                title={paragraph.storyPartName}
              >
                <Redline deltas={paragraph.deltas} />
                {note ? <span className="pg-diff-note">{note}</span> : null}
                {paragraph.formatChanged &&
                paragraph.kind === 'reformatted' &&
                paragraph.deltas.length > 0 ? (
                  <span className="pg-diff-note">Formatting changed</span>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
      {onlyRenumbered.length > 0 ? (
        <div className="pg-section">
          <h4 className="pg-subhead">Renumbered</h4>
          <ul className="pg-plain-list">
            {onlyRenumbered.map((paragraph, index) => (
              <li
                key={paragraphKey(paragraph, index)}
                className="pg-renumbered"
                title={paragraph.toText}
              >
                {numberText(paragraph.fromNumber)} →{' '}
                {numberText(paragraph.toNumber)} · {paragraph.toText}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {changedTables.length > 0 ? (
        <div className="pg-section">
          <h4 className="pg-subhead">Tables</h4>
          <ul className="pg-plain-list">
            {changedTables.map((table, index) => (
              <li
                key={`${table.storyPartName}-${String(table.fromTableIndex ?? 'x')}-${String(table.toTableIndex ?? 'x')}-${String(index)}`}
                title={table.storyPartName}
              >
                {table.kind === 'added'
                  ? 'Added'
                  : table.kind === 'removed'
                    ? 'Removed'
                    : 'Changed'}{' '}
                · {String(table.fromRowCount)}→{String(table.toRowCount)} rows ·{' '}
                {String(table.fromCellCount)}→{String(table.toCellCount)} cells
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {comparison.attributedChanges.length > 0 ? (
        <div className="pg-section">
          <h4 className="pg-subhead">Tracked changes</h4>
          <ul className="pg-tracked-list">
            {comparison.attributedChanges.map((change, index) => (
              <li
                key={`${change.id}-${String(index)}`}
                className="pg-tracked-item"
                title={trackedChangeTooltip(change)}
              >
                <div className="pg-tracked-meta">
                  {changeKindLabel(change.kind)} by{' '}
                  {change.author ?? 'Unknown author'}
                  {change.date ? ` · ${formatShortDate(change.date)}` : ''}
                </div>
                <TrackedText kind={change.kind} text={change.text} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {hasDetails ? (
        <div className="pg-details">
          <button
            type="button"
            className="pg-disclosure"
            aria-expanded={detailsOpen}
            aria-controls="pg-compare-details"
            onClick={() => setDetailsOpen((value) => !value)}
          >
            Details
          </button>
          {detailsOpen ? (
            <div id="pg-compare-details" className="pg-details-body">
              {packageNote ? <p>{packageNote}</p> : null}
              {comparison.nonStoryChanges.length > 0 ? (
                <p>
                  Non-story parts changed:{' '}
                  {comparison.nonStoryChanges.join(', ')}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

/** The text of a tracked change; one without text is a break or formatting. */
export function TrackedText({
  kind,
  text,
}: {
  readonly kind: string
  readonly text: string
}) {
  if (text.trim().length > 0) return <p className="pg-tracked-text">{text}</p>
  if (kind !== 'insert' && kind !== 'delete') return null
  return <p className="pg-muted-line">Paragraph break</p>
}

function blameAuthor(entry: ParagraphBlame | SentenceBlame) {
  if (!entry.resolved) return null
  return (
    normaliseAuthorName(entry.authorName) ?? normaliseAuthorName(entry.author)
  )
}

function sentenceTooltip(sentence: SentenceBlame, blame: DocumentBlame) {
  const name = blameAuthor(sentence)
  const when = [
    versionLabel(blame.versions, sentence.versionId),
    sentence.date ? relativeTime(sentence.date) : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(' · ')
  const reason = sentence.resolved
    ? sentence.attribution?.reason
    : refusalTooltip(sentence.refusal)
  return [name ?? 'Author unknown', when, reason]
    .filter((part): part is string => Boolean(part))
    .join('\n')
}

function renderSentenceText(
  paragraph: ParagraphBlame,
  blame: DocumentBlame,
  palette: AuthorPalette,
  active: boolean,
) {
  const text = paragraph.text
  const nodes: ReactNode[] = []
  let cursor = 0
  paragraph.sentences.forEach((sentence, index) => {
    const start = Math.min(Math.max(sentence.startOffset, cursor), text.length)
    const end = Math.min(Math.max(sentence.endOffset, start), text.length)
    if (start > cursor) nodes.push(text.slice(cursor, start))
    const segment = text.slice(start, end)
    if (segment.length > 0) {
      const name = blameAuthor(sentence)
      nodes.push(
        <span
          key={`${paragraph.paragraphId}-${String(index)}`}
          className={active ? 'pg-sentence-span is-active' : 'pg-sentence-span'}
          style={
            active
              ? {
                  backgroundColor: name
                    ? palette.surface(name)
                    : 'rgba(120, 115, 106, 0.12)',
                }
              : undefined
          }
          title={sentenceTooltip(sentence, blame)}
        >
          {segment}
        </span>,
      )
    }
    cursor = end
  })
  if (cursor < text.length) nodes.push(text.slice(cursor))
  return nodes
}

export function AuthorshipView({
  blame,
  loading,
  error,
  busy,
  onRetry,
}: {
  readonly blame: DocumentBlame | null
  readonly loading: boolean
  readonly error: string | null
  readonly busy: boolean
  readonly onRetry: () => void
}) {
  const [hovered, setHovered] = useState<string | null>(null)
  const [pinned, setPinned] = useState<string | null>(null)

  if (error) {
    return (
      <p className="pg-error-line" role="alert" title={error}>
        <span>Couldn&apos;t load authorship.</span>
        <button
          type="button"
          className="pg-text-btn"
          disabled={busy}
          onClick={onRetry}
        >
          Retry
        </button>
      </p>
    )
  }

  if (loading && !blame) {
    return <p className="pg-footnote">Loading attribution…</p>
  }

  if (!blame) {
    return <p className="pg-footnote">No attribution available yet.</p>
  }

  const palette = createAuthorPalette(
    blame.paragraphs.map((paragraph) => blameAuthor(paragraph)),
  )
  const counts = new Map<
    string,
    { readonly name: string | null; count: number }
  >()
  for (const paragraph of blame.paragraphs) {
    const name = blameAuthor(paragraph)
    const key = name ?? 'Unknown author'
    const current = counts.get(key)
    if (current) current.count += 1
    else counts.set(key, { name, count: 1 })
  }
  const legend = [...counts.entries()].sort(
    (left, right) =>
      right[1].count - left[1].count ||
      (left[1].name ?? '').localeCompare(right[1].name ?? ''),
  )
  const unresolvedCount = blame.paragraphs.filter(
    (paragraph) => !paragraph.resolved,
  ).length

  return (
    <>
      {loading ? <p className="pg-footnote">Refreshing…</p> : null}
      {unresolvedCount > 0 ? (
        <p className="pg-muted-line">
          {String(unresolvedCount)} paragraph
          {unresolvedCount === 1 ? '' : 's'} could not be attributed
        </p>
      ) : null}
      {legend.length > 0 ? (
        <div
          className="pg-author-legend"
          aria-label="Authors and paragraph counts"
        >
          {legend.map(([key, entry]) => (
            <span key={key} className="pg-legend-item">
              <span
                className="pg-legend-dot"
                aria-hidden="true"
                style={{
                  background: entry.name
                    ? palette.ink(entry.name)
                    : 'var(--scribo-line-strong)',
                }}
              />
              <span>{entry.name ?? 'Author unknown'}</span>
              <span className="pg-legend-count">{entry.count}</span>
            </span>
          ))}
        </div>
      ) : null}
      {blame.paragraphs.length === 0 ? (
        <p className="pg-footnote">
          This version has no paragraphs to attribute.
        </p>
      ) : (
        <ul className="pg-blame-list">
          {blame.paragraphs.map((paragraph, index) => {
            const name = blameAuthor(paragraph)
            const key = `${paragraph.storyPartName}::${paragraph.paragraphId}`
            const previous = index > 0 ? blame.paragraphs[index - 1] : undefined
            const showMeta =
              !previous ||
              blameAuthor(previous) !== name ||
              previous.versionId !== paragraph.versionId ||
              previous.resolved !== paragraph.resolved
            const hasSentences =
              paragraph.sentences.length > 1 && paragraph.text.length > 0
            const active = hovered === key || pinned === key
            const paragraphTitle =
              name !== null
                ? (paragraph.attribution?.reason ?? undefined)
                : refusalTooltip(paragraph.refusal)
            const paragraphClass = [
              'pg-blame-paragraph',
              name === null ? 'is-unresolved' : '',
              hasSentences ? 'is-expandable' : '',
              hasSentences && active ? 'is-sentence-active' : '',
            ]
              .filter(Boolean)
              .join(' ')

            return (
              <li key={key} className="pg-blame-item">
                {showMeta ? (
                  <div
                    className="pg-blame-meta"
                    title={
                      name !== null
                        ? (paragraph.attribution?.reason ?? undefined)
                        : refusalTooltip(paragraph.refusal)
                    }
                  >
                    <span
                      className={
                        name !== null
                          ? 'pg-blame-author'
                          : 'pg-blame-author is-unknown'
                      }
                    >
                      {name ?? 'Author unknown'}
                    </span>
                    <span
                      className="pg-blame-when"
                      title={paragraph.date ?? undefined}
                    >
                      {versionLabel(blame.versions, paragraph.versionId)}
                      {paragraph.date
                        ? ` · ${relativeTime(paragraph.date)}`
                        : ''}
                    </span>
                  </div>
                ) : null}
                <p
                  className={paragraphClass}
                  style={
                    name !== null
                      ? { borderLeftColor: palette.ink(name) }
                      : undefined
                  }
                  title={
                    hasSentences || name !== null ? undefined : paragraphTitle
                  }
                  tabIndex={hasSentences ? 0 : undefined}
                  onMouseEnter={
                    hasSentences ? () => setHovered(key) : undefined
                  }
                  onMouseLeave={
                    hasSentences
                      ? () =>
                          setHovered((value) => (value === key ? null : value))
                      : undefined
                  }
                  onFocus={hasSentences ? () => setHovered(key) : undefined}
                  onBlur={
                    hasSentences
                      ? () =>
                          setHovered((value) => (value === key ? null : value))
                      : undefined
                  }
                  onClick={
                    hasSentences
                      ? () => setPinned((value) => (value === key ? null : key))
                      : undefined
                  }
                  onKeyDown={
                    hasSentences
                      ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            setPinned((value) => (value === key ? null : key))
                          }
                        }
                      : undefined
                  }
                >
                  {hasSentences
                    ? renderSentenceText(paragraph, blame, palette, active)
                    : paragraph.text.length > 0
                      ? paragraph.text
                      : '(empty paragraph)'}
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
