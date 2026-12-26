import { useEffect, useRef } from 'react'
import type { ReviewItem } from '@scribo/core'

import type { ChangeReview } from './use-change-review'

const KINDS: Record<ReviewItem['kind'], string> = {
  added: 'added',
  deleted: 'deleted',
  replaced: 'replaced',
  moved: 'moved',
  formatted: 'changed the formatting of',
}

const SUBJECTS: Record<NonNullable<ReviewItem['subject']>, string> = {
  'table-row': 'A table row',
  'paragraph-numbering': 'Paragraph numbering',
  equation: 'Part of an equation',
  properties: 'Formatting',
}

function Words({ item }: { item: ReviewItem }) {
  if (item.subject)
    return (
      <>
        {SUBJECTS[item.subject]}
        {item.subjectText ? `: ${item.subjectText}` : null}
      </>
    )
  if (item.kind === 'deleted')
    return item.text ? <del>{item.text}</del> : <>A paragraph break</>
  return (
    <>
      {item.replaced ? (
        <>
          <del>{item.replaced}</del>{' '}
        </>
      ) : null}
      {item.text || 'A paragraph break'}
    </>
  )
}

/** Every tracked change, to look at and decide on one at a time or together. */
export function ChangesPanel({ review }: { review: ChangeReview }) {
  const { items, active, unavailable } = review
  const row = useRef<HTMLLIElement | null>(null)
  const activeId = active?.id
  useEffect(() => {
    if (activeId) row.current?.scrollIntoView({ block: 'nearest' })
  }, [activeId])
  const decidable = items.some((item) => !item.undecidable)
  const button = (
    label: string,
    chosen: readonly ReviewItem[],
    decision: 'accept' | 'reject',
  ) => (
    <button
      type="button"
      className="scribo-link-button"
      disabled={unavailable !== undefined}
      title={unavailable}
      onClick={() => review.decide(chosen, decision)}
    >
      {label}
    </button>
  )

  return (
    <section className="scribo-changes-panel" aria-label="Tracked changes">
      <div className="scribo-changes-head">
        <h2 className="text-item text-ink">Tracked changes</h2>
        {decidable ? (
          <>
            {button('Accept all', items, 'accept')}
            {button('Reject all', items, 'reject')}
          </>
        ) : null}
      </div>
      {items.length === 0 ? (
        <p className="px-4 py-3 text-caption text-muted">
          There are no tracked changes.
        </p>
      ) : (
        <ul>
          {items.map((item) => (
            <li
              key={item.id}
              ref={item === active ? row : undefined}
              className="scribo-change"
              data-active={item === active || undefined}
            >
              <button
                type="button"
                className="scribo-change-row text-caption"
                aria-current={item === active || undefined}
                onClick={() => review.select(item)}
              >
                <span className="scribo-change-who">
                  {item.author ?? 'Unknown author'} {KINDS[item.kind]}
                </span>
                <span className="scribo-change-words">
                  <Words item={item} />
                </span>
              </button>
              <div className="scribo-change-actions">
                {item.undecidable ? (
                  <span className="text-caption text-muted">
                    This can only be decided in Word.
                  </span>
                ) : (
                  <>
                    {button('Accept', [item], 'accept')}
                    {button('Reject', [item], 'reject')}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
