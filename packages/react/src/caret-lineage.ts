import type { DocumentSelection } from '@scribo/core'
export { savedParagraphId } from '@scribo/core'
import { useBrowserLayoutEffect } from './use-browser-layout-effect'

export type CaretPlacement = { paragraphId: string; offset: number }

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
