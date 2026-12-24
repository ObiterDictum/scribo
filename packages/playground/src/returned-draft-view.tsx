import type {
  ParagraphComparison,
  ReturnedDraftReview,
  TrackedRevision,
} from 'stet'

import {
  Redline,
  TrackedText,
  changeKindLabel,
  formatShortDate,
  versionLabel,
} from './history-panel'
import { ConfirmedMark } from './confirmed-label'
import type { ReturnedCheck, ReturnedHistory } from './returned-copies'
import { recipientsOf } from './send-dialog'
import type { SentSummary } from './sent-copies'

type Versions = readonly { readonly versionId: string }[]

const lower = (label: string) => label.replace(/^V/u, 'v')

export function sentSentence(
  sendings: readonly SentSummary[],
  versions: Versions,
) {
  const first = sendings[0]
  if (!first) return ''
  const label = lower(versionLabel(versions, first.versionId))
  const to = sendings.map(
    (sending) =>
      `to ${recipientsOf(sending)} on ${formatShortDate(sending.sentAt)}`,
  )
  const all =
    to.length === 1 ? to[0]! : `${to.slice(0, -1).join(', ')} and ${to.at(-1)!}`
  return `You sent ${label === 'version' ? 'it' : label} ${all}.`
}

function count(total: number, singular: string, plural: string) {
  return `${String(total)} ${total === 1 ? singular : plural}`
}

function headline(
  review: ReturnedDraftReview,
  outcome: ReturnedCheck['outcome'],
) {
  if (outcome === 'same-wording') return 'No changes to the wording or styles'
  const untracked =
    review.untrackedChanges.length + review.untrackedMoves.length
  if (untracked > 0) {
    return `${count(untracked, 'change was', 'changes were')} made without tracking`
  }
  return review.complete
    ? 'No untracked changes found'
    : 'Untracked changes could not be ruled out'
}

function outcomeSentence(outcome: ReturnedCheck['outcome']) {
  switch (outcome) {
    case 'identical':
      return 'It came back unchanged.'
    case 'same-wording':
      return 'It was saved again, but the wording came back the same.'
    case 'changed':
      return 'It came back changed.'
    case 'unclear':
      return 'Scribo can’t tell whether everything in it is the same.'
  }
}

function sinceSentence(outcome: ReturnedCheck['outcome'], label: string) {
  switch (outcome) {
    case 'identical':
      return `It is the same as ${label}.`
    case 'same-wording':
      return `The wording is the same as ${label}.`
    case 'changed':
      return `It has changed since ${label}.`
    case 'unclear':
      return outcomeSentence(outcome)
  }
}

function HistoryCheck({ history }: { readonly history: ReturnedHistory }) {
  const { state, newVersions, newMilestones } = history
  return (
    <div className="pg-section">
      <h4 className="pg-subhead">History in this file</h4>
      {state === 'altered' ? (
        <p className="pg-warning-line" role="alert">
          The history in this file doesn’t match yours. A version you both hold
          was altered, or its record was. Your own history is unchanged.
        </p>
      ) : state === 'unclear' ? (
        <p className="pg-warning-line">
          Too many versions were left out of this file to check its history
          against yours.
        </p>
      ) : (
        <p className="pg-muted-line">
          Every version you both hold matches.
          {state === 'both-changed'
            ? ' You have both saved new versions since.'
            : ''}
        </p>
      )}
      {newVersions.length > 0 ? (
        <>
          <p className="pg-muted-line">
            {count(newVersions.length, 'version is', 'versions are')} new to
            you. Saving adds only the latest.
          </p>
          <ul className="pg-tracked-list">
            {newVersions.map((version, index) => (
              <li key={String(index)} className="pg-tracked-meta">
                {version.authorName}
                <ConfirmedMark as={version.confirmed ?? undefined} /> ·{' '}
                {formatShortDate(version.createdAt)}
                {version.confirmed === null ? ' · Not confirmed' : ''}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {newMilestones.length > 0 ? (
        <p className="pg-muted-line">
          New {newMilestones.length === 1 ? 'milestone' : 'milestones'}:{' '}
          {newMilestones.join(', ')}. Saving doesn’t add{' '}
          {newMilestones.length === 1 ? 'it' : 'them'} to your history.
        </p>
      ) : null}
    </div>
  )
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
  check,
  filename,
  versions,
  busy,
  documentFinal,
  hasUnsavedEdits,
  onChooseVersion,
  onSave,
  onCombine,
  onOpenSeparately,
  onClose,
}: {
  readonly check: ReturnedCheck
  readonly filename: string
  readonly versions: Versions
  readonly busy: boolean
  readonly documentFinal: boolean
  readonly hasUnsavedEdits: boolean
  readonly onChooseVersion: (versionId: string) => void
  readonly onSave: () => void
  /** Brings the draft's changes into the current version. */
  readonly onCombine: () => void
  readonly onOpenSeparately: (() => void) | null
  readonly onClose: () => void
}) {
  const { review, outcome, sendings, comments, history, otherDocument } = check
  const { base } = review
  const baseLabel = versionLabel(versions, base.versionId)
  const unchanged = outcome === 'identical'
  const sentVersionId = sendings[0]?.versionId
  const place = (id: string | undefined) =>
    versions.findIndex(({ versionId }) => versionId === id)
  const isOtherBase =
    sentVersionId !== undefined && sentVersionId !== base.versionId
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
        {otherDocument ? (
          <p className="pg-warning-line" role="alert">
            You sent this file from “{otherDocument}”, not from this document.
          </p>
        ) : null}
        {sendings.length > 0 ? (
          <p className="pg-returned-sent" role="status">
            {sentSentence(sendings, versions)}{' '}
            <strong>
              {isOtherBase
                ? sinceSentence(outcome, lower(baseLabel))
                : outcomeSentence(outcome)}
            </strong>
          </p>
        ) : null}
        {unchanged && sendings.length > 0 ? null : unchanged ? (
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
        {!unchanged &&
        isOtherBase &&
        place(base.versionId) > place(sentVersionId) ? (
          <p className="pg-muted-line">
            {baseLabel} was saved after you sent it. Choose{' '}
            {lower(versionLabel(versions, sentVersionId))} to see everything
            that changed since then.
          </p>
        ) : null}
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

      {history ? <HistoryCheck history={history} /> : null}

      {unchanged ? null : (
        <>
          <div className="pg-returned-result">
            <p className="pg-returned-headline">{headline(review, outcome)}</p>
            {review.trackedChanges.length > 0 ? (
              <p className="pg-muted-line">
                {count(
                  review.trackedChanges.length,
                  'tracked change is',
                  'tracked changes are',
                )}{' '}
                listed below.
              </p>
            ) : null}
            {comments.now === comments.before ? null : (
              <p className="pg-muted-line">
                It has {count(comments.now, 'comment', 'comments')}. {baseLabel}{' '}
                has {comments.before === 0 ? 'none' : String(comments.before)}.
              </p>
            )}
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
              what comments say aren’t checked.
            </p>
            {history ? null : (
              <p className="pg-footnote">
                A Word file can’t be confirmed, as it doesn’t prove who changed
                it.
              </p>
            )}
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
      {onOpenSeparately ? (
        <p className="pg-footnote">
          Not a copy of this document?{' '}
          <button
            type="button"
            className="pg-text-btn"
            disabled={busy}
            onClick={onOpenSeparately}
          >
            Open it separately
          </button>
        </p>
      ) : null}
    </>
  )
}
