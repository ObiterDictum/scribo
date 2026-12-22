/** A draft kept as a document of its own, and how it stands with the other. */
export type DraftSummary = {
  readonly draftId: string
  readonly title: string
  readonly documentId: string
  readonly documentTitle: string
  /** Versions of the document, by number. */
  readonly startedFrom: number
  readonly combinedInto: number | null
  /** Changed since it was started or last combined. */
  readonly hasNewChanges: boolean
}

function standing({ combinedInto, hasNewChanges }: DraftSummary) {
  if (combinedInto === null)
    return hasNewChanges ? null : 'No saved changes yet'
  return hasNewChanges
    ? `Changed since it was combined into version ${String(combinedInto)}`
    : `Combined into version ${String(combinedInto)}`
}

/** Shown in a draft: what it is a draft of, and how to combine the two. */
export function DraftOf({
  draft,
  busy,
  hasUnsavedEdits,
  onOpen,
  onCombine,
}: {
  readonly draft: DraftSummary
  readonly busy: boolean
  readonly hasUnsavedEdits: boolean
  readonly onOpen: () => void
  readonly onCombine: () => void
}) {
  const state = standing(draft)
  return (
    <div className="pg-draft-of">
      <p className="pg-muted-line">
        A draft of{' '}
        <button
          type="button"
          className="pg-text-btn"
          disabled={busy}
          onClick={onOpen}
        >
          {draft.documentTitle}
        </button>
        , started from version {String(draft.startedFrom)}.
        {state && !hasUnsavedEdits ? ` ${state}.` : ''}
      </p>
      {hasUnsavedEdits ? (
        <p className="pg-muted-line">Save your edits to combine them.</p>
      ) : draft.hasNewChanges ? (
        <div>
          <button
            type="button"
            className="pg-text-btn"
            disabled={busy}
            onClick={onCombine}
          >
            Combine with {draft.documentTitle}…
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** Shown in the document the drafts were started from. */
export function SeparateDrafts({
  drafts,
  busy,
  documentFinal,
  onOpen,
  onCombine,
}: {
  readonly drafts: readonly DraftSummary[]
  readonly busy: boolean
  readonly documentFinal: boolean
  readonly onOpen: (draft: DraftSummary) => void
  readonly onCombine: (draft: DraftSummary) => void
}) {
  if (drafts.length === 0) return null
  return (
    <section className="pg-section" aria-labelledby="pg-drafts-heading">
      <h4 id="pg-drafts-heading" className="pg-subhead">
        Separate drafts
      </h4>
      <ul className="pg-tracked-list">
        {drafts.map((draft) => (
          <li key={draft.draftId} className="pg-tracked-item">
            <span className="pg-draft-title">{draft.title}</span>
            <div className="pg-tracked-meta">
              {[`From version ${String(draft.startedFrom)}`, standing(draft)]
                .filter(Boolean)
                .join(' · ')}
            </div>
            <div className="pg-draft-actions">
              <button
                type="button"
                className="pg-text-btn"
                disabled={busy}
                onClick={() => onOpen(draft)}
              >
                Open
              </button>
              {draft.hasNewChanges && !documentFinal ? (
                <button
                  type="button"
                  className="pg-text-btn"
                  disabled={busy}
                  onClick={() => onCombine(draft)}
                >
                  Combine…
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
