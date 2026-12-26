import { useMemo, useRef, useState } from 'react'
import type { ChangeDecision, DocumentModelWire } from '@scribo/contracts'
import {
  canDecide,
  changesLeftForWord,
  reviewItems,
  stageDecision,
  type ChangesLeft,
  type EditorCaret,
  type EditorState,
  type FormatDrafts,
  type ReviewItem,
} from '@scribo/core'
import { OoxmlError } from '@scribo/ooxml'

import { useLatestCallback } from '../use-latest-callback'
import type { EditorWorkingCopy } from '../use-working-copy'
import { revealParagraph } from './document-actions'
import type { InlineReview } from './inline-change-review'
import type { DocumentReviewToolbar } from './ribbon-types'

type ReviewContext = {
  model: DocumentModelWire
  editorState: EditorState
  formatDrafts: FormatDrafts
  workingCopy: EditorWorkingCopy | undefined
  readOnly: boolean
  /** The changes are not marked on the page, so can't be gone to. */
  hidden: boolean
  /** Who is typing, when that is being tracked. */
  tracked: string | undefined
  caret: EditorCaret | null
  onStaged: (model: DocumentModelWire, caret?: EditorCaret) => void
  onNotice: (message: string) => void
  /** A change was chosen in the document. */
  onSelect: () => void
}

type Decision = ChangeDecision['decision']

export type ChangeReview = {
  items: readonly ReviewItem[]
  left: readonly ChangesLeft[]
  active: ReviewItem | undefined
  /** Why nothing can be decided now. */
  unavailable: string | undefined
  select: (item: ReviewItem) => void
  decide: (items: readonly ReviewItem[], decision: Decision) => void
  decideAll: (decision: Decision) => void
  toolbar: DocumentReviewToolbar
  inline: InlineReview
}

const UNDECIDABLE = 'This change can only be decided in Word.'
const LEFT_FOR_WORD = 'The changes left can only be decided in Word.'

export const onlyInWord = ({ undecidable, refuses }: ReviewItem) =>
  undecidable || !refuses
    ? 'This can only be decided in Word.'
    : `This can only be ${refuses}ed in Word.`

const moreToDecide = (count: number) =>
  count === 1
    ? '1 new change needs a decision.'
    : `${String(count)} new changes need a decision.`

const DECIDE_FIRST = {
  'undecided-cell-break': 'Decide the paragraph break in the table cell first.',
  'undecided-cell-move': 'Decide the move in the table after this first.',
  'undecided-table-row': 'Decide the table row after this paragraph first.',
}

function whyNotDecided(
  error: unknown,
  { changes }: DocumentModelWire,
  changeIds: readonly string[],
) {
  const first = error instanceof OoxmlError && error.reason
  if (first && first in DECIDE_FIRST)
    return DECIDE_FIRST[first as keyof typeof DECIDE_FIRST]
  const chosen = changes.filter(({ id }) => changeIds.includes(id))
  const waitsForOthers =
    chosen.length > 0 &&
    chosen.every(({ inlinePosition }) => !inlinePosition) &&
    changes.some(
      ({ id, paragraphId, undecidable }) =>
        paragraphId !== undefined &&
        paragraphId === chosen[0]?.paragraphId &&
        !changeIds.includes(id) &&
        undecidable !== 'missing-property-snapshot',
    )
  return waitsForOthers
    ? 'Decide the other changes in this paragraph first.'
    : 'That change couldn’t be decided. Nothing was changed.'
}

export function useChangeReview(context: ReviewContext): ChangeReview {
  const { model, readOnly, hidden, workingCopy } = context
  const items = useMemo(() => reviewItems(model), [model])
  const left = useMemo(() => changesLeftForWord(model), [model])
  const [index, setIndex] = useState<number | null>(null)
  const [deciding, setDeciding] = useState(false)
  const latest = useRef(context)
  latest.current = context

  // Deciding on one change leaves the next in its place.
  const activeIndex =
    index === null || items.length === 0
      ? null
      : Math.min(index, items.length - 1)
  const active = activeIndex === null ? undefined : items[activeIndex]
  const decidable = items.filter((item) => !item.undecidable)

  const unavailable = hidden
    ? 'Show the changes first.'
    : readOnly
      ? 'This document can’t be edited.'
      : !workingCopy
        ? 'Changes can’t be decided here.'
        : items.length === 0
          ? left.length > 0
            ? LEFT_FOR_WORD
            : 'There are no tracked changes.'
          : undefined

  const goTo = (next: number) => {
    const item = items[next]
    if (!item || hidden) return
    setIndex(next)
    if (item.paragraphId) revealParagraph(item.paragraphId)
  }
  const step = (direction: -1 | 1) =>
    goTo(
      activeIndex === null
        ? direction === 1
          ? 0
          : items.length - 1
        : activeIndex + direction,
    )

  const decide = useLatestCallback(
    async (
      chosen: readonly ReviewItem[],
      decision: Decision,
      everything: boolean,
    ) => {
      const start = latest.current
      const changeIds = chosen
        .filter((item) => canDecide(item, decision))
        .flatMap((item) => item.changeIds)
      if (!start.workingCopy || start.readOnly || deciding) return
      const first = chosen[0]
      if (changeIds.length === 0) {
        if (first)
          start.onNotice(
            chosen.length === 1 ? onlyInWord(first) : LEFT_FOR_WORD,
          )
        return
      }
      if (chosen.length === 1 && first) setIndex(items.indexOf(first))
      setDeciding(true)
      try {
        const staged = await stageDecision(
          {
            model: start.model,
            state: start.editorState,
            format: start.formatDrafts,
          },
          start.caret,
          { decision, changeIds, everything },
          start.workingCopy.stage,
          start.tracked === undefined
            ? undefined
            : { author: start.tracked, date: new Date().toISOString() },
        )
        const now = latest.current
        if (
          now.model !== start.model ||
          now.editorState !== start.editorState ||
          now.formatDrafts !== start.formatDrafts ||
          now.readOnly
        ) {
          now.onNotice('The document changed. Try that again.')
          return
        }
        now.onStaged(staged.model, staged.caret)
        const undecided = new Set(staged.undecidedIds)
        const count = reviewItems(staged.model).filter((item) =>
          item.changeIds.some((id) => undecided.has(id)),
        ).length
        if (count > 0) now.onNotice(moreToDecide(count))
      } catch (error) {
        latest.current.onNotice(whyNotDecided(error, start.model, changeIds))
      } finally {
        setDeciding(false)
      }
    },
  )

  const indexOf = (changeId: string) =>
    items.findIndex((item) => item.changeIds.includes(changeId))
  const selectChange = useLatestCallback((changeId: string) => {
    const found = indexOf(changeId)
    if (found < 0) return
    setIndex(found)
    latest.current.onSelect()
  })
  const moveChange = useLatestCallback((fromId: string, direction: -1 | 1) =>
    goTo(indexOf(fromId) + direction),
  )
  const tabChangeId = (active ?? items[0])?.changeIds[0]
  const inline = useMemo<InlineReview>(
    () => ({
      isActive: (changeId) => active?.changeIds.includes(changeId) ?? false,
      ...(tabChangeId === undefined ? {} : { tabChangeId }),
      selectChange,
      moveChange,
    }),
    [active, tabChangeId, selectChange, moveChange],
  )

  const targetUnavailable =
    unavailable ??
    (!active
      ? 'Choose a change first.'
      : active.undecidable
        ? UNDECIDABLE
        : undefined)
  const decideActive = (decision: Decision) => () => {
    if (active) void decide([active], decision, false)
  }
  const bulkUnavailable =
    unavailable ?? (decidable.length === 0 ? LEFT_FOR_WORD : undefined)

  return {
    items,
    left,
    active,
    unavailable: deciding ? 'Working…' : unavailable,
    select: (item) => goTo(items.indexOf(item)),
    decide: (chosen, decision) => void decide(chosen, decision, false),
    decideAll: (decision) => void decide(items, decision, true),
    toolbar: {
      ...(unavailable ? { unavailable } : {}),
      ...(bulkUnavailable ? { bulkUnavailable } : {}),
      ...(targetUnavailable ? { targetUnavailable } : {}),
      undecidableCount:
        items.filter((item) => item.undecidable || item.refuses).length +
        left.reduce((total, { count }) => total + count, 0),
      canPrevious:
        !hidden &&
        items.length > 0 &&
        (activeIndex === null || activeIndex > 0),
      canNext:
        !hidden &&
        items.length > 0 &&
        (activeIndex === null || activeIndex < items.length - 1),
      onPreviousChange: () => step(-1),
      onNextChange: () => step(1),
      onAcceptChange: decideActive('accept'),
      onRejectChange: decideActive('reject'),
      onAcceptAll: () => void decide(items, 'accept', true),
      onRejectAll: () => void decide(items, 'reject', true),
    },
    inline,
  }
}
