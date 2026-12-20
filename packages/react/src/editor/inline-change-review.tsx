import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react'
import { markBreaks, type InlineSpan } from '@scribo/core'
import { reviewerStyle } from '@scribo/core'

export interface ChangeReview {
  changes: ReadonlyArray<{ id: string }>
  activeChangeId?: string
  inlineTabChangeId?: string
  unavailable?: string | null
  bulkUnavailable?: string
  targetUnavailable?: string
  undecidableCount: number
  canPrevious: boolean
  canNext: boolean
  goTo: (index: number) => void
  goToAdjacentInline: (fromId: string, direction: -1 | 1) => void
  goToPrevious: () => void
  goToNext: () => void
  decideCurrent: (action: 'accept' | 'reject') => void
  requestBulkDecision: (action: 'accept' | 'reject') => void
}

export const InlineChangeReview = createContext<{
  activeChangeId?: string
  tabChangeId?: string
  moveChange?: (fromId: string, direction: -1 | 1) => void
  selectChange: (id: string) => void
} | null>(null)

export function useInlineReviewValue(
  review: ChangeReview,
  openPanel: () => void,
) {
  const reviewRef = useRef(review)
  reviewRef.current = review
  const openPanelRef = useRef(openPanel)
  openPanelRef.current = openPanel
  return useMemo(
    () => ({
      activeChangeId: review.activeChangeId,
      tabChangeId: review.inlineTabChangeId,
      moveChange: (fromId: string, direction: -1 | 1) =>
        reviewRef.current.goToAdjacentInline(fromId, direction),
      selectChange: (id: string) => {
        const current = reviewRef.current
        const index = current.changes.findIndex((change) => change.id === id)
        if (index >= 0) current.goTo(index)
        openPanelRef.current()
      },
    }),
    [review.activeChangeId, review.inlineTabChangeId],
  )
}

const BREAK_LABELS = new Map([
  ['\u21df', 'Page break'],
  ['\u21e5', 'Column break'],
])

export function labelledBreaks(text: string) {
  return markBreaks(text)
    .split(/([\u21df\u21e5])/u)
    .map((part, index) => {
      const label = BREAK_LABELS.get(part)
      return label ? (
        <span key={index} role="img" aria-label={label}>
          {part}
        </span>
      ) : (
        part
      )
    })
}

export function editableRangeText(range: Range) {
  const fragment = range.cloneContents()
  for (const node of fragment.querySelectorAll(
    '[data-inline-change]:not([data-inline-editable])',
  ))
    node.remove()
  return fragment.textContent ?? ''
}

export function InlineChange({
  span: {
    change,
    deleted,
    author = 'Unknown author',
    hyperlinkTarget,
    pending,
    editable,
  },
  text,
  tabStop,
  children,
}: {
  span: InlineSpan
  text: string
  tabStop: boolean
  children?: ReactNode
}) {
  const context = useContext(InlineChangeReview)
  const review = pending ? null : context
  const node = useRef<HTMLSpanElement>(null)
  const active = review?.activeChangeId === change.id
  useLayoutEffect(() => {
    if (active && tabStop) {
      node.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      if (document.activeElement?.hasAttribute('data-inline-change'))
        node.current?.focus({ preventScroll: true })
    }
  }, [active, tabStop])
  const content = children ?? labelledBreaks(text)
  const reviewer = reviewerStyle(author)

  return (
    <span
      ref={node}
      data-inline-change={change.id}
      data-inline-editable={editable || undefined}
      data-pending-revision={pending || undefined}
      data-change-kind={deleted ? 'delete' : 'insert'}
      aria-current={active ? 'true' : undefined}
      role={deleted ? 'deletion' : 'insertion'}
      tabIndex={
        review && tabStop
          ? review.tabChangeId === change.id
            ? 0
            : -1
          : undefined
      }
      aria-description={
        pending
          ? `Unsaved ${deleted ? 'deletion' : 'insertion'}`
          : `${deleted ? 'Deletion' : 'Insertion'} by ${author}`
      }
      data-reviewer={reviewer.slot}
      title={
        pending
          ? 'Unsaved tracked change'
          : `${author}${change.date ? ` · ${change.date}` : ''}`
      }
      onClick={(event) => {
        if (pending) return
        event.stopPropagation()
        review?.selectChange(change.id)
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          event.stopPropagation()
          review?.moveChange?.(change.id, event.key === 'ArrowLeft' ? -1 : 1)
          return
        }
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        event.stopPropagation()
        review?.selectChange(change.id)
      }}
      className={`${pending ? (editable ? 'pointer-events-auto' : 'pointer-events-none') : 'pointer-events-auto cursor-pointer'} relative z-10 rounded-[1px] focus-visible:outline-2 focus-visible:outline-ring ${reviewer.paperText} ${active ? 'bg-warning-soft' : ''}`}
      style={{
        textDecoration: deleted ? 'line-through' : 'underline',
      }}
    >
      {hyperlinkTarget ? (
        <span
          data-hyperlink-target={hyperlinkTarget}
          className="border-b border-dotted border-current"
          title={hyperlinkTarget}
        >
          {content}
        </span>
      ) : (
        content
      )}
    </span>
  )
}
