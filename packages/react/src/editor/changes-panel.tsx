import { useEffect, useRef } from 'react'
import { canDecide, type ChangesLeft, type ReviewItem } from '@scribo/core'

import { onlyInWord, type ChangeReview } from './use-change-review'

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

const LEFT: Record<ChangesLeft['reason'], string> = {
  'table-cell': 'Table cells',
  'table-formatting': 'Table formatting',
  'section-formatting': 'Section formatting',
  'paragraph-numbering': 'Paragraph numbering',
  'custom-xml': 'Custom XML',
  equation: 'Part of an equation',
  'unsupported-place': 'Formatting',
  'content-control-boundary': 'A paragraph break',
  'no-next-paragraph': 'A paragraph break',
  'section-break': 'A section break',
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
  const { items, left, active, unavailable } = review
  const row = useRef<HTMLLIElement | null>(null)
  const activeId = active?.id
  useEffect(() => {
    if (activeId) row.current?.scrollIntoView({ block: 'nearest' })
  }, [activeId])
  const some = (decision: 'accept' | 'reject') =>
    items.some((item) => canDecide(item, decision))
  const button = (label: string, decide: () => void) => (
    <button
      type="button"
      className="scribo-link-button"
      disabled={unavailable !== undefined}
      title={unavailable}
      onClick={decide}
    >
      {label}
    </button>
  )

  return (
    <section className="scribo-changes-panel" aria-label="Tracked changes">
      <div className="scribo-changes-head">
        <h2 className="text-item text-ink">Tracked changes</h2>
        {some('accept')
          ? button('Accept all', () => review.decideAll('accept'))
          : null}
        {some('reject')
          ? button('Reject all', () => review.decideAll('reject'))
          : null}
      </div>
      {items.length === 0 && left.length === 0 ? (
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
                {canDecide(item, 'accept')
                  ? button('Accept', () => review.decide([item], 'accept'))
                  : null}
                {canDecide(item, 'reject')
                  ? button('Reject', () => review.decide([item], 'reject'))
                  : null}
                {item.undecidable || item.refuses ? (
                  <span className="text-caption text-muted">
                    {onlyInWord(item)}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
          {left.map(({ reason, author, count }) => (
            <li key={`${reason}:${author ?? ''}`} className="scribo-change">
              <div className="scribo-change-row text-caption">
                <span className="scribo-change-who">
                  {author ?? 'Unknown author'} changed
                </span>
                <span className="scribo-change-words">
                  {LEFT[reason]}
                  {count > 1 ? ` (${String(count)} changes)` : null}
                </span>
              </div>
              <div className="scribo-change-actions">
                <span className="text-caption text-muted">
                  This can only be decided in Word.
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
