import { useEffect, useState } from 'react'

import { sentSentence } from './returned-draft-view'
import type { SentSummary } from './sent-copies'

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])
}

export function MaybeReturned({
  filename,
  title,
  sendings,
  versions,
  onCheck,
  onOpen,
  onClose,
}: {
  readonly filename: string
  readonly title: string
  readonly sendings: readonly SentSummary[]
  readonly versions: readonly { readonly versionId: string }[]
  onCheck(): void
  onOpen(): void
  onClose(): void
}) {
  useEscape(onClose)
  const heading = `Is this ${title} coming back?`
  return (
    <div className="pg-modal-backdrop" role="presentation">
      <div
        className="pg-modal pg-encryption-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={heading}
      >
        <div className="pg-encryption">
          <h2 className="pg-modal-title">{heading}</h2>
          <p>
            {filename} reads much like {title}.{' '}
            {sentSentence(sendings, versions)}
          </p>
          <div className="pg-encryption-actions">
            <button type="button" className="pg-text-btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="pg-text-btn" onClick={onOpen}>
              No, open it separately
            </button>
            <button
              type="button"
              className="pg-primary-btn"
              autoFocus
              onClick={onCheck}
            >
              Yes, check what changed
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function FilePassword({
  filename,
  wasWrong,
  onSubmit,
  onClose,
}: {
  readonly filename: string
  readonly wasWrong: boolean
  onSubmit(password: string): void
  onClose(): void
}) {
  const [password, setPassword] = useState('')
  useEscape(onClose)
  return (
    <div className="pg-modal-backdrop" role="presentation">
      <div
        className="pg-modal pg-encryption-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Enter the password"
      >
        <form
          className="pg-encryption"
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit(password)
          }}
        >
          <h2 className="pg-modal-title">Enter the password</h2>
          <p>{filename} is protected. Ask whoever sent it for the password.</p>
          <label className="pg-field">
            Password
            <input
              className="pg-input"
              autoComplete="off"
              autoFocus
              spellCheck={false}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {wasWrong ? (
            <p className="pg-warning-line" role="alert">
              That password isn’t right. Check it and try again.
            </p>
          ) : null}
          <div className="pg-encryption-actions">
            <button type="button" className="pg-text-btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="pg-primary-btn"
              disabled={password.trim() === ''}
            >
              Open
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
