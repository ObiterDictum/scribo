import { useEffect, useState, type RefObject } from 'react'
import { useBrowserLayoutEffect } from '../use-browser-layout-effect'
import { useLatestCallback } from '../use-latest-callback'
import {
  intersectRects,
  placeFormattingPanel,
  type FormattingPanelPlacement,
  type PanelOffset,
  type Rect,
} from './formatting-panel-placement'

const UNPLACED: FormattingPanelPlacement = {
  mode: 'floating',
  left: 0,
  top: 0,
  maxHeight: 0,
  reserved: 0,
}

function visibleViewport(): Rect {
  const { visualViewport } = window
  if (visualViewport && Math.abs(visualViewport.scale - 1) < 0.01) {
    return {
      left: visualViewport.offsetLeft,
      top: visualViewport.offsetTop,
      width: visualViewport.width,
      height: visualViewport.height,
    }
  }
  return {
    left: 0,
    top: 0,
    width: window.innerWidth,
    height: window.innerHeight,
  }
}

function visiblePart(element: Element, viewport: Rect): Rect {
  let visible = intersectRects(element.getBoundingClientRect(), viewport)
  for (
    let parent = element.parentElement;
    parent && parent !== document.body;
    parent = parent.parentElement
  ) {
    const { overflowX, overflowY } = getComputedStyle(parent)
    if (overflowX === 'visible' && overflowY === 'visible') continue
    visible = intersectRects(visible, parent.getBoundingClientRect())
  }
  return visible
}

function samePlacement(
  first: FormattingPanelPlacement,
  second: FormattingPanelPlacement,
) {
  return (
    first.mode === second.mode &&
    first.left === second.left &&
    first.top === second.top &&
    first.maxHeight === second.maxHeight &&
    first.reserved === second.reserved &&
    first.size?.width === second.size?.width &&
    first.size?.height === second.size?.height
  )
}

export function useFormattingPanelPlacement({
  open,
  panel,
  editor,
  anchor,
}: {
  open: boolean
  panel: RefObject<HTMLElement | null>
  editor: RefObject<HTMLElement | null> | undefined
  anchor: HTMLElement | null
}) {
  const [offset, setOffset] = useState<PanelOffset | null>(null)
  const [placement, setPlacement] = useState(UNPLACED)

  const measure = (wanted: PanelOffset | null) => {
    const node = panel.current
    if (!node) return null
    const viewport = visibleViewport()
    const root = editor?.current ?? null
    const editorRect = root?.getBoundingClientRect() ?? viewport
    const toolbar = root?.querySelector('[data-editor-toolbar]') ?? anchor
    const statusBar = root?.querySelector('[data-document-status-bar]')
    return placeFormattingPanel({
      viewport,
      editor: editorRect,
      visible: root ? visiblePart(root, viewport) : viewport,
      sheetBottom:
        statusBar?.getBoundingClientRect().top ??
        editorRect.top + editorRect.height,
      toolbar: toolbar?.getBoundingClientRect() ?? null,
      panel: { width: node.offsetWidth, height: naturalHeight(node) },
      offset: wanted,
    })
  }

  const update = useLatestCallback(() => {
    const next = measure(offset)
    if (next) setPlacement((last) => (samePlacement(last, next) ? last : next))
  })

  useBrowserLayoutEffect(() => {
    if (open) update()
  }, [open, offset, update])

  useEffect(() => {
    if (!open) return undefined
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    for (const node of [panel.current, editor?.current])
      if (node) observer?.observe(node)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
      observer?.disconnect()
    }
  }, [open, panel, editor, update])

  const moveTo = (left: number, top: number) => {
    const root = editor?.current?.getBoundingClientRect()
    const from = { x: root?.left ?? 0, y: root?.top ?? 0 }
    const kept = measure({ x: left - from.x, y: top - from.y })
    if (kept) setOffset({ x: kept.left - from.x, y: kept.top - from.y })
  }

  return {
    placement,
    moved: offset !== null,
    moveTo,
    reset: () => setOffset(null),
  }
}

function naturalHeight(node: HTMLElement) {
  const body = node.querySelector<HTMLElement>('[data-formatting-panel-body]')
  return body
    ? node.offsetHeight - body.clientHeight + body.scrollHeight
    : node.offsetHeight
}
