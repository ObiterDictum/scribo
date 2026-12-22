import type { DocumentModelWire } from '@scribo/contracts'
import type { SelectionSegment } from './document-selection'
import {
  applyReplaceRange,
  type EditorResult,
  type EditorState,
} from './document-word-edits'

/** Replaces several pieces of text at once, given in document order. */
export function applyReplaceSegments(
  model: DocumentModelWire,
  state: EditorState,
  segments: readonly SelectionSegment[],
  insert: string,
): EditorResult | undefined {
  let result: EditorResult | undefined
  // Last first, so that earlier positions still hold.
  for (const { paragraphId, from, to } of [...segments].reverse()) {
    const next = applyReplaceRange(
      model,
      result?.state ?? state,
      paragraphId,
      from,
      to,
      insert,
    )
    if (next) result = next
  }
  return result
}
