import { clampPanelPosition } from '../ui'

export type Rect = { left: number; top: number; width: number; height: number }
export type PanelOffset = { x: number; y: number }

export type FormattingPanelPlacement = {
  mode: 'floating' | 'sheet'
  left: number
  top: number
  maxHeight: number
  size?: { width: number; height: number }
  reserved: number
}

const EDGE = 8
const MIN_FLOATING_WIDTH = 640
const MIN_FLOATING_HEIGHT = 360
const MIN_SHEET_WIDTH = 280
const MIN_SHEET_HEIGHT = 180
const MAX_SHEET_HEIGHT = 360
const SHEET_SHARE = 0.4

export function intersectRects(first: Rect, second: Rect): Rect {
  const left = Math.max(first.left, second.left)
  const top = Math.max(first.top, second.top)
  const right = Math.min(first.left + first.width, second.left + second.width)
  const bottom = Math.min(first.top + first.height, second.top + second.height)
  return {
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  }
}

function sheetHeight(available: number) {
  return Math.round(
    Math.min(
      Math.max(MIN_SHEET_HEIGHT, available * SHEET_SHARE),
      MAX_SHEET_HEIGHT,
    ),
  )
}

export function placeFormattingPanel({
  viewport,
  editor,
  visible,
  sheetBottom,
  toolbar,
  panel,
  offset,
}: {
  viewport: Rect
  editor: Rect
  visible: Rect
  sheetBottom: number
  toolbar: Rect | null
  panel: { width: number; height: number }
  offset: PanelOffset | null
}): FormattingPanelPlacement {
  const fits = (rect: Rect, width: number, height: number) =>
    Math.min(rect.width, viewport.width) >= width &&
    Math.min(rect.height, viewport.height) >= height

  if (!fits(editor, MIN_FLOATING_WIDTH, MIN_FLOATING_HEIGHT)) {
    if (
      visible.width >= MIN_SHEET_WIDTH &&
      visible.height >= MIN_FLOATING_HEIGHT
    ) {
      const height = sheetHeight(visible.height)
      const bottom = Math.min(sheetBottom, visible.top + visible.height)
      return {
        mode: 'sheet',
        left: Math.round(visible.left),
        top: Math.round(bottom - height),
        maxHeight: height,
        size: { width: Math.round(visible.width), height },
        reserved: Math.round(Math.max(0, sheetBottom - bottom + height)),
      }
    }
    if (!fits(viewport, MIN_FLOATING_WIDTH, MIN_FLOATING_HEIGHT)) {
      const height = Math.min(viewport.height, sheetHeight(viewport.height))
      const middle = visible.top + visible.height / 2
      const editorIsLow = middle > viewport.top + viewport.height / 2
      return {
        mode: 'sheet',
        left: Math.round(viewport.left),
        top: Math.round(
          editorIsLow ? viewport.top : viewport.top + viewport.height - height,
        ),
        maxHeight: height,
        size: { width: Math.round(viewport.width), height },
        reserved: 0,
      }
    }
  }

  const area =
    visible.width >= panel.width + 2 * EDGE &&
    visible.height >= MIN_FLOATING_HEIGHT / 2
      ? visible
      : viewport
  const maxHeight = Math.max(0, Math.round(area.height - 2 * EDGE))
  const size = { ...panel, height: Math.min(panel.height, maxHeight) }
  const wanted = offset
    ? { x: editor.left + offset.x, y: editor.top + offset.y }
    : defaultPosition(area, toolbar, size)
  const kept = clampPanelPosition(
    { x: wanted.x - area.left, y: wanted.y - area.top },
    area,
    size,
    EDGE,
  )
  return {
    mode: 'floating',
    left: Math.round(area.left + kept.x),
    top: Math.round(area.top + kept.y),
    maxHeight,
    reserved: 0,
  }
}

function defaultPosition(
  area: Rect,
  toolbar: Rect | null,
  panel: { width: number; height: number },
): PanelOffset {
  if (!toolbar) return { x: area.left + area.width, y: area.top }
  const below = toolbar.top + toolbar.height + EDGE
  const above = toolbar.top - panel.height - EDGE
  const toolbarIsLow = toolbar.top > area.top + area.height / 2
  return {
    x: toolbar.left + toolbar.width - panel.width,
    y: toolbarIsLow ? above : below,
  }
}
