import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import type {
  DocumentParagraphWire,
  DocumentStyleWire,
} from '@scribo/contracts'
import { runFace, type ParagraphFace, type WrappedLine } from '@scribo/core'
import { linePieces, type PaintedPiece } from './painted-text'

type Box = { left: number; top: number; width: number; height: number }

/**
 * The typing field lays its text out in one font. When the painted text does
 * not match that font, the browser's own caret and highlight land in the wrong
 * place and have to be drawn against the painted text instead.
 */
export function needsPaintedCaret(
  paragraph: DocumentParagraphWire,
  face: ParagraphFace,
  styles: DocumentStyleWire[],
): boolean {
  return paragraph.runs.some((run) => {
    if (run.text.length === 0) return false
    if (run.text.includes('\t')) return true
    const own = runFace(run, face, styles)
    return (
      own.fontFamily !== face.run.fontFamily ||
      own.fontSizePx !== face.run.fontSizePx ||
      Boolean(own.bold) !== Boolean(face.run.bold) ||
      Boolean(own.italic) !== Boolean(face.run.italic) ||
      own.vertAlign === 'superscript' ||
      own.vertAlign === 'subscript'
    )
  })
}

function characterBox(piece: PaintedPiece, index: number): DOMRect | undefined {
  if (piece.node instanceof HTMLElement)
    return piece.node.getBoundingClientRect()
  const range = document.createRange()
  range.setStart(piece.node, index)
  range.setEnd(piece.node, index + 1)
  return range.getBoundingClientRect?.()
}

function caretBox(line: Element, offset: number): Box {
  const pieces = linePieces(line)
  const before = pieces.find(
    (piece) => offset > piece.from && offset <= piece.to,
  )
  const piece = before ?? pieces.find((item) => item.to > item.from)
  const box = piece
    ? characterBox(piece, before ? offset - piece.from - 1 : 0)
    : undefined
  if (piece && box) {
    const height = piece.node instanceof Text ? box.height : 0
    if (height > 0)
      return {
        left: before ? box.right : box.left,
        top: box.top,
        width: 0,
        height,
      }
  }
  const row = line.getBoundingClientRect()
  return {
    left: box ? (before ? box.right : box.left) : row.left,
    top: row.top,
    width: 0,
    height: row.height,
  }
}

function lineAt(lines: WrappedLine[], offset: number): number {
  const after = lines.findIndex((line) => line.from > offset)
  return Math.max(0, (after === -1 ? lines.length : after) - 1)
}

/** The text position nearest a point, measured on the painted lines. */
export function paintedOffsetAt(
  overlay: HTMLElement,
  lines: WrappedLine[],
  clientX: number,
  clientY: number,
): number {
  const rows = [...overlay.children]
  const found = rows.findIndex(
    (row) => clientY < row.getBoundingClientRect().bottom,
  )
  const index = found === -1 ? rows.length - 1 : found
  const row = rows[index]
  const line = lines[index]
  if (!row || !line) return 0
  for (const piece of linePieces(row)) {
    for (let at = 0; at < piece.to - piece.from; at += 1) {
      const box = characterBox(piece, at)
      if (box && box.width > 0 && clientX < box.left + box.width / 2)
        return line.from + piece.from + at
    }
  }
  // A position after the space a line wraps on belongs to the next line.
  const next = lines[index + 1]
  return next && next.from === line.to
    ? Math.max(line.from, line.to - 1)
    : line.to
}

/** The word, or run of spaces or punctuation, around a text position. */
export function wordRangeAt(
  text: string,
  offset: number,
): { from: number; to: number } {
  for (const match of text.matchAll(
    /(?:[\p{L}\p{N}\p{M}_'’]|(?<=\p{N})[.,](?=\p{N}))+|\s+|[^\p{L}\p{N}\p{M}_\s]+/gu,
  )) {
    const to = match.index + match[0].length
    if (offset < to) return { from: match.index, to }
  }
  return { from: text.length, to: text.length }
}

export type PaintedText = {
  overlay: RefObject<HTMLDivElement | null>
  lines: WrappedLine[]
}

/** Places the selection from the pointer, and follows it while dragging. */
export function selectPaintedText(
  node: HTMLTextAreaElement,
  painted: PaintedText,
  pointer: {
    clientX: number
    clientY: number
    detail: number
    shiftKey: boolean
  },
): void {
  const at = (x: number, y: number) =>
    painted.overlay.current
      ? paintedOffsetAt(painted.overlay.current, painted.lines, x, y)
      : 0
  const offset = at(pointer.clientX, pointer.clientY)
  node.focus({ preventScroll: true })
  if (pointer.detail >= 3) {
    node.setSelectionRange(0, node.value.length)
    return
  }
  if (pointer.detail === 2) {
    const word = wordRangeAt(node.value, offset)
    node.setSelectionRange(word.from, word.to)
    return
  }
  const anchor = pointer.shiftKey
    ? node.selectionDirection === 'backward'
      ? node.selectionEnd
      : node.selectionStart
    : offset
  const extend = (to: number) =>
    node.setSelectionRange(
      Math.min(anchor, to),
      Math.max(anchor, to),
      to < anchor ? 'backward' : 'forward',
    )
  extend(offset)
  const move = (event: MouseEvent) => extend(at(event.clientX, event.clientY))
  const stop = () => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', stop)
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', stop)
}

type Drawn = { caret?: Box; at: number; highlights: Box[] }
const NOTHING: Drawn = { at: 0, highlights: [] }

/** Draws the typing field's caret and selection over the painted text. */
export function PaintedCaret({
  overlay,
  lines,
  text,
}: PaintedText & { text: string }) {
  const [drawn, setDrawn] = useState<Drawn>(NOTHING)

  const measure = () => {
    const next = measureSelection(overlay.current, lines)
    setDrawn((current) =>
      JSON.stringify(current) === JSON.stringify(next) ? current : next,
    )
  }
  useLayoutEffect(measure, [overlay, lines, text])
  useEffect(() => {
    const events = ['selectionchange', 'focusin', 'focusout'] as const
    for (const name of events) document.addEventListener(name, measure)
    window.addEventListener('resize', measure)
    return () => {
      for (const name of events) document.removeEventListener(name, measure)
      window.removeEventListener('resize', measure)
    }
  })

  return (
    <div
      aria-hidden="true"
      data-painted-caret
      data-print-hide
      className="pointer-events-none absolute inset-0"
    >
      {drawn.highlights.map((box) => (
        <div
          key={`${box.top}`}
          className="scribo-painted-highlight"
          style={box}
        />
      ))}
      {drawn.caret ? (
        <div
          key={drawn.at}
          className="scribo-painted-caret"
          style={{
            left: drawn.caret.left,
            top: drawn.caret.top,
            height: drawn.caret.height,
          }}
        />
      ) : null}
    </div>
  )
}

function measureSelection(
  overlay: HTMLElement | null,
  lines: WrappedLine[],
): Drawn {
  const field = document.activeElement
  if (
    !overlay ||
    !(field instanceof HTMLTextAreaElement) ||
    field.parentElement !== overlay.parentElement
  )
    return NOTHING
  const origin = overlay.getBoundingClientRect()
  // Client boxes include the page zoom; the drawn layer is laid out inside it.
  const scale = overlay.offsetWidth > 0 ? origin.width / overlay.offsetWidth : 1
  const local = (box: Box): Box => ({
    left: (box.left - origin.left) / scale,
    top: (box.top - origin.top) / scale,
    width: box.width / scale,
    height: box.height / scale,
  })
  const from = field.selectionStart
  const to = field.selectionEnd
  if (from === to) {
    const index = lineAt(lines, from)
    const row = overlay.children[index]
    const line = lines[index]
    if (!row || !line) return NOTHING
    return {
      at: from,
      highlights: [],
      caret: local(caretBox(row, from - line.from)),
    }
  }
  const highlights = lines.flatMap((line, index) => {
    const row = overlay.children[index]
    const start = Math.max(from, line.from)
    const end = Math.min(to, line.to)
    if (!row || start >= end) return []
    const left = caretBox(row, start - line.from).left
    const right = caretBox(row, end - line.from).left
    const box = row.getBoundingClientRect()
    return [
      local({ left, top: box.top, width: right - left, height: box.height }),
    ]
  })
  return { at: from, highlights }
}
