import { useEffect, useState, type FormEvent, type ReactNode } from 'react'

import { relativeTime } from './history-panel'

export type LibraryState =
  | { readonly isLocked: true }
  | {
      readonly isLocked: false
      readonly isEncrypted: boolean
      /** Whether this computer can keep the key. */
      readonly opensByItself: boolean
      readonly unsavedEditsKey: string | null
      /** Unencrypted documents left where Scribo used to keep them. */
      readonly oldCopies: number
      readonly oldFolder: string
      readonly backup: BackupState | null
    }
export type BackupState = {
  readonly folder: string
  /** When everything had last been backed up. */
  readonly completedAt: string | null
  /** Why the last try did not work. */
  readonly problem: string | null
}
export type OpenLibraryState = Extract<LibraryState, { isLocked: false }>

const DAY = 24 * 60 * 60 * 1_000

/** A drive that is only away for a while is nothing to bother anyone with. */
export const isBehind = ({ problem, completedAt }: BackupState) =>
  problem !== null &&
  (completedAt === null || Date.now() - Date.parse(completedAt) > DAY)

const CHECKED_AT = 'scribo.recoveryCodeCheckedAt'
const CHECK_EVERY = 90 * DAY
const CODE = /(?:[0-9A-Z]{4}[ -]){6}[0-9A-Z]{4}/i

function isCheckDue(): boolean {
  try {
    const checkedAt = Number(window.localStorage.getItem(CHECKED_AT))
    if (checkedAt === 0) noteChecked()
    return checkedAt !== 0 && Date.now() - checkedAt > CHECK_EVERY
  } catch {
    return false
  }
}

function noteChecked() {
  try {
    window.localStorage.setItem(CHECKED_AT, String(Date.now()))
  } catch {
    // Then it is not asked for either.
  }
}

export async function ask<T>(
  what: string,
  fields: Readonly<Record<string, string>> = {},
): Promise<T> {
  const response = await fetch(`/api/library/${what}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  })
  const body = (await response.json()) as T & {
    readonly error?: string
    readonly code?: string
  }
  if (response.ok) return body
  throw new Error(
    body.code === 'wrong_recovery_code'
      ? 'That code isn’t right. Check it and try again.'
      : (body.error ?? 'That did not work.'),
  )
}

/** As the library reads it, so that small slips in typing do not matter. */
const lettersOf = (code: string) =>
  code
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')

export function CodeField({
  value,
  onChange,
}: {
  readonly value: string
  onChange(code: string): void
}) {
  return (
    <>
      <label className="pg-field">
        Recovery code
        <input
          className="pg-input"
          autoComplete="off"
          autoFocus
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      <label className="pg-text-btn pg-code-file">
        Use the file I saved
        <input
          type="file"
          accept=".txt,text/plain"
          onChange={(event) => {
            void event.target.files?.[0]?.text().then((text) => {
              onChange(CODE.exec(text)?.[0] ?? '')
            })
          }}
        />
      </label>
    </>
  )
}

/** Runs one request at a time, and keeps what went wrong with it. */
export function useRequest() {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  async function run(work: () => Promise<void>) {
    setBusy(true)
    setProblem(null)
    try {
      await work()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return { busy, problem, run }
}

/** Shown in place of everything else until the library can be opened. */
export function UnlockLibrary({ onUnlock }: { onUnlock(): Promise<void> }) {
  const [code, setCode] = useState('')
  const { busy, problem, run } = useRequest()
  return (
    <main className="pg-unlock">
      <form
        className="pg-encryption"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            await ask('unlock', { recoveryCode: code })
            noteChecked()
            await onUnlock()
          })
        }}
      >
        <h1 className="pg-modal-title">Enter your recovery code</h1>
        <p>
          Your documents are encrypted, and this computer doesn’t have the key
          to open them.
        </p>
        <CodeField value={code} onChange={setCode} />
        {problem ? (
          <p className="pg-warning-line" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="pg-encryption-actions">
          <button
            type="submit"
            className="pg-primary-btn"
            disabled={busy || code.trim() === ''}
          >
            Open my documents
          </button>
        </div>
      </form>
    </main>
  )
}

/** A line above the history, only when there is something to do. */
export function LibraryBar({
  library,
  onEncryption,
  onBackup,
}: {
  readonly library: LibraryState
  onEncryption(): void
  onBackup(): void
}) {
  const [checkDue] = useState(isCheckDue)
  if (library.isLocked) return null
  const { isEncrypted, backup } = library
  let text: string
  let action: string
  let open = onBackup
  if (!isEncrypted || checkDue) {
    text = isEncrypted
      ? 'Do you still have your recovery code?'
      : 'Not encrypted yet'
    action = isEncrypted ? 'Check it' : 'Set up'
    open = onEncryption
  } else if (!backup) {
    text = 'Not backed up yet'
    action = 'Set up'
  } else if (isBehind(backup)) {
    text = backup.completedAt
      ? `Last backed up ${relativeTime(backup.completedAt)}`
      : 'The first backup didn’t finish'
    action = 'See why'
  } else return null
  return (
    <div className="pg-encryption-bar">
      <span>{text}</span>
      <button type="button" className="pg-text-btn" onClick={open}>
        {action}
      </button>
    </div>
  )
}

export function EncryptionInfo({
  library,
  onOpen,
}: {
  readonly library: LibraryState
  onOpen(): void
}) {
  if (library.isLocked) return null
  return (
    <section className="pg-info-block">
      <h4 className="pg-subhead">Your documents on this computer</h4>
      <p className="pg-info-line">
        {library.isEncrypted ? 'Encrypted' : 'Not encrypted yet'}
      </p>
      <button type="button" className="pg-text-btn" onClick={onOpen}>
        {library.isEncrypted ? 'Recovery code…' : 'Set up encryption…'}
      </button>
    </section>
  )
}

function saveAsFile(code: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob(
      [
        `Recovery code for your Stet library\n\n${code}\n\n`,
        'Scribo, and any other app that uses this library, asks for this code if\n',
        'this computer can no longer open it. Keep it somewhere else, such as a\n',
        'password manager, a USB stick or on paper. Anyone who has both this code\n',
        'and a copy of the library can read your documents.\n',
      ],
      { type: 'text/plain' },
    ),
  )
  link.download = 'Stet recovery code.txt'
  link.click()
  URL.revokeObjectURL(link.href)
}

type Step = 'start' | 'keep' | 'confirm' | 'done'

export function EncryptionDialog({
  library,
  onChange,
  onClose,
}: {
  readonly library: LibraryState
  onChange(): Promise<void>
  onClose(): void
}) {
  // What it was when this was opened, as it changes along the way.
  const [wasEncrypted] = useState(!library.isLocked && library.isEncrypted)
  const [step, setStep] = useState<Step>('start')
  const [newCode, setNewCode] = useState('')
  const [typed, setTyped] = useState('')
  const [copied, setCopied] = useState(false)
  const [checked, setChecked] = useState(false)
  const { busy, problem, run } = useRequest()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  if (library.isLocked) return null
  const open: OpenLibraryState = library

  const makeCode = () =>
    run(async () => {
      const { recoveryCode } = await ask<{ recoveryCode: string }>('new-code')
      setNewCode(recoveryCode)
      setTyped('')
      setStep('keep')
    })

  const finish = () =>
    run(async () => {
      if (lettersOf(typed) !== lettersOf(newCode)) {
        throw new Error('That isn’t the code you were shown.')
      }
      await ask(wasEncrypted ? 'replace-code' : 'encrypt', {
        recoveryCode: newCode,
      })
      noteChecked()
      await onChange()
      setStep('done')
    })

  const check = () =>
    run(async () => {
      setChecked(false)
      const { isRight } = await ask<{ isRight: boolean }>('check-code', {
        recoveryCode: typed,
      })
      if (!isRight) {
        throw new Error('That code doesn’t open your documents.')
      }
      noteChecked()
      setChecked(true)
    })

  let title: string
  let body: ReactNode
  let actions: ReactNode
  let submit: () => Promise<void>
  if (step === 'start' && wasEncrypted) {
    title = 'Recovery code'
    body = (
      <>
        <p>
          Check that you still have your recovery code. If you’ve lost it, make
          a new one now, while you can still open your documents.
        </p>
        <CodeField value={typed} onChange={setTyped} />
        {checked ? <p role="status">That’s the right code.</p> : null}
      </>
    )
    submit = check
    actions = (
      <>
        <button
          type="button"
          className="pg-text-btn"
          disabled={busy}
          onClick={() => void makeCode()}
        >
          Make a new code
        </button>
        <button
          type="submit"
          className="pg-primary-btn"
          disabled={busy || typed.trim() === ''}
        >
          Check
        </button>
      </>
    )
  } else if (step === 'start') {
    title = 'Encrypt your documents'
    body = (
      <>
        <p>
          Every document and version Scribo keeps on this computer will be
          encrypted, so a copy of the files is no use to anyone else.
        </p>
        <p>
          {open.opensByItself
            ? 'They’ll open as usual when you’re signed in. If something happens to this computer’s key, you’ll need a recovery code, so save that first.'
            : 'This computer has nowhere safe to keep the key, so Scribo will ask for your recovery code each time it starts.'}
        </p>
        <p>Word files you save elsewhere aren’t encrypted.</p>
      </>
    )
    submit = makeCode
    actions = (
      <button type="submit" className="pg-primary-btn" disabled={busy}>
        Get my recovery code
      </button>
    )
  } else if (step === 'keep') {
    title = 'Save your recovery code'
    body = (
      <>
        <p className="pg-recovery-code">{newCode}</p>
        <div className="pg-encryption-links">
          <button
            type="button"
            className="pg-text-btn"
            onClick={() => {
              void navigator.clipboard
                .writeText(newCode)
                .then(() => setCopied(true))
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            type="button"
            className="pg-text-btn"
            onClick={() => saveAsFile(newCode)}
          >
            Save as a file
          </button>
        </div>
        <p>
          Keep it somewhere other than this computer, such as a password manager
          or on paper. If you lose both this code and the computer’s key, nobody
          can open your documents.
        </p>
        {wasEncrypted ? (
          <p>Your old code keeps working until you finish the next step.</p>
        ) : null}
      </>
    )
    submit = async () => setStep('confirm')
    actions = (
      <button type="submit" className="pg-primary-btn">
        I’ve saved it
      </button>
    )
  } else if (step === 'confirm') {
    title = 'Check that it works'
    body = (
      <>
        <p>Enter the code from where you saved it.</p>
        <CodeField value={typed} onChange={setTyped} />
      </>
    )
    submit = finish
    actions = (
      <>
        <button
          type="button"
          className="pg-text-btn"
          disabled={busy}
          onClick={() => setStep('keep')}
        >
          Back
        </button>
        <button
          type="submit"
          className="pg-primary-btn"
          disabled={busy || typed.trim() === ''}
        >
          {busy
            ? 'Encrypting…'
            : wasEncrypted
              ? 'Use this code'
              : 'Turn on encryption'}
        </button>
      </>
    )
  } else {
    title = wasEncrypted
      ? 'Your new code is ready'
      : 'Your documents are encrypted'
    body =
      open.oldCopies > 0 ? (
        <>
          <p>
            An earlier version of Scribo left unencrypted copies of{' '}
            {open.oldCopies === 1
              ? 'a document'
              : `${String(open.oldCopies)} documents`}{' '}
            in {open.oldFolder}.
          </p>
          <button
            type="button"
            className="pg-text-btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const { left } = await ask<{ left: number }>(
                  'delete-old-copies',
                )
                await onChange()
                if (left > 0) {
                  throw new Error(
                    `${String(left)} could not be matched with your documents here, so they were left alone.`,
                  )
                }
              })
            }
          >
            Delete the old copies
          </button>
        </>
      ) : (
        <p>
          {wasEncrypted
            ? 'The old one no longer opens your documents.'
            : 'You can carry on as before.'}
        </p>
      )
    submit = async () => onClose()
    actions = (
      <button type="submit" className="pg-primary-btn" disabled={busy}>
        Done
      </button>
    )
  }

  return (
    <div className="pg-modal-backdrop" role="presentation">
      <div
        className="pg-modal pg-encryption-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <form
          className="pg-encryption"
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            void submit()
          }}
        >
          <h2 className="pg-modal-title">{title}</h2>
          {body}
          {problem ? (
            <p className="pg-warning-line" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="pg-encryption-actions">
            {step === 'done' ? null : (
              <button
                type="button"
                className="pg-text-btn"
                disabled={busy}
                onClick={onClose}
              >
                {step === 'start' && wasEncrypted ? 'Close' : 'Not now'}
              </button>
            )}
            {actions}
          </div>
        </form>
      </div>
    </div>
  )
}
