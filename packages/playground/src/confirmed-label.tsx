import type { ConfirmedAs, ConfirmedVersions } from './confirmed-versions'

const explanations: Record<ConfirmedAs, string> = {
  you: 'Confirmed by you, and unchanged since.',
  someone:
    'Confirmed by whoever saved it, and unchanged since. The name is what they typed.',
  'other-key':
    'This name was confirmed differently before. Ask them whether they saved this version.',
  unknown: 'Confirmed in a way that this version of Scribo cannot check.',
}

/** A small mark beside a name in the list of versions. */
export function ConfirmedMark({
  as,
}: {
  readonly as: ConfirmedAs | undefined
}) {
  if (!as || as === 'unknown') return null
  if (as === 'other-key') {
    return (
      <span className="pg-check-name" title={explanations[as]}>
        Check who saved this
      </span>
    )
  }
  return (
    <span
      className="pg-confirmed-mark"
      role="img"
      aria-label="Confirmed"
      title={explanations[as]}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M5 13l4 4L19 7"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}

export function ConfirmedInfo({
  confirmed,
  versionId,
}: {
  readonly confirmed: ConfirmedVersions | undefined
  readonly versionId: string
}) {
  if (!confirmed || confirmed.changedVersionId !== null) return null
  const as = confirmed.versions[versionId]
  if (as) return <p className="pg-info-note">{explanations[as]}</p>
  return Object.keys(confirmed.versions).length > 0 ? (
    <p className="pg-info-note">Not confirmed.</p>
  ) : null
}

export function ChangedAfterConfirming({ version }: { version: string }) {
  return (
    <p className="pg-warning-line" role="alert">
      {version}, or a milestone on it, was changed after it was confirmed. This
      history may have been altered.
    </p>
  )
}
