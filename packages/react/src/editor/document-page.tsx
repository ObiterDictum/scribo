import { useRef, type ReactNode, type RefObject } from 'react'
import { documentPrintPageRule } from '@scribo/core'
import { A4_HEIGHT_PX, A4_WIDTH_PX } from '@scribo/core'

export function DocumentDesk({
  children,
  overlay,
  deskRef,
  horizontalScroll = true,
  paddingX = 12,
  scrollbarWidth = 0,
}: {
  children: ReactNode
  overlay?: ReactNode
  deskRef?: RefObject<HTMLDivElement | null>
  paperWidth?: number | null
  horizontalScroll?: boolean
  paddingX?: number
  scrollbarWidth?: number
}) {
  const ownRef = useRef<HTMLDivElement>(null)
  return (
    <div
      ref={deskRef ?? ownRef}
      data-document-desk
      className="relative min-h-0 min-w-0 flex-1 overflow-auto"
      style={horizontalScroll ? undefined : { overflowX: 'hidden' }}
    >
      <div
        className="mx-auto flex w-max min-w-full flex-col items-center"
        style={{
          paddingTop: 'var(--scribo-desk-padding-top, 24px)',
          paddingBottom: 'var(--scribo-desk-padding-bottom, 24px)',
          paddingLeft: paddingX,
          paddingRight: Math.max(0, paddingX - scrollbarWidth),
        }}
      >
        {children}
      </div>
      {overlay}
    </div>
  )
}

export function DocumentPage({
  zoom = 100,
  width = A4_WIDTH_PX,
  height = A4_HEIGHT_PX,
  fontFamily,
  chromeless = false,
  frameRef,
  pageIndex,
  children,
}: {
  zoom?: number
  width?: number
  height?: number
  fontFamily?: string
  chromeless?: boolean
  frameRef?: (node: HTMLDivElement | null) => void
  pageIndex?: number
  children: ReactNode
}) {
  const scale = zoom / 100
  return (
    <div
      ref={frameRef}
      data-document-sheet-frame
      data-page-index={pageIndex}
      data-page-zoom={zoom}
      className="relative"
      style={{
        width: width * scale,
        minHeight: height * scale,
      }}
    >
      <article
        data-document-sheet
        aria-label="Document page"
        className={
          chromeless
            ? 'absolute top-0 left-0 flex flex-col overflow-clip bg-transparent text-ink'
            : 'absolute top-0 left-0 flex flex-col overflow-clip bg-paper text-paper-ink'
        }
        style={{
          width,
          height,
          minHeight: height,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          fontFamily:
            fontFamily ??
            'Calibri, "Segoe UI", "Liberation Sans", Candara, sans-serif',
        }}
      >
        {children}
      </article>
    </div>
  )
}

export function DocumentPrintStyle({
  box,
}: {
  box?: { widthPx: number; heightPx: number }
}) {
  if (!box) return null
  return (
    <style data-document-print media="print">
      {documentPrintPageRule(box)}
    </style>
  )
}
