import { useLayoutEffect, useState } from 'react'
import { ChatText, Scales, TextB, TextItalic } from '../ui/icons'
import { EditorIconButton } from './editor-controls'
import type { DocumentFormatToolbar } from './ribbon-types'

export type SelectionToolbarPosition = { left: number; top: number }

export function EditorSelectionToolbar({
  visible,
  format,
  position: fixedPosition,
  canComment = false,
  onComment,
  onCite,
}: {
  visible: boolean
  format?: DocumentFormatToolbar
  position?: SelectionToolbarPosition | null
  canComment?: boolean
  onComment?: () => void
  onCite?: () => void
}) {
  const [measured, setMeasured] = useState<SelectionToolbarPosition | null>(
    null,
  )
  useLayoutEffect(() => {
    if (!visible || fixedPosition !== undefined) {
      setMeasured(null)
      return
    }
    const measure = () => {
      const selection = window.getSelection()
      if (!selection || selection.rangeCount === 0) return
      const range = selection.getRangeAt(0)
      if (typeof range.getBoundingClientRect !== 'function') return
      const rect = range.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return
      const above = rect.top > 56
      setMeasured({
        left: Math.min(
          Math.max(8, rect.left + rect.width / 2 - 96),
          innerWidth - 200,
        ),
        top: above ? rect.top - 44 : rect.bottom + 8,
      })
    }
    measure()
    document.addEventListener('selectionchange', measure)
    return () => document.removeEventListener('selectionchange', measure)
  }, [visible, fixedPosition])
  const position = fixedPosition !== undefined ? fixedPosition : measured
  if (!visible || !position) return null
  const emphasisUnavailable = format?.emphasisUnavailable
  return (
    <div
      role="toolbar"
      aria-label="Selection tools"
      className="scribo-selection-toolbar fixed z-30 flex items-center gap-1 rounded-md border border-line bg-raised px-1 py-1 shadow-lg"
      style={{ left: position.left, top: position.top }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <EditorIconButton
        label="Bold"
        pressed={format?.bold}
        disabled={!format || Boolean(emphasisUnavailable)}
        disabledReason={emphasisUnavailable}
        onClick={format?.onToggleBold}
        icon={<TextB size={16} aria-hidden />}
      />
      <EditorIconButton
        label="Italic"
        pressed={format?.italic}
        disabled={!format || Boolean(emphasisUnavailable)}
        disabledReason={emphasisUnavailable}
        onClick={format?.onToggleItalic}
        icon={<TextItalic size={16} aria-hidden />}
      />
      {onComment ? (
        <>
          <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
          <EditorIconButton
            label="Comment on selection"
            disabled={!canComment}
            disabledReason="Comments are not available on this document."
            onClick={onComment}
            icon={<ChatText size={16} aria-hidden />}
          />
        </>
      ) : null}
      {onCite ? (
        <EditorIconButton
          label="Cite in document"
          onClick={onCite}
          icon={<Scales size={16} aria-hidden />}
        />
      ) : null}
    </div>
  )
}
