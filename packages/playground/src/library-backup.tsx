import { useEffect, useState, type ReactNode } from 'react'

import { formatTimestamp, relativeTime } from './history-panel'
import {
  CodeField,
  ask,
  useRequest,
  type LibraryState,
  type OpenLibraryState,
} from './library-encryption'

type DeletedDocument = {
  readonly key: string
  readonly title: string
  readonly deletedAt: string | null
  readonly keptUntil: string | null
}

type FoundBackup = {
  readonly folder: string
  readonly name: string
  readonly updatedAt: string | null
  readonly documents: number
}

type Restored = {
  readonly restored: readonly string[]
  readonly alreadyThere: readonly string[]
  readonly incomplete: readonly string[]
  readonly missing: number
}

const documents = (count: number) =>
  count === 1 ? '1 document' : `${String(count)} documents`

/** The last part of a path, or all of it for a drive such as `E:\\`. */
const nameOf = (folder: string) =>
  /([^/\\]+)[/\\]?$/.exec(folder)?.[1] ?? folder

const dateOf = (at: string) =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })

function Dialog({
  title,
  busy,
  problem,
  onSubmit,
  onClose,
  actions,
  children,
}: {
  readonly title: string
  readonly busy: boolean
  readonly problem: string | null
  onSubmit(): void
  onClose(): void
  readonly actions: ReactNode
  readonly children: ReactNode
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])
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
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit()
          }}
        >
          <h2 className="pg-modal-title">{title}</h2>
          {children}
          {problem ? (
            <p className="pg-warning-line" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="pg-encryption-actions">{actions}</div>
        </form>
      </div>
    </div>
  )
}

function Choice({
  name,
  checked,
  onChoose,
  children,
}: {
  readonly name: string
  readonly checked: boolean
  onChoose(): void
  readonly children: ReactNode
}) {
  return (
    <label className="pg-backup-choice">
      <input type="radio" name={name} checked={checked} onChange={onChoose} />
      <span>{children}</span>
    </label>
  )
}

function FolderField({
  value,
  onChange,
}: {
  readonly value: string
  onChange(folder: string): void
}) {
  return (
    <label className="pg-field">
      Where the folder is
      <input
        className="pg-input"
        autoFocus
        spellCheck={false}
        placeholder="The whole path, as your computer shows it"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

export function BackupInfo({
  library,
  onOpen,
}: {
  readonly library: LibraryState
  onOpen(): void
}) {
  if (library.isLocked || !library.isEncrypted) return null
  const { backup } = library
  return (
    <section className="pg-info-block">
      <h4 className="pg-subhead">Backup</h4>
      <p className="pg-info-line">
        {!backup
          ? 'Not backed up yet'
          : backup.completedAt
            ? `Backed up ${relativeTime(backup.completedAt)}`
            : 'Not finished yet'}
      </p>
      <button type="button" className="pg-text-btn" onClick={onOpen}>
        {backup ? 'Backup…' : 'Set up a backup…'}
      </button>
    </section>
  )
}

function ChooseFolder({
  onDone,
  onRestore,
  onClose,
}: {
  onDone(): Promise<void>
  onRestore(): void
  onClose(): void
}) {
  const [suggested, setSuggested] = useState<readonly string[] | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [other, setOther] = useState('')
  const { busy, problem, run } = useRequest()
  useEffect(() => {
    ask<{ folders: readonly string[] }>('backup-folders')
      .then(({ folders }) => {
        setSuggested(folders)
        setChosen(folders[0] ?? null)
      })
      .catch(() => setSuggested([]))
  }, [])
  if (!suggested) return null
  const folder = chosen ?? other
  return (
    <Dialog
      title="Back up your documents"
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() =>
        void run(async () => {
          await ask('start-backup', { folder })
          await onDone()
        })
      }
      actions={
        <>
          <button
            type="button"
            className="pg-text-btn"
            disabled={busy}
            onClick={onClose}
          >
            Not now
          </button>
          <button
            type="submit"
            className="pg-primary-btn"
            disabled={busy || folder.trim() === ''}
          >
            {busy ? 'Backing up…' : 'Start backing up'}
          </button>
        </>
      }
    >
      <p>
        Scribo keeps an encrypted copy of your documents and their history, and
        adds to it each time you save. If something happens to this computer,
        you can get everything back with your recovery code.
      </p>
      {suggested.length > 0 ? (
        <fieldset className="pg-backup-choices">
          <legend>Where should it go?</legend>
          {suggested.map((each) => (
            <Choice
              key={each}
              name="backup-folder"
              checked={chosen === each}
              onChoose={() => setChosen(each)}
            >
              {nameOf(each)}
              <small>{each}</small>
            </Choice>
          ))}
          <Choice
            name="backup-folder"
            checked={chosen === null}
            onChoose={() => setChosen(null)}
          >
            Another folder
          </Choice>
        </fieldset>
      ) : null}
      {chosen === null ? (
        <FolderField value={other} onChange={setOther} />
      ) : null}
      <p>
        Choose a USB stick, a network drive or a folder that syncs, such as
        OneDrive. A folder that is only on this computer would be lost with it.
      </p>
      <button type="button" className="pg-text-btn" onClick={onRestore}>
        Restore a backup instead…
      </button>
    </Dialog>
  )
}

function DeletedDocuments({ onChange }: { onChange(): Promise<void> }) {
  const [found, setFound] = useState<readonly DeletedDocument[]>([])
  const { busy, problem, run } = useRequest()
  const load = async () => {
    const result = await ask<{ documents: readonly DeletedDocument[] }>(
      'deleted',
    )
    setFound(result.documents)
  }
  useEffect(() => {
    // If the backup is not there, that is said above.
    load().catch(() => undefined)
  }, [])
  if (found.length === 0) return null
  return (
    <>
      <p>No longer in Scribo, but still in your backup:</p>
      <ul className="pg-deleted-list">
        {found.map(({ key, title, keptUntil }) => (
          <li key={key}>
            <span>{title || 'Untitled'}</span>
            <small className="pg-footnote">
              {keptUntil
                ? `Until ${dateOf(keptUntil)}`
                : 'Kept until you decide'}
            </small>
            <button
              type="button"
              className="pg-text-btn"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await ask('bring-back', { key })
                  await load()
                  await onChange()
                })
              }
            >
              Bring back
            </button>
            <button
              type="button"
              className="pg-text-btn"
              disabled={busy}
              onClick={() => {
                const question = `Delete “${title || 'Untitled'}” and its history from your backup? This can’t be undone.`
                if (!window.confirm(question)) return
                void run(async () => {
                  await ask('delete-for-good', { key })
                  await load()
                })
              }}
            >
              Delete now
            </button>
          </li>
        ))}
      </ul>
      {problem ? (
        <p className="pg-warning-line" role="alert">
          {problem}
        </p>
      ) : null}
    </>
  )
}

export function BackupDialog({
  library,
  onChange,
  onRestore,
  onClose,
}: {
  readonly library: OpenLibraryState
  onChange(): Promise<void>
  onRestore(): void
  onClose(): void
}) {
  const [isChoosing, setChoosing] = useState(false)
  const { busy, problem, run } = useRequest()
  const { backup } = library
  if (!backup || isChoosing) {
    return (
      <ChooseFolder
        onDone={async () => {
          await onChange()
          setChoosing(false)
        }}
        onRestore={onRestore}
        onClose={onClose}
      />
    )
  }
  return (
    <Dialog
      title="Backup"
      busy={busy}
      problem={problem ?? backup.problem}
      onClose={onClose}
      onSubmit={onClose}
      actions={
        <>
          <button
            type="button"
            className="pg-text-btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await ask('back-up-now')
                await onChange()
              })
            }
          >
            {busy ? 'Backing up…' : 'Back up now'}
          </button>
          <button type="submit" className="pg-primary-btn" disabled={busy}>
            Done
          </button>
        </>
      }
    >
      <p>
        {backup.completedAt ? (
          <span title={formatTimestamp(backup.completedAt)}>
            Backed up {relativeTime(backup.completedAt)}
          </span>
        ) : (
          'Not finished yet'
        )}
        , in <span title={backup.folder}>{nameOf(backup.folder)}</span>
      </p>
      <DeletedDocuments onChange={onChange} />
      <div className="pg-encryption-links">
        <button
          type="button"
          className="pg-text-btn"
          disabled={busy}
          onClick={() => setChoosing(true)}
        >
          Use another folder
        </button>
        <button
          type="button"
          className="pg-text-btn"
          disabled={busy}
          onClick={() => {
            const question =
              'Stop backing up? The backup you have stays where it is.'
            if (!window.confirm(question)) return
            void run(async () => {
              await ask('stop-backup')
              await onChange()
              onClose()
            })
          }}
        >
          Stop backing up
        </button>
      </div>
    </Dialog>
  )
}

export function RestoreDialog({
  onChange,
  onClose,
}: {
  onChange(): Promise<void>
  onClose(): void
}) {
  const [found, setFound] = useState<readonly FoundBackup[] | null>(null)
  const [chosen, setChosen] = useState<FoundBackup | null>(null)
  const [folder, setFolder] = useState('')
  const [code, setCode] = useState('')
  const [result, setResult] = useState<Restored | null>(null)
  const { busy, problem, run } = useRequest()

  const look = async (where: string) => {
    const { backups } = await ask<{ backups: readonly FoundBackup[] }>(
      'find-backups',
      { folder: where },
    )
    setFound(backups)
    setChosen(backups[0] ?? null)
    return backups.length
  }
  useEffect(() => {
    look('').catch(() => setFound([]))
  }, [])
  if (!found) return null

  if (result) {
    const { restored, alreadyThere, incomplete, missing } = result
    return (
      <Dialog
        title={
          restored.length > 0
            ? `${documents(restored.length)} restored`
            : 'Nothing new to restore'
        }
        busy={busy}
        problem={problem}
        onClose={onClose}
        onSubmit={onClose}
        actions={
          <button type="submit" className="pg-primary-btn">
            Done
          </button>
        }
      >
        {alreadyThere.length > 0 ? (
          <p>
            {documents(alreadyThere.length)} already here, and left as{' '}
            {alreadyThere.length === 1 ? 'it was' : 'they were'}.
          </p>
        ) : null}
        {incomplete.length > 0 ? (
          <p>The latest versions are missing from: {incomplete.join(', ')}.</p>
        ) : null}
        {missing > 0 ? (
          <p>
            {documents(missing)} couldn’t be read. If the folder is still
            syncing, wait until it has finished and restore again.
          </p>
        ) : null}
        <p>To keep them safe on this computer too, set up a backup here.</p>
      </Dialog>
    )
  }

  return (
    <Dialog
      title="Restore a backup"
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() =>
        void run(async () => {
          if (!chosen) {
            if ((await look(folder)) === 0) {
              throw new Error('There’s no backup in that folder.')
            }
            return
          }
          setResult(
            await ask<Restored>('restore', {
              folder: chosen.folder,
              name: chosen.name,
              recoveryCode: code,
            }),
          )
          await onChange()
        })
      }
      actions={
        <>
          <button
            type="button"
            className="pg-text-btn"
            disabled={busy}
            onClick={onClose}
          >
            Not now
          </button>
          <button
            type="submit"
            className="pg-primary-btn"
            disabled={busy || (chosen ? code : folder).trim() === ''}
          >
            {!chosen ? 'Find backup' : busy ? 'Restoring…' : 'Restore'}
          </button>
        </>
      }
    >
      {found.length > 0 ? (
        <fieldset className="pg-backup-choices">
          <legend>Which backup?</legend>
          {found.map((each) => (
            <Choice
              key={`${each.folder} ${each.name}`}
              name="backup"
              checked={chosen === each}
              onChoose={() => setChosen(each)}
            >
              {nameOf(each.folder)}
              <small>
                {documents(each.documents)}
                {each.updatedAt ? `, ${relativeTime(each.updatedAt)}` : ''}
              </small>
            </Choice>
          ))}
          <Choice
            name="backup"
            checked={chosen === null}
            onChoose={() => setChosen(null)}
          >
            Look in another folder
          </Choice>
        </fieldset>
      ) : (
        <p>Connect the drive or open the synced folder your backup is in.</p>
      )}
      {chosen ? (
        <CodeField value={code} onChange={setCode} />
      ) : (
        <FolderField value={folder} onChange={setFolder} />
      )}
      <p>Documents you already have here stay as they are.</p>
    </Dialog>
  )
}
