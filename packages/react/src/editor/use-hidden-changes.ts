import { useEffect, useRef, useState } from 'react'
import type { DocumentModelWire } from '@scribo/contracts'
import {
  draftOperations,
  type CleanCopy,
  type EditorState,
  type FormatDrafts,
} from '@scribo/core'

import { useLatestCallback } from '../use-latest-callback'
import type { EditorWorkingCopy } from '../use-working-copy'

type HiddenChangesContext = {
  /** Whether the changes should be hidden. */
  hidden: boolean
  model: DocumentModelWire
  editorState: EditorState
  formatDrafts: FormatDrafts
  workingCopy: EditorWorkingCopy | undefined
  /** Who is typing, when that is being tracked. */
  tracked: string | undefined
  /** They could not be hidden. */
  onFailed: () => void
}

type Source = Pick<
  HiddenChangesContext,
  'model' | 'editorState' | 'formatDrafts' | 'tracked'
>

/** The clean copy to show while changes are hidden, once it is worked out. */
export function useHiddenChanges(
  context: HiddenChangesContext,
): CleanCopy | undefined {
  const { hidden, model, editorState, formatDrafts, tracked } = context
  const [made, setMade] = useState<{ from: Source; copy: CleanCopy }>()
  const latest = useRef(context)
  latest.current = context
  const upToDate =
    made?.from.model === model &&
    made.from.editorState === editorState &&
    made.from.formatDrafts === formatDrafts &&
    made.from.tracked === tracked

  const make = useLatestCallback(async (from: Source) => {
    const clean = context.workingCopy?.clean
    if (!clean) throw new Error('Changes can’t be hidden here.')
    const operations = draftOperations({
      model: from.model,
      state: from.editorState,
      format: from.formatDrafts,
    })
    return clean(
      from.model,
      from.tracked !== undefined && operations.length > 0
        ? {
            tracked: { author: from.tracked, date: new Date().toISOString() },
            operations,
          }
        : operations,
    )
  })

  useEffect(() => {
    if (!hidden || upToDate) return undefined
    let wanted = true
    const from = { model, editorState, formatDrafts, tracked }
    make(from).then(
      (copy) => {
        if (wanted) setMade({ from, copy })
      },
      () => {
        if (wanted) latest.current.onFailed()
      },
    )
    return () => {
      wanted = false
    }
  }, [hidden, upToDate, model, editorState, formatDrafts, tracked, make])

  return hidden && upToDate ? made?.copy : undefined
}
