import { useRef, useState } from 'react'
import type { DocumentModelWire } from '@scribo/contracts'
import {
  continuesTypingGroup,
  nextTypingGroup,
  type DraftState,
  type EditorCaret,
  type HistoryEdit,
  type TypingGroup,
} from '@scribo/core'

export type WorkspaceDraftSnapshot = DraftState & {
  /** The document the drafts belong to, when it can change between steps. */
  model?: DocumentModelWire
  caret?: EditorCaret
}

const HISTORY_LIMIT = 50

function cloneWorkspaceDraft(
  snapshot: WorkspaceDraftSnapshot,
): WorkspaceDraftSnapshot {
  // Models are compared by identity, and are far too large to copy.
  const { model, ...drafts } = snapshot
  return { ...structuredClone(drafts), ...(model ? { model } : {}) }
}

export function pushWorkspaceDraft(
  history: readonly WorkspaceDraftSnapshot[],
  snapshot: WorkspaceDraftSnapshot,
): WorkspaceDraftSnapshot[] {
  return [...history.slice(1 - HISTORY_LIMIT), cloneWorkspaceDraft(snapshot)]
}

export function popWorkspaceDraft(history: readonly WorkspaceDraftSnapshot[]): {
  history: WorkspaceDraftSnapshot[]
  snapshot: WorkspaceDraftSnapshot
} | null {
  if (history.length === 0) return null
  const snapshot = history[history.length - 1]
  if (!snapshot) return null
  return { history: history.slice(0, -1), snapshot }
}

export interface WorkspaceDraftHistorySnapshot {
  readonly past: readonly WorkspaceDraftSnapshot[]
  readonly future: readonly WorkspaceDraftSnapshot[]
}

export interface WorkspaceDraftHistoryController {
  record(snapshot: WorkspaceDraftSnapshot, edit?: HistoryEdit): void
  clear(): void
  translate(
    rewrite: (
      snapshot: WorkspaceDraftSnapshot,
    ) => WorkspaceDraftSnapshot | null,
  ): { translated: boolean }
  discardRedo(): void
  stepBack(current: WorkspaceDraftSnapshot): WorkspaceDraftSnapshot | null
  stepForward(current: WorkspaceDraftSnapshot): WorkspaceDraftSnapshot | null
  readonly canUndo: boolean
  readonly canRedo: boolean
}

export interface WorkspaceDraftHistoryOptions {
  readonly now?: () => number
  readonly onChange?: (snapshot: WorkspaceDraftHistorySnapshot) => void
}

export function createWorkspaceDraftHistoryController(
  options: WorkspaceDraftHistoryOptions = {},
): WorkspaceDraftHistoryController {
  const now = options.now ?? (() => Date.now())
  let past: WorkspaceDraftSnapshot[] = []
  let future: WorkspaceDraftSnapshot[] = []
  let group: TypingGroup | null = null

  function commit(next: {
    past: WorkspaceDraftSnapshot[]
    future: WorkspaceDraftSnapshot[]
  }) {
    past = next.past
    future = next.future
    options.onChange?.({ past, future })
  }

  return {
    record(snapshot, edit) {
      const at = now()
      if (edit && continuesTypingGroup(group, edit, at)) {
        group = nextTypingGroup(edit, at)
        return
      }
      group = edit ? nextTypingGroup(edit, at) : null
      commit({ past: pushWorkspaceDraft(past, snapshot), future: [] })
    },
    clear() {
      group = null
      commit({ past: [], future: [] })
    },
    translate(rewrite) {
      group = null
      const nextPast = translateStack(past, rewrite)
      const nextFuture = translateStack(future, rewrite)
      if (!nextPast || !nextFuture) return { translated: false }
      commit({ past: nextPast, future: nextFuture })
      return { translated: true }
    },
    discardRedo() {
      commit({ past, future: [] })
    },
    stepBack(current) {
      const popped = popWorkspaceDraft(past)
      if (!popped) return null
      group = null
      commit({
        past: popped.history,
        future: pushWorkspaceDraft(future, current),
      })
      return popped.snapshot
    },
    stepForward(current) {
      const popped = popWorkspaceDraft(future)
      if (!popped) return null
      group = null
      commit({
        past: pushWorkspaceDraft(past, current),
        future: popped.history,
      })
      return popped.snapshot
    },
    get canUndo() {
      return past.length > 0
    },
    get canRedo() {
      return future.length > 0
    },
  }
}

export function useWorkspaceDraftHistory() {
  const [snapshot, setSnapshot] = useState<WorkspaceDraftHistorySnapshot>({
    past: [],
    future: [],
  })
  const controllerRef = useRef<WorkspaceDraftHistoryController | null>(null)
  controllerRef.current ??= createWorkspaceDraftHistoryController({
    onChange: setSnapshot,
  })
  const controller = controllerRef.current

  return {
    record: controller.record,
    clear: controller.clear,
    translate: controller.translate,
    discardRedo: controller.discardRedo,
    stepBack: controller.stepBack,
    stepForward: controller.stepForward,
    canUndo: snapshot.past.length > 0,
    canRedo: snapshot.future.length > 0,
  }
}

function translateStack(
  stack: readonly WorkspaceDraftSnapshot[],
  rewrite: (snapshot: WorkspaceDraftSnapshot) => WorkspaceDraftSnapshot | null,
): WorkspaceDraftSnapshot[] | null {
  const mapped: WorkspaceDraftSnapshot[] = []
  for (const snapshot of stack) {
    const next = rewrite(snapshot)
    if (!next) return null
    mapped.push(next)
  }
  return mapped
}
