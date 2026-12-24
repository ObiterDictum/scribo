import { useEffect, useState, type FormEvent } from 'react'

import { formatShortDate, versionLabel } from './history-panel'
import { useRequest } from './library-encryption'
import type { Included, SentSummary } from './sent-copies'

type Version = {
  readonly versionId: string
  readonly authorName: string
  readonly createdAt: string
  readonly reason: string | null
}
type VersionContents = {
  readonly versionId: string
  readonly comments: number
  readonly trackedChanges: number
}

export type Sending = {
  readonly included: Included
  readonly versionIds: readonly string[]
  readonly recipients: readonly string[]
  readonly note: string
  readonly password: string | null
  readonly alreadySent: boolean
}

const count = (total: number, one: string, many: string) =>
  `${String(total)} ${total === 1 ? one : many}`

function joined(items: readonly string[]) {
  return items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1)!}`
}

export const recipientsOf = ({ recipients }: Pick<SentSummary, 'recipients'>) =>
  joined(recipients)

export function sentWhat({ included, versionIds }: SentSummary) {
  if (included === 'document') return ''
  return included === 'full-history'
    ? ', with the full history'
    : `, with ${count(versionIds.length, 'version', 'versions')}`
}

export function SentMarks({ sent }: { readonly sent: readonly SentSummary[] }) {
  if (sent.length === 0) return null
  return (
    <ul className="pg-version-milestones">
      {sent.map((sending) => (
        <li key={sending.id} className="pg-milestone-line pg-sent-line">
          Sent to {recipientsOf(sending)}
          {sentWhat(sending)} · {formatShortDate(sending.sentAt)}
          {sending.note ? (
            <span className="pg-sent-note">{sending.note}</span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

function markup({ comments, trackedChanges }: VersionContents) {
  return joined([
    ...(comments > 0 ? [count(comments, 'comment', 'comments')] : []),
    ...(trackedChanges > 0
      ? [count(trackedChanges, 'tracked change', 'tracked changes')]
      : []),
  ])
}

function readRecipients(text: string) {
  return [
    ...new Set(
      text
        .split(/[;\n]/u)
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ]
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const answer = (await response.json()) as T & { readonly error?: string }
  if (!response.ok) throw new Error(answer.error ?? 'That did not work.')
  return answer
}

export function SendDialog({
  path,
  title,
  versions,
  startWith,
  milestones,
  sent,
  hasUnsavedEdits,
  onSend,
  onClose,
}: {
  readonly path: string
  readonly title: string
  readonly versions: readonly Version[]
  readonly startWith: string
  readonly milestones: readonly {
    readonly id: string
    readonly versionId: string
    readonly label: string
    readonly note?: string | null
  }[]
  readonly sent: readonly SentSummary[]
  readonly hasUnsavedEdits: boolean
  onSend(sending: Sending): Promise<void>
  onClose(): void
}) {
  const [to, setTo] = useState('')
  const [note, setNote] = useState('')
  const [included, setIncluded] = useState<Included>('document')
  const [versionId, setVersionId] = useState(startWith)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set([startWith, ...milestones.map((item) => item.versionId)]),
  )
  const [password, setPassword] = useState<string | null>(null)
  const [contents, setContents] = useState<readonly VersionContents[] | null>(
    null,
  )
  const [previewFailed, setPreviewFailed] = useState(false)
  const { busy, problem, run } = useRequest()

  const recipients = readRecipients(to)
  const versionIds = versions
    .map((version) => version.versionId)
    .filter((id) =>
      included === 'document'
        ? id === versionId
        : included === 'full-history' || chosen.has(id),
    )
  const asked = versionIds.join(' ')
  const leftOut =
    included === 'chosen-versions' && versionIds.length > 0
      ? versions.findIndex((item) => item.versionId === versionIds.at(-1)) +
        1 -
        versionIds.length
      : 0

  useEffect(() => {
    let current = true
    setContents(null)
    setPreviewFailed(false)
    if (asked === '') return undefined
    post<{ versions: readonly VersionContents[] }>(`${path}/preview`, {
      included,
      versionIds: asked.split(' '),
    }).then(
      (answer) => current && setContents(answer.versions),
      () => current && setPreviewFailed(true),
    )
    return () => {
      current = false
    }
  }, [path, included, asked])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  const send = (alreadySent: boolean) =>
    run(async () => {
      await onSend({
        included,
        versionIds,
        recipients,
        note,
        password: included === 'document' ? null : password,
        alreadySent,
      })
    })

  const haveSeen = new Set(
    sent
      .filter((sending) =>
        sending.recipients.some((name) =>
          recipients.some(
            (other) => other.toLowerCase() === name.toLowerCase(),
          ),
        ),
      )
      .flatMap((sending) => sending.versionIds),
  )
  const marksOf = (id: string) =>
    milestones.filter((milestone) => milestone.versionId === id)
  const single = contents?.length === 1 ? contents[0]! : null
  const canSend =
    !busy && recipients.length > 0 && versionIds.length > 0 && contents !== null

  const choices = [
    ['document', 'Document only', 'One version, as an ordinary Word file.'],
    [
      'chosen-versions',
      'Chosen versions',
      'The versions you tick, in a .stet history file.',
    ],
    [
      'full-history',
      'Full history',
      'Every version, in a .stet history file. Best kept for colleagues.',
    ],
  ] as const

  return (
    <div className="pg-modal-backdrop" role="presentation">
      <div
        className="pg-modal pg-send-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Send ${title}`}
      >
        <form
          className="pg-encryption"
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            if (canSend) void send(false)
          }}
        >
          <h2 className="pg-modal-title">Send {title}</h2>
          {hasUnsavedEdits ? (
            <p className="pg-warning-line" role="alert">
              You have unsaved edits, and they won’t be sent. Save them first to
              include them.
            </p>
          ) : null}
          <div className="pg-send-who">
            <label className="pg-field">
              Who is it going to?
              <input
                className="pg-input"
                value={to}
                autoFocus
                required
                maxLength={1000}
                placeholder="Smith & Co; Jones LLP"
                list="pg-sent-before"
                onChange={(event) => setTo(event.target.value)}
              />
            </label>
            <datalist id="pg-sent-before">
              {[...new Set(sent.map(recipientsOf))].map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <label className="pg-field">
              Note
              <input
                className="pg-input"
                value={note}
                maxLength={2000}
                placeholder="Optional"
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            <p className="pg-footnote">
              Who it goes to and this note stay in your library. They are never
              put in the file.
            </p>
          </div>

          <fieldset className="pg-backup-choices">
            <legend>What do you want to send?</legend>
            {choices.map(([value, label, hint]) => (
              <label key={value} className="pg-backup-choice">
                <input
                  type="radio"
                  name="included"
                  checked={included === value}
                  onChange={() => setIncluded(value)}
                />
                <span>
                  {label}
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </fieldset>

          {included === 'document' ? (
            <label className="pg-returned-base">
              <span>Version to send</span>
              <select
                className="pg-compare-select"
                value={versionId}
                onChange={(event) => setVersionId(event.target.value)}
              >
                {[...versions].reverse().map((version) => (
                  <option key={version.versionId} value={version.versionId}>
                    {versionLabel(versions, version.versionId)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <section className="pg-send-preview" aria-label="What they will get">
            <h3 className="pg-subhead">What they will get</h3>
            {included === 'document' ? (
              <>
                <p>
                  {versionLabel(versions, versionId)} as a Word file, with no
                  earlier versions.
                </p>
                {single && markup(single) ? (
                  <p className="pg-warning-line">
                    They will also see {markup(single)}.
                  </p>
                ) : null}
                <p className="pg-footnote">
                  Scribo hides a random number in the file so that it knows it
                  when it comes back. The number says nothing about you or them.
                </p>
              </>
            ) : (
              <>
                <ul className="pg-send-versions">
                  {versions
                    .filter(
                      ({ versionId: id }) =>
                        included === 'chosen-versions' ||
                        versionIds.includes(id),
                    )
                    .map((version) => {
                      const id = version.versionId
                      const inside = contents?.find(
                        (item) => item.versionId === id,
                      )
                      const about = (
                        <span>
                          {versionLabel(versions, id)} · {version.authorName} ·{' '}
                          {formatShortDate(version.createdAt)}
                          {version.reason ? (
                            <small>{version.reason}</small>
                          ) : null}
                          {marksOf(id).map((milestone) => (
                            <small key={milestone.id}>
                              Milestone: {milestone.label}
                              {milestone.note ? `. ${milestone.note}` : ''}
                            </small>
                          ))}
                          {inside && markup(inside) ? (
                            <small className="pg-send-markup">
                              Has {markup(inside)}
                            </small>
                          ) : null}
                          {haveSeen.has(id) ? (
                            <small>Sent to them before</small>
                          ) : null}
                        </span>
                      )
                      return (
                        <li key={id}>
                          {included === 'chosen-versions' ? (
                            <label className="pg-backup-choice">
                              <input
                                type="checkbox"
                                checked={chosen.has(id)}
                                onChange={(event) => {
                                  const next = new Set(chosen)
                                  if (event.target.checked) next.add(id)
                                  else next.delete(id)
                                  setChosen(next)
                                }}
                              />
                              {about}
                            </label>
                          ) : (
                            about
                          )}
                        </li>
                      )
                    })}
                </ul>
                <p className="pg-footnote">
                  They will see the names, dates, notes and milestones listed
                  here.
                  {leftOut > 0
                    ? ` The file will say that ${count(leftOut, 'version was', 'versions were')} left out, but nothing about ${leftOut === 1 ? 'it' : 'them'}.`
                    : ''}{' '}
                  They need Scribo, or another app that opens .stet files, to
                  check it.
                </p>
                <label className="pg-milestone-check">
                  <input
                    type="checkbox"
                    checked={password !== null}
                    disabled={busy}
                    onChange={(event) => {
                      if (!event.target.checked) setPassword(null)
                      else {
                        void run(async () => {
                          const made = await post<{ password: string }>(
                            '/api/file-password',
                            {},
                          )
                          setPassword(made.password)
                        })
                      }
                    }}
                  />
                  <span>Protect it with a password</span>
                </label>
                {password ? (
                  <>
                    <p className="pg-recovery-code">{password}</p>
                    <p className="pg-footnote">
                      Copy it now, and give it to them separately, such as by
                      phone. Scribo doesn’t keep it, and nobody can recover it.
                    </p>
                  </>
                ) : null}
              </>
            )}
            {previewFailed ? (
              <p className="pg-warning-line" role="alert">
                Scribo couldn’t check what is in this file, so it can’t be sent.
              </p>
            ) : null}
          </section>

          {problem ? (
            <p className="pg-warning-line" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="pg-encryption-actions">
            <button
              type="button"
              className="pg-text-btn"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </button>
            {included === 'document' ? (
              <button
                type="button"
                className="pg-text-btn"
                disabled={!canSend}
                title="For a file you downloaded from Scribo and sent yourself"
                onClick={() => void send(true)}
              >
                I’ve already sent it
              </button>
            ) : null}
            <button
              type="submit"
              className="pg-primary-btn"
              disabled={!canSend}
            >
              Download file to send
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
