import type { SelectionEndpoint } from '@scribo/core'
import { linePieces } from './painted-text'

const SCROLL_EDGE_PX = 24
const SCROLL_STEP_PX = 14

function verticalDistance(box: DOMRect, y: number): number {
  return y < box.top ? box.top - y : Math.max(0, y - box.bottom)
}

function nearest<T extends Element>(items: Iterable<T>, y: number) {
  let best: { item: T; distance: number } | undefined
  for (const item of items) {
    const distance = verticalDistance(item.getBoundingClientRect(), y)
    if (!best || distance < best.distance) best = { item, distance }
  }
  return best?.item
}

/** The text position nearest a point, measured on the painted lines. */
export function caretAtPoint(
  root: Element,
  x: number,
  y: number,
  editable: (paragraphId: string) => boolean,
): SelectionEndpoint | undefined {
  const usable = (node: Element | null | undefined): node is HTMLElement =>
    node instanceof HTMLElement &&
    root.contains(node) &&
    editable(node.dataset.paragraphId ?? '')
  const under = document.elementFromPoint(x, y)?.closest('[data-paragraph-id]')
  const paragraph = usable(under)
    ? under
    : nearest(
        [...root.querySelectorAll('[data-paragraph-id]')].filter(usable),
        y,
      )
  const paragraphId = paragraph?.dataset.paragraphId
  if (!paragraph || !paragraphId) return undefined
  const row = nearest(
    paragraph.querySelectorAll('[data-paragraph-text] [data-line-from]'),
    y,
  )
  if (!(row instanceof HTMLElement))
    return { paragraphId, offset: Number(paragraph.dataset.paragraphFrom ?? 0) }
  const from = Number(row.dataset.lineFrom)
  let end = 0
  for (const piece of linePieces(row, true)) {
    for (let at = 0; at < piece.to - piece.from; at += 1) {
      const box = characterBox(piece.node, at)
      if (box.width > 0 && x < box.left + box.width / 2)
        return { paragraphId, offset: from + piece.from + at }
    }
    end = piece.to
  }
  return { paragraphId, offset: from + end }
}

function characterBox(node: Text | HTMLElement, index: number): DOMRect {
  if (node instanceof HTMLElement) return node.getBoundingClientRect()
  const range = document.createRange()
  range.setStart(node, index)
  range.setEnd(node, index + 1)
  return range.getBoundingClientRect()
}

/**
 * Follows the pointer until it is released, scrolling near the edges. `onMove`
 * returns whether the drag is selecting; if it did, its closing click is
 * dropped so that it does not place a caret.
 */
export function followDrag(
  desk: HTMLElement,
  onMove: (x: number, y: number) => boolean,
): void {
  let pointer: { x: number; y: number } | undefined
  let selecting = false
  let frame = 0
  const update = () => {
    if (pointer) selecting = onMove(pointer.x, pointer.y)
  }
  const scroll = () => {
    frame = requestAnimationFrame(scroll)
    if (!pointer || !selecting) return
    const box = desk.getBoundingClientRect()
    const step =
      pointer.y < box.top + SCROLL_EDGE_PX
        ? -SCROLL_STEP_PX
        : pointer.y > box.bottom - SCROLL_EDGE_PX
          ? SCROLL_STEP_PX
          : 0
    const before = desk.scrollTop
    if (step !== 0) desk.scrollTop += step
    if (desk.scrollTop !== before) update()
  }
  const move = (event: MouseEvent) => {
    pointer = { x: event.clientX, y: event.clientY }
    update()
  }
  const swallow = (event: MouseEvent) => event.stopPropagation()
  const stop = () => {
    cancelAnimationFrame(frame)
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', stop)
    if (!selecting) return
    window.addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', swallow, true))
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', stop)
  frame = requestAnimationFrame(scroll)
}
