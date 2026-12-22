import type {
  ParagraphComparison,
  ReturnedDraftReview,
  TrackedRevision,
} from '@scribo/tracker'

import {
  Redline,
  TrackedText,
  changeKindLabel,
  formatShortDate,
  versionLabel,
} from './history-panel'

function count(total: number, singular: string, plural: string) {
  return `${String(total)} ${total === 1 ? singular : plural}`
}

function headline(review: ReturnedDraftReview) {
  const untracked =
    review.untrackedChanges.length + review.untrackedMoves.length
  if (untracked > 0) {
    return `${count(untracked, 'change was', 'changes were')} made without tracking`
  }
  return review.complete
    ? 'No untracked changes found'
    : 'Untracked changes could not be ruled out'
}

function UntrackedChange({ change }: { readonly change: ParagraphComparison }) {
  return (
    <li className={`pg-diff-paragraph is-${change.kind}`}>
      <Redline deltas={change.deltas} />
      {change.moved ? <span className="pg-diff-note">Also moved</span> : null}
      {change.formatChanged ? (
        <span className="pg-diff-note">Style changed</span>
      ) : null}
    </li>
  )
}

function RevisionList({
  title,
  revisions,
}: {
  readonly title: string
  readonly revisions: readonly TrackedRevision[]
}) {
  if (revisions.length === 0) return null
  return (
    <div className="pg-section">
      <h4 className="pg-subhead">{title}</h4>
      <ul className="pg-tracked-list">
        {revisions.map((revision, index) => (
          <li
            key={`${revision.id}-${String(index)}`}
            className="pg-tracked-item"
          >
            <div className="pg-tracked-meta">
              {changeKindLabel(revision.kind)} by{' '}
              {revision.author ?? 'Unknown author'}
              {revision.date ? ` · ${formatShortDate(revision.date)}` : ''}
            </div>
            <TrackedText kind={revision.kind} text={revision.text} />
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ReturnedDraftView({
  review,
  filename,
  versions,
  busy,
  documentFinal,
  hasUnsavedEdits,
  onChooseVersion,
  onSave,
  onCombine,
  onClose,
}: {
  readonly review: ReturnedDraftReview
  readonly filename: string
  readonly versions: readonly { readonly versionId: string }[]
  readonly busy: boolean
  readonly documentFinal: boolean
  readonly hasUnsavedEdits: boolean
  readonly onChooseVersion: (versionId: string) => void
  readonly onSave: () => void
  /** Brings the draft's changes into the current version. */
  readonly onCombine: () => void
  readonly onClose: () => void
}) {
  const { base } = review
  const baseLabel = versionLabel(versions, base.versionId)
  const unchanged = base.match === 'exact'
  const closest = base.candidates[0]
  // Candidates that tie are ordered newest first, so an older best match is real.
  const couldUndoLaterWork =
    base.versionId === review.latestVersionId &&
    closest !== undefined &&
    closest.versionId !== base.versionId
  const isBehind = base.versionId !== review.latestVersionId
  const latestLabel = versionLabel(versions, review.latestVersionId)
  const blocked = documentFinal
    ? 'This document is final, so this draft can’t be saved to it.'
    : hasUnsavedEdits
      ? 'Save or undo your own edits before saving this draft.'
      : null

  return (
    <>
      <div className="pg-returned-head">
        <button type="button" className="pg-text-btn" onClick={onClose}>
          Back to history
        </button>
        <h3 className="pg-returned-title">{filename}</h3>
        {unchanged ? (
          <p className="pg-muted-line">
            This file is identical to {baseLabel}. Nothing was changed.
          </p>
        ) : (
          <label className="pg-returned-base">
            <span>Compared with</span>
            <select
              className="pg-compare-select"
              value={base.versionId}
              disabled={busy}
              onChange={(event) => onChooseVersion(event.target.value)}
            >
              {[...versions].reverse().map((version) => (
                <option key={version.versionId} value={version.versionId}>
                  {versionLabel(versions, version.versionId)}
                </option>
              ))}
            </select>
          </label>
        )}
        {base.match === 'uncertain' ? (
          <p className="pg-warning-line">
            This file has little in common with any version. It may be a
            different document.
          </p>
        ) : !unchanged && base.match !== 'chosen' && base.ambiguous ? (
          <p className="pg-muted-line">
            More than one version fits. Check this is the one you sent.
          </p>
        ) : couldUndoLaterWork ? (
          <p className="pg-warning-line">
            This file looks like a draft of{' '}
            {versionLabel(versions, closest?.versionId)}. Saving it here could
            undo later changes.
          </p>
        ) : null}
      </div>

      {unchanged ? null : (
        <>
          <div className="pg-returned-result">
            <p className="pg-returned-headline">{headline(review)}</p>
            {review.complete ? null : (
              <p className="pg-warning-line" role="alert">
                {count(
                  review.unresolved.length,
                  'tracked change',
                  'tracked changes',
                )}{' '}
                couldn’t be read, so some untracked changes may be missing or
                misreported here.
              </p>
            )}
            <p className="pg-footnote">
              Checks wording and styles. Bold, italics, numbering, images and
              comments aren’t checked.
            </p>
          </div>

          {review.untrackedChanges.length > 0 ? (
            <div className="pg-section">
              <h4 className="pg-subhead">Not tracked</h4>
              <ul className="pg-diff-paragraphs">
                {review.untrackedChanges.map((change, index) => (
                  <UntrackedChange key={String(index)} change={change} />
                ))}
              </ul>
            </div>
          ) : null}
          {review.untrackedMoves.length > 0 ? (
            <div className="pg-section">
              <h4 className="pg-subhead">Moved without tracking</h4>
              <ul className="pg-diff-paragraphs">
                {review.untrackedMoves.map((move, index) => (
                  <li key={String(index)} className="pg-diff-paragraph">
                    <p className="pg-redline">{move.text}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {review.overlaps.length > 0 ? (
            <div className="pg-section">
              <h4 className="pg-subhead">Also changed in newer versions</h4>
              <ul className="pg-diff-paragraphs">
                {review.overlaps.map((overlap, index) => (
                  <li key={String(index)} className="pg-diff-paragraph">
                    <span className="pg-diff-note">Returned draft</span>
                    <p className="pg-redline">
                      {overlap.returnedText || '(removed)'}
                    </p>
                    <span className="pg-diff-note">Current version</span>
                    <p className="pg-redline">
                      {overlap.latestText || '(removed)'}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <RevisionList
            title="Tracked changes"
            revisions={review.trackedChanges}
          />
          <RevisionList
            title={`Tracked in ${baseLabel}, no longer in this draft`}
            revisions={review.settledChanges}
          />

          <div className="pg-returned-save">
            {blocked ? (
              <p className="pg-muted-line">{blocked}</p>
            ) : isBehind ? (
              <>
                <p className="pg-muted-line">
                  Newer versions were saved after {baseLabel}. You can bring
                  this draft’s changes into {latestLabel}.
                </p>
                <button
                  type="button"
                  className="pg-text-btn"
                  disabled={busy}
                  onClick={onCombine}
                >
                  Combine with {latestLabel}…
                </button>
              </>
            ) : (
              <button
                type="button"
                className="pg-text-btn"
                disabled={busy}
                onClick={onSave}
              >
                Save as new version
              </button>
            )}
          </div>
        </>
      )}
    </>
  )
}
