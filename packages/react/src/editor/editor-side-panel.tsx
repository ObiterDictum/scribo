import {
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import {
  clampSidePanelWidth,
  SIDE_PANEL_MAX_WIDTH,
  SIDE_PANEL_MIN_WIDTH,
  sidePanelWidthForKey,
} from './side-panel-width'

type DragState = {
  pointerId: number
  startX: number
  startWidth: number
  lastWidth: number
}

export function EditorSidePanel({
  width,
  onWidthChange,
  children,
}: {
  width: number
  onWidthChange: (width: number) => void
  children: ReactNode
}) {
  const drag = useRef<DragState | null>(null)
  const [dragging, setDragging] = useState(false)

  const endDrag = (element: HTMLElement, pointerId?: number) => {
    const current = drag.current
    if (!current) return
    drag.current = null
    setDragging(false)
    const capturedId = pointerId ?? current.pointerId
    if (element.hasPointerCapture?.(capturedId)) {
      element.releasePointerCapture(capturedId)
    }
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    const clamped = clampSidePanelWidth(width)
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: clamped,
      lastWidth: clamped,
    }
    setDragging(true)
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    event.preventDefault()
    const next = clampSidePanelWidth(
      current.startWidth + (current.startX - event.clientX),
    )
    if (next === current.lastWidth) return
    current.lastWidth = next
    onWidthChange(next)
  }

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    endDrag(event.currentTarget, event.pointerId)
  }

  const onLostPointerCapture = () => {
    drag.current = null
    setDragging(false)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = sidePanelWidthForKey(width, event.key)
    if (next === null) return
    event.preventDefault()
    onWidthChange(next)
  }

  return (
    <aside
      className="scribo-panel scribo-side-panel overflow-hidden"
      data-print-hide
      data-resizing={dragging ? 'true' : undefined}
      aria-label="Side panel"
      style={{ width, maxHeight: '100%' }}
    >
      <div
        role="separator"
        aria-label="Resize side panel"
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-valuemin={SIDE_PANEL_MIN_WIDTH}
        aria-valuemax={SIDE_PANEL_MAX_WIDTH}
        aria-valuetext={`${String(width)} pixels`}
        tabIndex={0}
        className="scribo-panel-resizer"
        data-dragging={dragging ? 'true' : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onLostPointerCapture={onLostPointerCapture}
        onKeyDown={onKeyDown}
      />
      {children}
    </aside>
  )
}
