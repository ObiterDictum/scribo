import { useParagraphFocus } from './paragraph-focus'
import {
  arrowKey,
  extendedEndpoint,
  moveInlineSelection,
  printableKey,
} from './paragraph-keys'
import { useRef } from 'react'
import type { CSSProperties } from 'react'
import { cn } from '../ui'
import { stepSelectionFocus } from '@scribo/core'
import { textDiff } from '@scribo/core'
import {
  copyEditableSelection,
  cutEditableSelection,
} from './paragraph-clipboard'
import type { InlineSlice } from '@scribo/core'
import {
  armVerticalDelivery,
  clearVerticalColumn,
  consumeVerticalDelivery,
  retainVerticalColumn,
  visualColumn,
  type ArrowNeighbor,
  type VerticalCaretColumn,
} from '@scribo/core'
import type { WrappedLine } from '@scribo/core'
import type {
  ParagraphSelectionBinding,
  ParagraphSelectionHandlers,
} from './paragraph-selection-binding'
import { revealTypingLine } from './paragraph-reveal'
import { selectPaintedText, type PaintedText } from './painted-caret'

export { revealTypingLine } from './paragraph-reveal'

export type { ParagraphSelectionBinding, ParagraphSelectionHandlers }
function insideTableCell(node: HTMLElement) {
  return node.closest('[data-table-cell]') !== null
}

export function ParagraphEditor({
  paragraphId,
  text,
  projection,
  trackedDescription,
  painted,
  selected,
  restoreCaret,
  style,
  className,
  lines,
  previous,
  next,
  previousCell,
  nextCell,
  verticalCaret,
  selection,
  onSelect,
  onFocusParagraph,
  onMoveCaret,
  onMoveCell,
  onTextSelection,
  onChangeText,
  onBackspace,
  onDelete,
  onEnter,
  onLineBreak,
  onInsertTab,
}: {
  paragraphId: string
  text: string
  trackedDescription?: string
  painted?: PaintedText
  projection?: InlineSlice
  selected: boolean
  restoreCaret?: number
  style?: CSSProperties
  className?: string
  lines: WrappedLine[]
  previous?: ArrowNeighbor
  next?: ArrowNeighbor
  previousCell?: ArrowNeighbor
  nextCell?: ArrowNeighbor
  verticalCaret?: VerticalCaretColumn
  selection?: ParagraphSelectionBinding
  onSelect: (offset?: number) => void
  onFocusParagraph?: () => void
  onMoveCaret?: (paragraphId: string, offset: number) => void
  onMoveCell?: (paragraphId: string, offset: number) => void
  onTextSelection?: (
    start: number,
    end: number,
    direction: 'forward' | 'backward',
  ) => void
  onChangeText: (next: string, caret?: number, point?: string) => void
  onBackspace: (offset: number) => void
  onDelete: (offset: number) => void
  onEnter: (offset: number, point?: string) => void
  onLineBreak: (offset: number, point?: string) => void
  onInsertTab: (from: number, to: number, point?: string) => void
}) {
  const editable = (at: number) => projection?.toEditable(at) ?? at
  const display = (at: number) => projection?.toDisplay(at) ?? at
  const pointAt = (at: number) => projection?.pointAt(at)
  const typed = ({
    value,
    selectionStart,
  }: HTMLTextAreaElement): { text: string; caret: number; point?: string } =>
    projection?.edit(value, selectionStart) ?? {
      text: value,
      caret: selectionStart,
    }
  const field = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  const written = useRef<{ from: number; to: number } | null>(null)
  const clearColumn = () => clearVerticalColumn(verticalCaret)
  const selectionFrom = selection?.range?.from
  const selectionTo = selection?.range?.to
  const selectionDirection = selection?.direction
  const selectionFocus = selection?.focus
  useParagraphFocus({
    field,
    written,
    selected,
    restoreCaret,
    text,
    projection,
    from: selectionFrom,
    to: selectionTo,
    direction: selectionDirection,
  })

  function applyPayload(node: HTMLTextAreaElement, data: string): boolean {
    const from = editable(node.selectionStart)
    const to = editable(node.selectionEnd)
    const point = pointAt(node.selectionStart)
    if (selection?.active) {
      if (data.length === 0) selection.onRejectInput()
      else if (selection.onPasteText)
        selection.onPasteText(data, from, to, point)
      else selection.onReplaceRange(data)
      return true
    }
    if (!selection?.onPasteText || data.length === 0) return false
    selection.onPasteText(data, from, to, point)
    return true
  }

  function focusEnd(node: HTMLTextAreaElement): {
    anchor: number
    focus: number
  } {
    const backward = node.selectionDirection === 'backward'
    return backward
      ? {
          anchor: editable(node.selectionEnd),
          focus: editable(node.selectionStart),
        }
      : {
          anchor: editable(node.selectionStart),
          focus: editable(node.selectionEnd),
        }
  }

  function applyDomInput(node: HTMLTextAreaElement) {
    if (!selection?.active) return
    const next = typed(node)
    const diff = textDiff(text, next.text, next.caret)
    if (diff.insert.length === 0) {
      selection.onRejectInput()
      return
    }
    selection.onReplaceRange(diff.insert)
  }

  return (
    <textarea
      ref={field}
      aria-label="Paragraph text"
      aria-description={trackedDescription}
      value={projection?.text ?? text}
      rows={1}
      onChange={(event) => {
        clearColumn()
        if (selection?.active) {
          if (composing.current) return
          applyDomInput(event.target)
          return
        }
        const next = typed(event.target)
        onChangeText(next.text, next.caret, next.point)
      }}
      onBeforeInput={(event) => {
        if (!selection?.active) return
        // SAFETY: onBeforeInput fires only for DOM beforeinput events whose nativeEvent is an InputEvent; inputType and data fall back to empty when absent, so a non-conforming event returns early below.
        const input = event.nativeEvent as InputEvent
        const inputType = input.inputType ?? ''
        if (inputType === 'insertCompositionText') return
        if (!inputType.startsWith('insert')) return
        event.preventDefault()
        const data =
          input.data ?? input.dataTransfer?.getData('text/plain') ?? ''
        if (data.length > 0) selection.onReplaceRange(data)
        else selection.onRejectInput()
      }}
      onFocus={() => {
        if (!consumeVerticalDelivery(verticalCaret, paragraphId)) clearColumn()
        if (onFocusParagraph) onFocusParagraph()
        else onSelect()
      }}
      onCompositionStart={() => {
        composing.current = true
        clearColumn()
      }}
      onCompositionEnd={(event) => {
        composing.current = false
        clearColumn()
        if (selection?.active) applyDomInput(event.currentTarget)
      }}
      onDrop={(event) => {
        const data = event.dataTransfer?.getData('text/plain') ?? ''
        if (!applyPayload(event.currentTarget, data)) return
        event.preventDefault()
      }}
      onDragOver={(event) => {
        if (selection?.active || selection?.onPasteText) event.preventDefault()
      }}
      onMouseDown={(event) => {
        clearColumn()
        selection?.onClear()
        if (!painted || event.button !== 0) return
        event.preventDefault()
        selectPaintedText(event.currentTarget, painted, event)
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || composing.current) return
        const cell =
          event.key === 'Tab' &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.metaKey
            ? event.shiftKey
              ? previousCell
              : nextCell
            : undefined
        if (cell && onMoveCell) {
          event.preventDefault()
          onMoveCell(cell.id, cell.text.length)
          return
        }
        const node = event.currentTarget
        const start = editable(node.selectionStart)
        const end = editable(node.selectionEnd)
        const arrow = arrowKey(event.key)
        const lineJump = event.key === 'Home' || event.key === 'End'
        const verticalKey =
          event.key === 'ArrowUp' || event.key === 'ArrowDown'
            ? event.key
            : null
        if (!verticalKey) clearColumn()
        if (
          selection &&
          lineJump &&
          !event.altKey &&
          (event.ctrlKey || event.metaKey)
        ) {
          event.preventDefault()
          selection.onDocumentEdge(
            event.key === 'Home' ? 'start' : 'end',
            event.shiftKey
              ? { paragraphId, offset: focusEnd(node).anchor }
              : null,
          )
          return
        }
        if (
          selection &&
          event.shiftKey &&
          (lineJump || (arrow && (event.ctrlKey || event.altKey)))
        ) {
          const { anchor, focus } = focusEnd(node)
          const step = extendedEndpoint(event.key, {
            paragraphId,
            text,
            lines,
            offset: selection.active ? (selectionFocus ?? focus) : focus,
            previous,
            next,
          })
          if (selection.active || step.paragraphId !== paragraphId) {
            event.preventDefault()
            selection.onExtend(step, { paragraphId, offset: anchor })
            return
          }
        }
        if (
          moveInlineSelection(event, {
            projection,
            text,
            paragraphId,
            lines,
            selection,
            onSelect,
            onTextSelection,
          })
        )
          return
        if (event.key === 'Tab' && !insideTableCell(node)) {
          event.preventDefault()
          if (event.shiftKey) return
          if (selection?.active) selection.onReplaceRange('\t')
          else onInsertTab(start, end, pointAt(node.selectionStart))
          return
        }
        if (event.key === 'Escape') {
          if (selection?.active) {
            event.preventDefault()
            selection.onCollapse('focus')
            return
          }
          if (selection?.onEscapeBlur) {
            event.preventDefault()
            selection.onEscapeBlur()
          }
          return
        }
        if (
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          event.key.toLowerCase() === 'a'
        ) {
          if (!selection) return
          event.preventDefault()
          selection.onSelectAll()
          return
        }
        if (
          selection?.active &&
          (arrow != null || lineJump) &&
          (event.ctrlKey || event.altKey || event.metaKey || lineJump)
        ) {
          event.preventDefault()
          selection.onCollapse(
            event.key === 'ArrowLeft' ||
              event.key === 'ArrowUp' ||
              event.key === 'Home'
              ? 'start'
              : 'end',
          )
          return
        }
        if (
          (event.key === 'Backspace' || event.key === 'Delete') &&
          selection?.active
        ) {
          event.preventDefault()
          selection.onDeleteRange()
          return
        }
        if (selection?.active && printableKey(event)) {
          event.preventDefault()
          selection.onReplaceRange(event.key)
          return
        }
        if (event.key === 'Enter' && selection?.active) {
          if (event.ctrlKey || event.altKey || event.metaKey) return
          event.preventDefault()
          if (event.shiftKey) selection.onLineBreakRange()
          else selection.onSplitRange()
          return
        }
        if (event.key === 'Enter' && event.shiftKey) {
          event.preventDefault()
          onLineBreak(start, pointAt(node.selectionStart))
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          onEnter(start, pointAt(node.selectionStart))
          return
        }
        if (event.key === 'Backspace' && start === end) {
          event.preventDefault()
          if (!projection?.recordedAt(node.selectionStart - 1))
            onBackspace(start)
          return
        }
        if (event.key === 'Delete' && start === end) {
          event.preventDefault()
          if (!projection?.recordedAt(node.selectionStart)) onDelete(start)
          return
        }
        if (event.ctrlKey || event.altKey || event.metaKey) return
        if (selection?.active && !event.shiftKey) {
          if (!arrow) return
          event.preventDefault()
          selection.onCollapse(
            arrow === 'ArrowLeft' || arrow === 'ArrowUp' ? 'start' : 'end',
          )
          return
        }
        if (!arrow) return
        const moving =
          selection?.active && selectionFocus != null
            ? { anchor: selectionFocus, focus: selectionFocus }
            : focusEnd(node)
        const column = verticalKey
          ? retainVerticalColumn(verticalCaret, lines, moving.focus)
          : visualColumn(lines, moving.focus)
        if (event.shiftKey) {
          if (!selection) return
          const step = stepSelectionFocus({
            key: arrow,
            paragraphId,
            offset: moving.focus,
            text,
            lines,
            column,
            previous,
            next,
          })
          if (!step) {
            if (verticalKey) clearColumn()
            return
          }
          if (step.paragraphId === paragraphId && !selection.active) return
          event.preventDefault()
          if (verticalKey) {
            armVerticalDelivery(verticalCaret, {
              paragraphId: step.paragraphId,
              offset: step.offset,
            })
          }
          selection.onExtend(step, { paragraphId, offset: moving.anchor })
          return
        }
        if (start !== end || !onMoveCaret) {
          if (verticalKey) clearColumn()
          return
        }
        const step = stepSelectionFocus({
          key: arrow,
          paragraphId,
          offset: start,
          text,
          lines,
          column,
          previous,
          next,
        })
        if (!step) {
          if (verticalKey) clearColumn()
          return
        }
        if (!verticalKey && step.paragraphId === paragraphId) return
        event.preventDefault()
        if (step.paragraphId === paragraphId) {
          node.setSelectionRange(display(step.offset), display(step.offset))
          written.current = { from: step.offset, to: step.offset }
          revealTypingLine(node)
          return
        }
        if (verticalKey) armVerticalDelivery(verticalCaret, step)
        onMoveCaret(step.paragraphId, step.offset)
      }}
      onPaste={(event) => {
        const data = event.clipboardData?.getData('text/plain') ?? ''
        if (!applyPayload(event.currentTarget, data)) return
        event.preventDefault()
      }}
      onCopy={(event) => {
        if (projection && !selection?.active) {
          copyEditableSelection(event, text, projection)
          return
        }
        if (!selection?.active) return
        event.preventDefault()
        selection.onCopyRange(event.clipboardData)
      }}
      onCut={(event) => {
        if (projection && !selection?.active) {
          onChangeText(cutEditableSelection(event, text, projection))
          return
        }
        if (!selection?.active) return
        event.preventDefault()
        selection.onCutRange(event.clipboardData)
      }}
      onClick={(event) => {
        event.stopPropagation()
        clearColumn()
        const { selectionStart, selectionEnd } = event.currentTarget
        // A drag ends in a click; placing a caret would drop its selection.
        if (selectionStart === selectionEnd) onSelect(editable(selectionStart))
      }}
      onSelect={(event) => {
        const from = editable(event.currentTarget.selectionStart)
        const to = editable(event.currentTarget.selectionEnd)
        const last = written.current
        if (last && last.from === from && last.to === to) return
        onTextSelection?.(
          from,
          to,
          event.currentTarget.selectionDirection === 'backward'
            ? 'backward'
            : 'forward',
        )
      }}
      className={cn(
        'block w-full resize-none overflow-hidden bg-transparent p-0 text-inherit',
        'caret-black border-0 outline-none focus-visible:ring-0',
        'selection:bg-[#b8d4f5]',
        style?.height == null && 'field-sizing-content',
        painted && 'scribo-painted-field',
        className,
      )}
      style={style}
    />
  )
}
