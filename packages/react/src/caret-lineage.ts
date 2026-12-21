import type { DocumentSelection } from '@scribo/core'
import { useBrowserLayoutEffect } from './use-browser-layout-effect'

export type CaretPlacement = { paragraphId: string; offset: number }

/**
 * Finds a paragraph again after a save. Some ids are only positions, so the
 * same id can name another paragraph once one is added above it; place in the
 * document decides while the save kept every paragraph. When it did not (a
 * tracked deletion stays in the document), ids are the best guide left.
 */
export function savedParagraphId(
  paragraphId: string,
  before: readonly string[],
  after: readonly string[],
): string | undefined {
  const index = before.indexOf(paragraphId)
  if (index !== -1 && before.length === after.length) return after[index]
  if (after.includes(paragraphId)) return paragraphId
  if (index === -1) return undefined
  for (let step = 1; step <= index; step += 1) {
    const anchor = after.indexOf(before[index - step] ?? '')
    if (anchor !== -1) return after[anchor + step]
  }
  return after[index]
}

export function remapCaretPlacement(
  placement: CaretPlacement,
  paragraphRemap: ReadonlyMap<string, string>,
): CaretPlacement {
  return {
    ...placement,
    paragraphId:
      paragraphRemap.get(placement.paragraphId) ?? placement.paragraphId,
  }
}

export function remapDocumentSelection(
  selection: DocumentSelection,
  paragraphRemap: ReadonlyMap<string, string>,
): DocumentSelection {
  return {
    anchor: remapCaretPlacement(selection.anchor, paragraphRemap),
    focus: remapCaretPlacement(selection.focus, paragraphRemap),
  }
}

export function useCaretLineageRemap({
  paragraphRemap,
  setSelectedParagraphId,
  setRestoreCaret,
  setSelection,
}: {
  paragraphRemap: ReadonlyMap<string, string>
  setSelectedParagraphId: (
    update: (current: string | null) => string | null,
  ) => void
  setRestoreCaret: (
    update: (current: CaretPlacement | null) => CaretPlacement | null,
  ) => void
  setSelection: (
    update: (current: DocumentSelection | null) => DocumentSelection | null,
  ) => void
}) {
  useBrowserLayoutEffect(() => {
    if (paragraphRemap.size === 0) return
    const remap = (id: string) => paragraphRemap.get(id) ?? id
    setSelectedParagraphId((current) => (current ? remap(current) : current))
    setRestoreCaret((current) =>
      current ? remapCaretPlacement(current, paragraphRemap) : current,
    )
    setSelection((current) =>
      current ? remapDocumentSelection(current, paragraphRemap) : current,
    )
  }, [paragraphRemap, setSelectedParagraphId, setRestoreCaret, setSelection])
}
