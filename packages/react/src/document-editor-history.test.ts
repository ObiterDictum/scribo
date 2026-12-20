import { describe, expect, it } from 'bun:test'
import {
  emptyDraftState,
  type DraftState,
  type HistoryEdit,
} from '@scribo/core'
import {
  createWorkspaceDraftHistoryController,
  popWorkspaceDraft,
  pushWorkspaceDraft,
} from './document-editor-history'

function state(tag: string): DraftState {
  return { ...emptyDraftState(), drafts: { run: tag } }
}

const typing = (inserted: string): HistoryEdit => ({
  kind: 'typing',
  paragraphId: 'p1',
  inserted,
})

function history(now = () => 0) {
  return createWorkspaceDraftHistoryController({ now })
}

describe('workspace draft history helpers', () => {
  it('pushes clones of snapshots and pops the latest entry', () => {
    const original = state('0')
    const pushed = pushWorkspaceDraft([], original)
    original.drafts.run = 'mutated'

    expect(pushed[0]?.drafts.run).toBe('0')
    expect(popWorkspaceDraft(pushed)).toEqual({
      history: [],
      snapshot: pushed[0],
    })
    expect(popWorkspaceDraft([])).toBeNull()
  })

  it('bounds the history stack', () => {
    let stack: DraftState[] = []
    for (let index = 0; index < 60; index += 1) {
      stack = pushWorkspaceDraft(stack, state(String(index)))
    }
    expect(stack).toHaveLength(50)
    expect(stack[0]?.drafts.run).toBe('10')
    expect(stack[49]?.drafts.run).toBe('59')
  })
})

describe('workspace draft history controller undo grouping', () => {
  it('coalesces consecutive typing into the run it started', () => {
    const controller = history()
    controller.record(state('0'), typing('a'))
    controller.record(state('1'), typing('b'))
    controller.record(state('2'), typing('c'))

    const restored = controller.stepBack(state('3'))
    expect(restored?.drafts.run).toBe('0')
    expect(controller.canUndo).toBe(false)
    expect(controller.canRedo).toBe(true)
  })

  it('starts a new entry at a structural edit', () => {
    const controller = history()
    controller.record(state('0'), typing('a'))
    controller.record(state('1'), { kind: 'structural' })

    const restored = controller.stepBack(state('2'))
    expect(restored?.drafts.run).toBe('1')
  })

  it('closes the run across an undo, so the next keystroke is its own step', () => {
    const controller = history()
    controller.record(state('0'), typing('a'))
    controller.record(state('1'), typing('b'))
    controller.stepBack(state('2'))
    controller.record(state('0'), typing('c'))
    controller.record(state('0b'), typing('d'))

    const restored = controller.stepBack(state('3'))
    expect(restored?.drafts.run).toBe('0')
  })

  it('keeps redo correct after a grouped run', () => {
    const controller = history()
    controller.record(state('0'), typing('a'))
    controller.record(state('1'), typing('b'))
    controller.stepBack(state('2'))
    const forward = controller.stepForward(state('0'))
    expect(forward?.drafts.run).toBe('2')
  })

  it('starts a new entry once the typing group window has passed', () => {
    let now = 0
    const controller = history(() => now)
    controller.record(state('0'), typing('a'))
    now = 2_000
    controller.record(state('1'), typing('b'))

    expect(controller.stepBack(state('2'))?.drafts.run).toBe('1')
    expect(controller.stepBack(state('1b'))?.drafts.run).toBe('0')
  })

  it('translates both stacks, discards redo, and clears', () => {
    const controller = history()
    controller.record(state('0'))
    controller.record(state('1'))
    controller.stepBack(state('2'))

    expect(controller.translate((snapshot) => snapshot)).toEqual({
      translated: true,
    })
    controller.discardRedo()
    expect(controller.canRedo).toBe(false)
    expect(controller.canUndo).toBe(true)

    controller.clear()
    expect(controller.canUndo).toBe(false)
    expect(controller.canRedo).toBe(false)
  })

  it('leaves history untouched when a translation rejects a snapshot', () => {
    const controller = history()
    controller.record(state('0'))
    expect(controller.translate(() => null)).toEqual({ translated: false })
    expect(controller.canUndo).toBe(true)
  })
})
