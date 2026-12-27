import { useEffect, useRef } from 'react'
import { insertPlainText, type LocalInsert } from '@scribo/core'
import { textDiff } from '@scribo/core'
import type { ParagraphWordEdit } from './model-paragraph'
import { clearVerticalColumn, type VerticalCaretColumn } from '@scribo/core'
import { revealTypingLine } from './paragraph-editor'
import { focusParagraphField } from './paragraph-focus'
import { DEFAULT_TAB_STOP_PX } from '@scribo/core'

export function PendingInsert({
  insert,
  tracked = false,
  selected,
  verticalCaret,
  onSelect,
  onPasteText,
  onTextChange,
  onInsertParagraph,
  onDeleteParagraph,
  onJoinPrevious,
  onWordEdit,
  restoreCaret,
}: {
  insert: LocalInsert
  tracked?: boolean
  selected: boolean
  verticalCaret?: VerticalCaretColumn
  onSelect: (offset?: number) => void
  onPasteText?: (
    paragraphId: string,
    text: string,
    from: number,
    to: number,
  ) => void
  onTextChange?: (clientId: string, text: string) => void
  onInsertParagraph?: (afterParagraphId: string) => void
  onDeleteParagraph?: (paragraphId: string) => void
  onJoinPrevious?: (paragraphId: string) => boolean | void
  onWordEdit?: (edit: ParagraphWordEdit) => void
  restoreCaret?: { paragraphId: string; offset: number } | null
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const programmaticFocus = useRef(false)
  const clearColumn = () => clearVerticalColumn(verticalCaret)
  const text = insertPlainText(insert)
  const restore =
    restoreCaret?.paragraphId === insert.clientId
      ? restoreCaret.offset
      : undefined
  useEffect(() => {
    if (!selected) return
    const node = field.current
    if (!node) return
    programmaticFocus.current = true
    focusParagraphField(node)
    programmaticFocus.current = false
    if (restore != null) {
      const offset = Math.min(restore, node.value.length)
      node.setSelectionRange(offset, offset)
    }
    revealTypingLine(node)
  }, [selected, restore])

  return (
    <div
      data-paragraph-id={insert.clientId}
      aria-current={selected ? 'true' : undefined}
      aria-label={tracked ? 'Pending tracked insertion' : 'Pending paragraph'}
      role={tracked ? 'insertion' : undefined}
      data-inline-change={tracked ? `pending:${insert.clientId}` : undefined}
      data-inline-editable={tracked || undefined}
      data-pending-revision={tracked || undefined}
      onClick={() => onSelect(field.current?.selectionStart ?? undefined)}
      className="relative min-h-[1.15em]"
    >
      {tracked && !text ? (
        <span
          data-paragraph-mark
          data-inline-change={`pending:${insert.clientId}:mark`}
          aria-label="Inserted paragraph mark"
          className="pointer-events-none absolute text-[#21613e] underline"
        >
          ¶
        </span>
      ) : null}
      <textarea
        ref={field}
        aria-label="Pending paragraph text"
        value={text}
        rows={1}
        onChange={(event) => {
          clearColumn()
          const next = event.target.value
          if (onWordEdit) {
            const diff = textDiff(text, next, event.target.selectionStart)
            onWordEdit({
              type: 'replace',
              paragraphId: insert.clientId,
              offset: diff.from,
              from: diff.from,
              to: diff.to,
              insert: diff.insert,
            })
            return
          }
          onTextChange?.(insert.clientId, next)
        }}
        onFocus={() => {
          clearColumn()
          if (programmaticFocus.current) return
          onSelect(field.current?.selectionStart ?? undefined)
        }}
        onPaste={(event) => {
          if (!onPasteText) return
          const data = event.clipboardData?.getData('text/plain') ?? ''
          if (data.length === 0) return
          event.preventDefault()
          clearColumn()
          onPasteText(
            insert.clientId,
            data,
            event.currentTarget.selectionStart,
            event.currentTarget.selectionEnd,
          )
        }}
        onDrop={(event) => {
          if (!onPasteText) return
          const data = event.dataTransfer?.getData('text/plain') ?? ''
          if (data.length === 0) return
          event.preventDefault()
          clearColumn()
          onPasteText(
            insert.clientId,
            data,
            event.currentTarget.selectionStart,
            event.currentTarget.selectionEnd,
          )
        }}
        onCompositionStart={clearColumn}
        onCompositionEnd={clearColumn}
        onMouseDown={clearColumn}
        onKeyDown={(event) => {
          clearColumn()
          const start = event.currentTarget.selectionStart
          const end = event.currentTarget.selectionEnd
          if (
            event.key === 'Tab' &&
            !event.currentTarget.closest('[data-table-cell]')
          ) {
            event.preventDefault()
            if (event.shiftKey) return
            if (onWordEdit) {
              onWordEdit({
                type: 'replace',
                paragraphId: insert.clientId,
                offset: start,
                from: start,
                to: end,
                insert: '\t',
              })
              return
            }
            const next = `${text.slice(0, start)}\t${text.slice(end)}`
            onTextChange?.(insert.clientId, next)
            field.current?.setSelectionRange(start + 1, start + 1)
            return
          }
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            if (onWordEdit) {
              onWordEdit({
                type: 'split',
                paragraphId: insert.clientId,
                offset: start,
              })
              return
            }
            onInsertParagraph?.(insert.clientId)
            return
          }
          if (event.key === 'Backspace' && start === end) {
            if (onWordEdit) {
              event.preventDefault()
              onWordEdit({
                type: 'deleteBackward',
                paragraphId: insert.clientId,
                offset: start,
              })
              return
            }
            if (start === 0) {
              event.preventDefault()
              if (onJoinPrevious?.(insert.clientId)) return
              if (text.length === 0) {
                onDeleteParagraph?.(insert.clientId)
              }
            }
            return
          }
          if (
            event.key === 'Delete' &&
            start === end &&
            start === text.length
          ) {
            event.preventDefault()
            onWordEdit?.({
              type: 'deleteForward',
              paragraphId: insert.clientId,
              offset: start,
            })
          }
        }}
        onClick={(event) => {
          clearColumn()
          event.stopPropagation()
          onSelect(field.current?.selectionStart ?? undefined)
        }}
        className={`field-sizing-content caret-black block w-full resize-none overflow-hidden border-0 bg-transparent p-0 outline-none print:hidden ${tracked ? 'text-[#21613e] underline' : 'text-inherit'}`}
        style={{
          lineHeight: '1.15',
          minHeight: '1.15em',
          tabSize: DEFAULT_TAB_STOP_PX,
        }}
      />

      <div
        data-pending-insert-print
        aria-hidden="true"
        className={`hidden min-w-0 whitespace-pre-wrap print:block ${tracked ? 'text-[#21613e] underline' : ''}`}
        style={{
          lineHeight: '1.15',
          minHeight: '1.15em',
        }}
      >
        {text.length > 0 ? text : '\u00a0'}
      </div>
    </div>
  )
}
