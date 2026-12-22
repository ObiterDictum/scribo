import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import type { DocumentImportedComment } from '@scribo/contracts'
import { formatDateTime, type CommentThread } from '@scribo/core'

import type { Comments } from './use-comments'

const EDITOR_KEYS = new Set(['z', 'y', 'b', 'i', 'u'])

/** Where a comment or a reply is written. */
function CommentForm({
  label,
  action,
  unavailable,
  written = '',
  onSubmit,
  onCancel,
}: {
  label: string
  action: string
  unavailable: string | undefined
  /** What it says already. */
  written?: string
  onSubmit: (body: string) => Promise<boolean>
  onCancel: () => void
}) {
  const [body, setBody] = useState(written)
  const field = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const input = field.current
    input?.focus()
    input?.setSelectionRange(input.value.length, input.value.length)
  }, [])
  const ready =
    body.trim().length > 0 && body !== written && unavailable === undefined
  const submit = () => {
    if (ready) void onSubmit(body)
  }
  const handleKeyDown = (event: ReactKeyboardEvent) => {
    const command = event.ctrlKey || event.metaKey
    // These would otherwise change the document instead of this text.
    if (command && EDITOR_KEYS.has(event.key.toLowerCase()))
      event.stopPropagation()
    if (command && event.key === 'Enter') {
      event.preventDefault()
      submit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    }
  }
  return (
    <form
      className="scribo-comment-form"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <textarea
        ref={field}
        className="scribo-input scribo-comment-field"
        aria-label={label}
        placeholder={label}
        rows={3}
        maxLength={10_000}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <div className="scribo-comment-buttons">
        <button type="submit" className="scribo-link-button" disabled={!ready}>
          {action}
        </button>
        <button type="button" className="scribo-link-button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function Said({
  comment,
  editing,
}: {
  comment: DocumentImportedComment
  editing: boolean
}) {
  return (
    <>
      <span className="scribo-change-who">
        {comment.author || 'Unknown author'}
        {comment.createdAt ? ` · ${formatDateTime(comment.createdAt)}` : ''}
      </span>
      {editing ? null : (
        <span className="scribo-comment-body">{comment.body}</span>
      )}
    </>
  )
}

function Thread({
  thread,
  comments,
}: {
  thread: CommentThread
  comments: Comments
}) {
  const { comment, replies, quote } = thread
  const { unavailable } = comments
  const [replying, setReplying] = useState(false)
  const [rewording, setRewording] = useState<string>()
  const active = comments.active === thread
  const row = useRef<HTMLLIElement | null>(null)
  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const button = (label: string, name: string, run: () => void) => (
    <button
      type="button"
      className="scribo-link-button"
      aria-label={name}
      disabled={unavailable !== undefined}
      title={unavailable}
      onClick={run}
    >
      {label}
    </button>
  )
  const rewordForm = (said: DocumentImportedComment) => (
    <CommentForm
      label="Edit comment"
      action="Save"
      unavailable={unavailable}
      written={said.body}
      onSubmit={async (body) => {
        const saved = await comments.reword(said.id, body)
        if (saved) setRewording(undefined)
        return saved
      }}
      onCancel={() => setRewording(undefined)}
    />
  )
  const editButton = (said: DocumentImportedComment, name: string) =>
    comments.canReword(said)
      ? button('Edit', name, () => {
          setReplying(false)
          setRewording(said.id)
        })
      : null
  return (
    <li ref={row} className="scribo-change" data-active={active || undefined}>
      <button
        type="button"
        className="scribo-change-row text-caption"
        aria-current={active || undefined}
        onClick={() => comments.select(thread)}
      >
        {quote ? <q className="scribo-comment-quote">{quote}</q> : null}
        <Said comment={comment} editing={rewording === comment.id} />
      </button>
      {rewording === comment.id ? rewordForm(comment) : null}
      {replies.map((reply) => (
        <div key={reply.id} className="scribo-comment-reply text-caption">
          <Said comment={reply} editing={rewording === reply.id} />
          {rewording === reply.id ? (
            rewordForm(reply)
          ) : (
            <div className="scribo-comment-buttons">
              {editButton(reply, 'Edit reply')}
              {button('Delete', 'Delete reply', () =>
                comments.remove(reply.id),
              )}
            </div>
          )}
        </div>
      ))}
      {replying ? (
        <CommentForm
          label="Write a reply"
          action="Reply"
          unavailable={unavailable}
          onSubmit={async (body) => {
            const sent = await comments.reply(thread, body)
            if (sent) setReplying(false)
            return sent
          }}
          onCancel={() => setReplying(false)}
        />
      ) : rewording === comment.id ? null : (
        <div className="scribo-change-actions">
          {comment.resolved
            ? button('Reopen', 'Reopen comment', () =>
                comments.resolve(thread, false),
              )
            : button('Reply', 'Reply to comment', () => {
                comments.select(thread)
                setRewording(undefined)
                setReplying(true)
              })}
          {comment.resolved ? null : editButton(comment, 'Edit comment')}
          {comment.resolved
            ? null
            : button('Resolve', 'Resolve comment', () =>
                comments.resolve(thread, true),
              )}
          {button('Delete', 'Delete comment', () =>
            comments.remove(comment.id),
          )}
        </div>
      )}
    </li>
  )
}

/** Every comment in the document, with the replies to each. */
export function CommentsPanel({ comments }: { comments: Comments }) {
  const { threads, active, writing, startUnavailable } = comments
  const [showResolved, setShowResolved] = useState(false)
  const open = threads.filter(({ comment }) => !comment.resolved)
  const resolved = threads.filter(({ comment }) => comment.resolved)
  const resolvedShown = showResolved || active?.comment.resolved === true
  const list = (items: readonly CommentThread[]) => (
    <ul>
      {items.map((thread) => (
        <Thread key={thread.comment.id} thread={thread} comments={comments} />
      ))}
    </ul>
  )
  return (
    <section className="scribo-changes-panel" aria-label="Comments">
      <div className="scribo-changes-head">
        <h2 className="text-item text-ink">Comments</h2>
        {writing ? null : (
          <button
            type="button"
            className="scribo-link-button"
            disabled={startUnavailable !== undefined}
            title={startUnavailable}
            onMouseDown={(event) => event.preventDefault()}
            onClick={comments.start}
          >
            New comment
          </button>
        )}
      </div>
      {writing ? (
        <div className="scribo-comment-new text-caption">
          <q className="scribo-comment-quote">{writing.quote}</q>
          <CommentForm
            label="Write a comment"
            action="Comment"
            unavailable={comments.unavailable}
            onSubmit={comments.add}
            onCancel={comments.cancel}
          />
        </div>
      ) : null}
      {threads.length === 0 && !writing ? (
        <p className="px-4 py-3 text-caption text-muted">
          There are no comments. Select some words to add one.
        </p>
      ) : null}
      {list(open)}
      {resolved.length > 0 ? (
        <>
          <button
            type="button"
            className="scribo-link-button scribo-comments-resolved"
            aria-expanded={resolvedShown}
            onClick={() => {
              if (active?.comment.resolved) comments.select(undefined)
              setShowResolved(!resolvedShown)
            }}
          >
            {resolvedShown ? 'Hide' : 'Show'} {resolved.length} resolved
          </button>
          {resolvedShown ? list(resolved) : null}
        </>
      ) : null}
    </section>
  )
}
