import type { DocumentModelWire } from '@scribo/contracts'
import { blockText, emptyEditorState, type EditorState } from '@scribo/core'

/** Characters `from` to `to` of one paragraph's text. */
export type EditorTextRange = {
  readonly paragraphId: string
  readonly from: number
  readonly to: number
}

/** What the person has selected, as the host sees it. */
export type EditorSelection = {
  /** Where typing would go: the caret, or the end of the selection. */
  readonly caret: { readonly paragraphId: string; readonly offset: number }
  /** The selected text, one range per paragraph in reading order. Empty when there is only a caret. */
  readonly ranges: readonly EditorTextRange[]
  /** The selected text, with a line feed between paragraphs. */
  readonly text: string
  /**
   * Whether a paragraph it touches has unsaved text edits. Offsets count the
   * edited text, so they only line up with `model` once those are saved.
   */
  readonly edited: boolean
}

const SAVED = emptyEditorState()

/** Text for the host to bring into view: a whole paragraph, a caret, or a range in one paragraph. */
export type EditorRevealTarget = {
  readonly paragraphId: string
  readonly from?: number
  readonly to?: number
  readonly endParagraphId?: string
  readonly endOffset?: number
}

/** Calls the host can make on a mounted editor, through its `ref`. */
export type ScriboEditorHandle = {
  /**
   * Scrolls to the paragraph and selects `from` to `to`, or puts the caret at
   * `from`. Offsets count the text as currently edited, as in
   * `EditorSelection`. Returns false when the paragraph is not in the document.
   */
  reveal: (target: EditorRevealTarget) => boolean
}

/** The offsets `reveal` selects, kept within a paragraph of `length` characters. */
export function revealOffsets(target: EditorRevealTarget, length: number) {
  const within = (offset: number) => Math.max(0, Math.min(offset, length))
  const start = within(target.from ?? 0)
  const end = within(target.to ?? start)
  return { from: Math.min(start, end), to: Math.max(start, end) }
}

export function describeSelection(
  model: DocumentModelWire,
  state: EditorState,
  caret: EditorSelection['caret'],
  ranges: readonly EditorTextRange[],
): EditorSelection {
  const selected = ranges.filter(({ from, to }) => to > from)
  const last = selected.length > 0 ? ranges.at(-1) : undefined
  const touched = new Set([
    caret.paragraphId,
    ...selected.map(({ paragraphId }) => paragraphId),
  ])
  return {
    caret: last ? { paragraphId: last.paragraphId, offset: last.to } : caret,
    ranges: selected,
    text: selected
      .map(({ paragraphId, from, to }) =>
        blockText(model, state, paragraphId).slice(from, to),
      )
      .join('\n'),
    edited: [...touched].some(
      (paragraphId) =>
        state.inserts.some(({ clientId }) => clientId === paragraphId) ||
        state.deletedParagraphIds.includes(paragraphId) ||
        blockText(model, state, paragraphId) !==
          blockText(model, SAVED, paragraphId),
    ),
  }
}

export function sameSelection(
  left: EditorSelection | null,
  right: EditorSelection | null,
) {
  if (left === right) return true
  if (!left || !right) return false
  return (
    left.caret.paragraphId === right.caret.paragraphId &&
    left.caret.offset === right.caret.offset &&
    left.edited === right.edited &&
    left.text === right.text &&
    left.ranges.length === right.ranges.length &&
    left.ranges.every((range, index) => {
      const other = right.ranges[index]
      return (
        other?.paragraphId === range.paragraphId &&
        other.from === range.from &&
        other.to === range.to
      )
    })
  )
}
