import type { DocumentModelWire } from '@scribo/contracts'
import { emphasisProperties } from './document-format-edits'
import type {
  EmphasisPatch,
  FormatDrafts,
  PendingEmphasis,
} from './document-format-types'
import { storyFlowOrder } from './document-story-flow'
import {
  applyInsertEmphasis,
  blockRuns,
  blockText,
  type EditorCaret,
  type EditorResult,
  type EditorState,
  type WordEdit,
} from './document-word-edits'

/** What an edit removed, as positions in the text before it. */
export type EditSpan = { start: EditorCaret; end: EditorCaret }

/** The text a word edit removes, from where the edit left the caret. */
export function wordEditSpan(
  model: DocumentModelWire,
  before: EditorState,
  edit: WordEdit,
  caret: EditorCaret,
): EditSpan {
  const { paragraphId, offset } = edit
  const at = { paragraphId, offset }
  if (edit.type === 'replace')
    return {
      start: { paragraphId, offset: edit.from ?? offset },
      end: { paragraphId, offset: edit.to ?? offset },
    }
  if (edit.type === 'deleteBackward') return { start: caret, end: at }
  if (edit.type === 'deleteForward') {
    if (offset < blockText(model, before, paragraphId).length)
      return { start: at, end: { paragraphId, offset: offset + 1 } }
    const order = storyFlowOrder(
      model,
      before.inserts,
      before.deletedParagraphIds,
      paragraphId,
    )
    const next = order[order.indexOf(paragraphId) + 1]
    return { start: at, end: next ? { paragraphId: next, offset: 0 } : at }
  }
  return { start: at, end: at }
}

/**
 * Keeps unsaved character formatting on its text through an edit, and gives
 * `typing`, formatting chosen with nothing selected, to the text just typed.
 *
 * Formatting on saved text is held by position, so text added or removed
 * before it, or a paragraph split or joined, would otherwise move it.
 */
export function carryEmphasis(input: {
  model: DocumentModelWire
  before: EditorState
  result: EditorResult
  span: EditSpan
  format: FormatDrafts
  typing?: EmphasisPatch
}): { state: EditorState; format: FormatDrafts } {
  const { model, before, span, typing } = input
  const { caret } = input.result
  const { start, end } = span
  let { state } = input.result
  const inserted =
    caret.paragraphId === start.paragraphId
      ? Math.max(0, caret.offset - start.offset)
      : 0
  const emphasis: PendingEmphasis[] = []
  const place = (item: PendingEmphasis, from: number, to: number) => {
    if (from >= to || !item.paragraphId) return
    const range = { paragraphId: item.paragraphId, from, to }
    if (state.inserts.some((insert) => insert.clientId === range.paragraphId))
      state = applyInsertEmphasis(model, state, range, emphasisProperties(item))
    else emphasis.push({ ...item, ...range })
  }
  let typed: EmphasisPatch = {}
  for (const item of input.format.emphasis) {
    const ranges =
      item.runId === undefined ? undefined : runRange(model, before, item, span)
    if (item.runId !== undefined) {
      emphasis.push(item)
      // The run keeps its formatting; text that left the paragraph does not.
      if (!ranges || caret.paragraphId === end.paragraphId) continue
    }
    const { paragraphId, from, to } = ranges ?? item
    if (paragraphId === undefined || from === undefined || to === undefined)
      continue
    const inStart = paragraphId === start.paragraphId
    const inEnd = paragraphId === end.paragraphId
    if (!inStart && !inEnd) {
      emphasis.push(item)
      continue
    }
    const properties = { ...emphasisProperties(item) }
    const moved = { ...properties, paragraphId: caret.paragraphId }
    const tailFrom = caret.offset + Math.max(0, from - end.offset)
    const tailTo = inEnd ? caret.offset + (to - end.offset) : tailFrom
    if (ranges) {
      place(moved, tailFrom, tailTo)
      continue
    }
    const headTo = inStart ? Math.min(to, start.offset) : from
    const covers =
      inserted > 0 &&
      inStart &&
      ((from < start.offset && to >= start.offset) ||
        (from === start.offset && to > from && !sameCaret(start, end)))
    if (covers && typing) typed = { ...typed, ...properties }
    if (covers && !typing) {
      place(moved, Math.min(from, start.offset), Math.max(caret.offset, tailTo))
      continue
    }
    place({ ...properties, paragraphId }, from, headTo)
    place(moved, tailFrom, tailTo)
  }
  if (typing && inserted > 0)
    place(
      { ...typed, ...typing, paragraphId: caret.paragraphId },
      start.offset,
      caret.offset,
    )
  const format = sameEmphasis(input.format.emphasis, emphasis)
    ? input.format
    : { ...input.format, emphasis }
  return { state, format }
}

/** Most typing moves no formatting, and then the document is not repainted. */
function sameEmphasis(
  before: readonly PendingEmphasis[],
  after: readonly PendingEmphasis[],
): boolean {
  return (
    before.length === after.length &&
    before.every((item, index) => {
      const next = after[index]
      if (item === next) return true
      return (
        next !== undefined &&
        item.runId === next.runId &&
        item.paragraphId === next.paragraphId &&
        item.from === next.from &&
        item.to === next.to &&
        sameProperties(emphasisProperties(item), emphasisProperties(next))
      )
    })
  )
}

function sameProperties(a: EmphasisPatch, b: EmphasisPatch): boolean {
  // SAFETY: Object.keys of an EmphasisPatch gives only its own property names.
  const keys = Object.keys(a) as Array<keyof EmphasisPatch>
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  )
}

function sameCaret(a: EditorCaret, b: EditorCaret): boolean {
  return a.paragraphId === b.paragraphId && a.offset === b.offset
}

/** The text of a formatted run, when it is in the paragraph an edit ends in. */
function runRange(
  model: DocumentModelWire,
  before: EditorState,
  item: PendingEmphasis,
  span: EditSpan,
) {
  const { paragraphId } = span.end
  let from = 0
  for (const run of blockRuns(model, before, paragraphId)) {
    const to = from + run.text.length
    if (run.id === item.runId) return { paragraphId, from, to }
    from = to
  }
  return undefined
}
