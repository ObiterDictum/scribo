import {
  useMemo,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react'
import type { DocumentModelWire } from '@scribo/contracts'
import {
  applyPasteOverDocumentRange,
  applyReplaceDocumentRange,
  applySplitOverDocumentRange,
  applyUnjoinedDocumentRange,
  blockText,
  documentRangeRefusal,
  orderedSelection,
  reconcileSelection,
  refusalMessage,
  selectionCollapsed,
  selectionDirection,
  selectionPlainText,
  selectionSegments,
  storyFlowOrder,
  wholeDocumentSelection,
  type DocumentSelection,
  type EditorResult,
  type EditorState,
  type SelectionEndpoint,
  type SelectionOrder,
} from '@scribo/core'
import { useLatestCallback } from '../use-latest-callback'
import { caretAtPoint, followDrag } from './document-drag'
import type { ParagraphSelectionHandlers } from './paragraph-selection-binding'

/**
 * A selection that can run over several paragraphs. Selections inside one
 * paragraph stay with that paragraph's typing field until they leave it.
 */
export function useDocumentSelection(input: {
  model: DocumentModelWire
  state: EditorState
  paragraphId: string | null
  readOnly: boolean
  desk: RefObject<HTMLElement | null>
  /** Where a selection inside one paragraph started, or the caret. */
  anchor: SelectionEndpoint | null
  newId: () => string
  onPlaceCaret: (caret: SelectionEndpoint) => void
  onCommit: (
    result: EditorResult,
    start: SelectionEndpoint,
    end: SelectionEndpoint,
  ) => void
  /** Commits an edit whose two ends only the document itself can join. */
  onUnjoined:
    | ((
        result: EditorResult,
        start: SelectionEndpoint,
        end: SelectionEndpoint,
      ) => void)
    | undefined
  onRefused: (message: string) => void
}) {
  const { model, state, paragraphId, readOnly, desk, newId } = input
  const [stored, setStored] = useState<DocumentSelection | null>(null)
  const { inserts, deletedParagraphIds } = state
  const context = useMemo<SelectionOrder>(
    () => ({
      order: paragraphId
        ? storyFlowOrder(model, inserts, deletedParagraphIds, paragraphId)
        : [],
      textOf: (id) => blockText(model, state, id),
    }),
    [model, state, inserts, deletedParagraphIds, paragraphId],
  )
  const selection = useMemo(
    () => (readOnly ? null : reconcileSelection(context, stored)),
    [readOnly, context, stored],
  )
  const segments = useMemo(
    () => (selection ? selectionSegments(context, selection) : []),
    [context, selection],
  )

  const select = useLatestCallback((next: DocumentSelection) => {
    setStored(selectionCollapsed(next) ? null : next)
    input.onPlaceCaret(next.focus)
  })
  const clear = useLatestCallback(() => setStored(null))

  const edit = (
    apply: (
      start: SelectionEndpoint,
      end: SelectionEndpoint,
    ) => EditorResult | undefined,
    /** What goes in place of the selection, when it is in one paragraph. */
    text?: string,
  ): boolean => {
    if (!selection) return false
    const { start, end } = orderedSelection(context.order, selection)
    const apart =
      text === undefined || !input.onUnjoined
        ? undefined
        : applyUnjoinedDocumentRange(model, state, start, end, text)
    if (apart) {
      setStored(null)
      input.onUnjoined?.(apart, start, end)
      return true
    }
    const result = apply(start, end)
    if (!result) {
      const refusal = documentRangeRefusal(model, state, start, end)
      const message = refusalMessage(refusal ?? 'structure', true, true)
      if (message) input.onRefused(message)
      return false
    }
    setStored(null)
    input.onCommit(result, start, end)
    return true
  }
  const write = (text: string) =>
    edit(
      (start, end) => applyReplaceDocumentRange(model, state, start, end, text),
      text,
    )
  const replace = (pasted: string) => {
    const text = pasted.replace(/\r\n?/gu, '\n').replace(/\n$/u, '')
    return text.includes('\n')
      ? edit((start, end) =>
          applyPasteOverDocumentRange(model, state, start, end, text, newId),
        )
      : write(text)
  }
  const copy = (clipboard: DataTransfer | null): boolean => {
    if (!selection || !clipboard) return false
    clipboard.setData('text/plain', selectionPlainText(context, selection))
    return true
  }

  const collapse = useLatestCallback((edge: 'start' | 'end' | 'focus') => {
    if (!selection) return
    setStored(null)
    const ends = orderedSelection(context.order, selection)
    input.onPlaceCaret(edge === 'focus' ? selection.focus : ends[edge])
  })
  const extend = useLatestCallback(
    (focus: SelectionEndpoint, anchor: SelectionEndpoint) =>
      select({ anchor: selection?.anchor ?? anchor, focus }),
  )
  const selectAll = useLatestCallback(() => {
    const whole = wholeDocumentSelection(context)
    if (whole) select(whole)
  })
  const replaceRange = useLatestCallback((text: string) => void replace(text))
  const lineBreak = useLatestCallback(() => void write('\n'))
  const split = useLatestCallback(
    () =>
      void edit((start, end) =>
        applySplitOverDocumentRange(model, state, start, end, newId()),
      ),
  )
  const copyRange = useLatestCallback(
    (clipboard: DataTransfer | null) => void copy(clipboard),
  )
  const cutRange = useLatestCallback((clipboard: DataTransfer | null) => {
    if (copy(clipboard)) replace('')
  })
  const documentEdge = useLatestCallback(
    (edge: 'start' | 'end', anchor: SelectionEndpoint | null) => {
      const whole = wholeDocumentSelection(context)
      if (!whole) return
      const focus = edge === 'start' ? whole.anchor : whole.focus
      if (anchor) extend(focus, anchor)
      else {
        setStored(null)
        input.onPlaceCaret(focus)
      }
    },
  )

  const active = selection !== null
  const direction = selection
    ? selectionDirection(context.order, selection)
    : 'none'
  const handlers = useMemo<ParagraphSelectionHandlers>(
    () => ({
      active,
      direction,
      onExtend: extend,
      onCollapse: collapse,
      onSelectAll: selectAll,
      onReplaceRange: replaceRange,
      onDeleteRange: () => replaceRange(''),
      onLineBreakRange: lineBreak,
      onSplitRange: split,
      onCopyRange: copyRange,
      onCutRange: cutRange,
      onDocumentEdge: documentEdge,
      onClear: clear,
      onRejectInput: () => undefined,
    }),
    [active, direction],
  )

  const onMouseDownCapture = useLatestCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const node = desk.current
      const target = event.target
      if (readOnly || event.button !== 0 || !node) return
      if (!(target instanceof Element)) return
      if (!target.closest('[data-document-page]')) return
      if (target.closest('button, a, input, [data-picture-run-id]')) return
      const inOrder = new Set(context.order)
      const pointAt = (x: number, y: number) =>
        caretAtPoint(node, x, y, (id) => inOrder.has(id))
      const point = pointAt(event.clientX, event.clientY)
      if (!point) return
      const held = target.closest<HTMLElement>('[data-paragraph-id]')
      // Another story, such as a footnote, opens on click instead.
      if (held && !inOrder.has(held.dataset.paragraphId ?? '')) return
      const inField = target instanceof HTMLTextAreaElement
      const anchor = event.shiftKey
        ? (selection?.anchor ?? input.anchor ?? point)
        : point
      const extending =
        event.shiftKey &&
        (selection !== null || anchor.paragraphId !== point.paragraphId)
      if (extending) {
        event.preventDefault()
        event.stopPropagation()
        select({ anchor, focus: point })
      } else {
        clear()
        // The typing field selects its own text; elsewhere the browser's
        // selection would be drawn over this one.
        if (!inField) event.preventDefault()
      }
      let last = point
      let live = extending
      followDrag(node, (x, y) => {
        const focus = pointAt(x, y)
        if (!focus) return live
        if (!live && inField && focus.paragraphId === anchor.paragraphId)
          return false
        if (
          focus.paragraphId === last.paragraphId &&
          focus.offset === last.offset
        )
          return live
        last = focus
        live = true
        select({ anchor, focus })
        return true
      })
    },
  )

  return {
    selection,
    segments,
    handlers,
    select,
    clear,
    onMouseDownCapture,
  }
}
