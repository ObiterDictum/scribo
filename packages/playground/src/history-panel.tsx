import { useState } from 'react'

import type { TrackerRefusal } from '@scribo/contracts'
import type {
  AttributedChange,
  BlameChangeSource,
  DocumentBlame,
  ParagraphComparison,
  ParagraphBlame,
  SentenceBlame,
  TextDeltaSegment,
  VersionComparison,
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

export function authorColor(name: string | null | undefined) {
  const label = name && name.trim().length > 0 ? name : 'Unattributed'
  let hash = 0
  for (let index = 0; index < label.length; index += 1) {
    hash = (hash * 31 + label.charCodeAt(index)) | 0
  }
  return `hsl(${String(Math.abs(hash) % 360)} 55% 42%)`
}

function versionLabelInBlame(blame: DocumentBlame, versionId: string | null) {
  if (!versionId) return '—'
  const index = blame.versions.findIndex(
    (version) => version.versionId === versionId,
  )
  return index >= 0 ? `v${String(index + 1)}` : versionId
}

function changeKindLabel(kind: AttributedChange['kind']) {
  switch (kind) {
    case 'insert':
      return 'Insert'
    case 'delete':
      return 'Delete'
    case 'move':
      return 'Move'
    case 'property':
      return 'Formatting'
    default:
      return String(kind)
  }
}

function changeSourceLabel(source: BlameChangeSource | null) {
  switch (source) {
    case 'initial_version':
      return 'initial version'
    case 'version_save':
      return 'version save'
    case 'tracked_change':
      return 'tracked change'
    case 'restored_version':
      return 'restored version'
    default:
      return 'no source'
  }
}

export function ChainIntegrityBadge({
  isValid,
  issues,
}: {
  readonly isValid: boolean
  readonly issues: readonly TrackerRefusal[]
}) {
  if (isValid) {
    return (
      <span className="pg-chip pg-chip--ok" title="Version chain verified">
        Verified ✓
      </span>
    )
  }
  return (
    <span
      className="pg-chip pg-chip--danger"
      title="The version chain has integrity issues"
    >
      Issues: {issues.length}
    </span>
  )
}

export function RefusalList({
  refusals,
  title = 'Refusals',
}: {
  readonly refusals: readonly TrackerRefusal[]
  readonly title?: string
}) {
  if (refusals.length === 0) return null
  return (
    <div className="pg-refusals" role="alert">
      <h4 className="pg-section-title">
        {title} ({refusals.length})
      </h4>
      <ul className="pg-warning-list">
        {refusals.map((refusal, index) => (
          <li
            key={`${refusal.code}-${refusal.versionId ?? ''}-${refusal.paragraphId ?? ''}-${String(index)}`}
          >
            <strong>{refusal.code}</strong> — {refusal.message}
            {refusal.partName || refusal.paragraphId ? (
              <span className="pg-refusal-loc">
                {' '}
                (
                {[refusal.partName, refusal.paragraphId]
                  .filter((part): part is string => Boolean(part))
                  .join(' · ')}
                )
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Redline({ deltas }: { readonly deltas: readonly TextDeltaSegment[] }) {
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

function CompareParagraph({
  paragraph,
}: {
  readonly paragraph: ParagraphComparison
}) {
  return (
    <li className="pg-compare-paragraph">
      <div className="pg-compare-paragraph-head">
        <span className={`pg-kind-chip pg-kind-chip--${paragraph.kind}`}>
          {paragraph.kind}
        </span>
        <span className="pg-compare-part">{paragraph.storyPartName}</span>
      </div>
      <Redline deltas={paragraph.deltas} />
      {paragraph.formatChanged &&
      paragraph.kind === 'reformatted' &&
      paragraph.deltas.length > 0 ? (
        <span className="pg-compare-note">Formatting changed</span>
      ) : null}
    </li>
  )
}

function TrackedChangeRow({ change }: { readonly change: AttributedChange }) {
  return (
    <li className="pg-tracked-row">
      <div className="pg-tracked-head">
        <span className={`pg-kind-chip pg-kind-chip--${change.kind}`}>
          {changeKindLabel(change.kind)}
        </span>
        <span className="pg-tracked-author">
          {change.author ?? 'Unknown author'}
        </span>
        <span className="pg-tracked-date">
          {change.date ? formatTimestamp(change.date) : 'no date'}
        </span>
      </div>
      <p className="pg-tracked-text">
        {change.text.length > 0 ? change.text : '(empty text)'}
      </p>
      <div className="pg-tracked-meta">
        <span
          className={
            change.introducedInTarget ? 'pg-tag is-new' : 'pg-tag is-source'
          }
        >
          {change.introducedInTarget
            ? 'Introduced in target'
            : 'Present in source'}
        </span>
        {change.removedFromTarget ? (
          <span className="pg-tag is-removed">Removed from target</span>
        ) : null}
        {change.undecidable ? (
          <span className="pg-tag is-warn">
            Undecidable: {change.undecidable}
          </span>
        ) : null}
        <span className="pg-tracked-loc">{change.storyPartName}</span>
      </div>
    </li>
  )
}

export function SemanticCompareView({
  comparison,
  fromLabel,
  toLabel,
  packageNote,
}: {
  readonly comparison: VersionComparison
  readonly fromLabel: string
  readonly toLabel: string
  readonly packageNote: string | null
}) {
  const summary = comparison.summary
  const changedParagraphs = comparison.paragraphs.filter(
    (paragraph) => paragraph.kind !== 'unchanged',
  )
  const changedTables = comparison.tables.filter(
    (table) => table.kind !== 'unchanged',
  )
  const tableChanges =
    summary.tables.added + summary.tables.removed + summary.tables.modified

  return (
    <>
      <div
        className={
          comparison.equal
            ? 'pg-compare-banner is-equal'
            : 'pg-compare-banner is-different'
        }
      >
        <strong>
          {comparison.equal ? 'Versions are identical' : 'Versions differ'}
        </strong>
        <span>
          {fromLabel} → {toLabel}
          {comparison.equal
            ? ' · no semantic changes'
            : ` · ${String(changedParagraphs.length)} paragraph${changedParagraphs.length === 1 ? '' : 's'} changed`}
        </span>
      </div>
      <RefusalList refusals={comparison.refusals} title="Compare refusals" />
      {comparison.nonStoryChanges.length > 0 ? (
        <div className="pg-note-box" role="status">
          <strong>Non-story parts changed:</strong>{' '}
          {comparison.nonStoryChanges.join(', ')}
        </div>
      ) : null}
      <div className="pg-chip-row" aria-label="Comparison summary">
        <span className="pg-chip pg-chip--modified">
          Modified ¶ {summary.modified}
        </span>
        <span className="pg-chip pg-chip--added">Added ¶ {summary.added}</span>
        <span className="pg-chip pg-chip--removed">
          Removed ¶ {summary.removed}
        </span>
        <span className="pg-chip pg-chip--reformatted">
          Reformatted ¶ {summary.reformatted}
        </span>
        <span
          className={tableChanges > 0 ? 'pg-chip pg-chip--modified' : 'pg-chip'}
        >
          Tables {summary.tables.total}
          {tableChanges > 0
            ? ` · +${String(summary.tables.added)} −${String(summary.tables.removed)} ~${String(summary.tables.modified)}`
            : ' unchanged'}
        </span>
        <span className="pg-chip">
          Tracked changes {summary.trackedChanges}
        </span>
      </div>
      {changedParagraphs.length > 0 ? (
        <div className="pg-compare-section">
          <h4 className="pg-section-title">
            Changed paragraphs ({changedParagraphs.length})
          </h4>
          <ul className="pg-compare-paragraphs">
            {changedParagraphs.map((paragraph, index) => (
              <CompareParagraph
                key={paragraphKey(paragraph, index)}
                paragraph={paragraph}
              />
            ))}
          </ul>
        </div>
      ) : (
        <p className="pg-hint">No paragraph changes between these versions.</p>
      )}
      {changedTables.length > 0 ? (
        <div className="pg-compare-section">
          <h4 className="pg-section-title">
            Changed tables ({changedTables.length})
          </h4>
          <ul className="pg-diff-list">
            {changedTables.map((table, index) => (
              <li
                key={`${table.storyPartName}-${String(table.fromTableIndex ?? 'x')}-${String(table.toTableIndex ?? 'x')}-${String(index)}`}
              >
                <strong>{table.kind}</strong> · {table.storyPartName} ·{' '}
                {table.fromRowCount}→{table.toRowCount} rows ·{' '}
                {table.fromCellCount}→{table.toCellCount} cells
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {comparison.attributedChanges.length > 0 ? (
        <div className="pg-compare-section">
          <h4 className="pg-section-title">
            Tracked changes ({comparison.attributedChanges.length})
          </h4>
          <ul className="pg-tracked-list">
            {comparison.attributedChanges.map((change, index) => (
              <TrackedChangeRow
                key={`${change.id}-${String(index)}`}
                change={change}
              />
            ))}
          </ul>
        </div>
      ) : (
        <p className="pg-hint">No tracked changes in either version.</p>
      )}
      {packageNote ? <p className="pg-package-note">{packageNote}</p> : null}
    </>
  )
}

function blameAuthorKey(entry: ParagraphBlame | SentenceBlame) {
  if (!entry.resolved) return 'Unattributed'
  return entry.authorName ?? entry.author ?? 'Unattributed'
}

function SentenceRow({
  sentence,
  blame,
}: {
  readonly sentence: SentenceBlame
  readonly blame: DocumentBlame
}) {
  const authorKey = blameAuthorKey(sentence)
  const attribution = sentence.attribution
  return (
    <li
      className="pg-sentence"
      style={{
        borderLeftColor: authorColor(sentence.resolved ? authorKey : null),
      }}
    >
      <div className="pg-sentence-meta">
        <span
          className={
            sentence.resolved
              ? 'pg-blame-author'
              : 'pg-blame-author pg-blame-unattributed'
          }
          title={attribution?.reason ?? undefined}
        >
          {sentence.resolved ? authorKey : 'Unattributed'}
        </span>
        <span className="pg-blame-version">
          {versionLabelInBlame(blame, sentence.versionId)}
        </span>
        {sentence.date ? (
          <span className="pg-blame-date" title={sentence.date}>
            {relativeTime(sentence.date)}
          </span>
        ) : null}
        <span className="pg-blame-source">
          {changeSourceLabel(sentence.changeSource)}
        </span>
      </div>
      {!sentence.resolved && sentence.refusal ? (
        <p className="pg-blame-refusal">
          {sentence.refusal.code}: {sentence.refusal.message}
        </p>
      ) : null}
      <p className="pg-sentence-text">{sentence.text}</p>
    </li>
  )
}

function ParagraphBlameCard({
  paragraph,
  blame,
  expanded,
  onToggle,
}: {
  readonly paragraph: ParagraphBlame
  readonly blame: DocumentBlame
  readonly expanded: boolean
  readonly onToggle: () => void
}) {
  const authorKey = blameAuthorKey(paragraph)
  const attribution = paragraph.attribution
  const sentencesId = `pg-sentences-${paragraph.storyPartName}-${paragraph.paragraphId}`
  return (
    <li
      className={
        paragraph.resolved
          ? 'pg-blame-card'
          : 'pg-blame-card pg-blame-card--unresolved'
      }
      style={{
        borderLeftColor: paragraph.resolved
          ? authorColor(authorKey)
          : 'var(--scribo-subtle)',
      }}
    >
      <div className="pg-blame-head">
        <span
          className={
            paragraph.resolved
              ? 'pg-blame-author'
              : 'pg-blame-author pg-blame-unattributed'
          }
          title={attribution?.reason ?? undefined}
        >
          {paragraph.resolved ? authorKey : 'Unattributed'}
        </span>
        <span className="pg-blame-version">
          {versionLabelInBlame(blame, paragraph.versionId)}
        </span>
        {paragraph.date ? (
          <span className="pg-blame-date" title={paragraph.date}>
            {relativeTime(paragraph.date)}
          </span>
        ) : null}
        <span className="pg-blame-source">
          {changeSourceLabel(paragraph.changeSource)}
        </span>
      </div>
      {attribution?.reason ? (
        <p className="pg-blame-reason" title={attribution.reason}>
          {attribution.reason}
        </p>
      ) : null}
      {!paragraph.resolved ? (
        <p className="pg-blame-refusal">
          {paragraph.refusal
            ? `${paragraph.refusal.code}: ${paragraph.refusal.message}`
            : 'No attribution could be resolved for this paragraph.'}
        </p>
      ) : null}
      <p className="pg-blame-text">
        {paragraph.text.length > 0 ? paragraph.text : '(empty paragraph)'}
      </p>
      {paragraph.sentences.length > 0 ? (
        <div className="pg-blame-actions">
          <button
            type="button"
            className="pg-small-btn"
            aria-expanded={expanded}
            aria-controls={sentencesId}
            onClick={onToggle}
          >
            {expanded
              ? 'Hide sentences'
              : `Sentences (${String(paragraph.sentences.length)})`}
          </button>
        </div>
      ) : null}
      {expanded ? (
        <ul id={sentencesId} className="pg-sentence-list">
          {paragraph.sentences.map((sentence) => (
            <SentenceRow
              key={`${sentence.paragraphId}-${String(sentence.sentenceIndex)}`}
              sentence={sentence}
              blame={blame}
            />
          ))}
        </ul>
      ) : null}
    </li>
  )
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
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())

  function toggle(key: string) {
    setExpanded((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  if (error) {
    return (
      <div className="pg-error-box" role="alert">
        <strong>Could not load authorship</strong>
        <span>{error}</span>
        <button
          type="button"
          className="pg-small-btn"
          disabled={busy}
          onClick={onRetry}
        >
          Retry
        </button>
      </div>
    )
  }

  if (loading && !blame) {
    return <p className="pg-hint">Loading attribution…</p>
  }

  if (!blame) {
    return <p className="pg-hint">No attribution available yet.</p>
  }

  const counts = new Map<string, number>()
  for (const paragraph of blame.paragraphs) {
    const key = blameAuthorKey(paragraph)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const legend = [...counts.entries()].sort(
    (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
  )

  return (
    <>
      {loading ? <p className="pg-hint">Refreshing attribution…</p> : null}
      <RefusalList refusals={blame.refusals} title="Attribution refusals" />
      {legend.length > 0 ? (
        <div
          className="pg-author-legend"
          aria-label="Authors and paragraph counts"
        >
          {legend.map(([author, count]) => (
            <span key={author} className="pg-legend-item">
              <span
                className="pg-legend-dot"
                aria-hidden="true"
                style={{ background: authorColor(author) }}
              />
              <span className="pg-legend-name">{author}</span>
              <span className="pg-legend-count">{count}</span>
            </span>
          ))}
        </div>
      ) : null}
      {blame.paragraphs.length === 0 ? (
        <p className="pg-hint">This version has no paragraphs to attribute.</p>
      ) : (
        <ul className="pg-blame-list">
          {blame.paragraphs.map((paragraph) => {
            const key = `${paragraph.storyPartName}::${paragraph.paragraphId}`
            return (
              <ParagraphBlameCard
                key={key}
                paragraph={paragraph}
                blame={blame}
                expanded={expanded.has(key)}
                onToggle={() => toggle(key)}
              />
            )
          })}
        </ul>
      )}
    </>
  )
}
