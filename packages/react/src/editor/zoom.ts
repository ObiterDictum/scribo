export const MIN_ZOOM = 50
/** A viewer may fit a page to a phone, which needs to go below `MIN_ZOOM`. */
export const VIEWER_MIN_ZOOM = 25
export const MAX_ZOOM = 200

export type ZoomMode = 'fixed' | 'fit-width'

export interface FitZoomInput {
  /** Width available to the document desk, excluding its scrollbar. */
  availableWidth: number
  /** Logical (unscaled) width of the widest page. */
  pageWidth: number
  /** Non-scaling width around the page: desk padding and rulers. */
  chromeWidth?: number
  minZoom?: number
  maxZoom?: number
}

/**
 * Largest zoom percentage at which `pageWidth` plus `chromeWidth` fits inside
 * `availableWidth`, clamped to the supported zoom range and rounded to 0.01%.
 */
export function computeFitZoom({
  availableWidth,
  pageWidth,
  chromeWidth = 0,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
}: FitZoomInput): number {
  if (!Number.isFinite(pageWidth) || pageWidth <= 0) return maxZoom
  if (!Number.isFinite(availableWidth)) return maxZoom
  const usableWidth = availableWidth - chromeWidth
  const rawZoom = (usableWidth / pageWidth) * 100
  if (!Number.isFinite(rawZoom)) return minZoom
  const clamped = Math.min(maxZoom, Math.max(minZoom, rawZoom))
  return Math.round(clamped * 100) / 100
}

export function clampZoom(value: number, minZoom = MIN_ZOOM): number {
  if (!Number.isFinite(value)) return 100
  return Math.min(MAX_ZOOM, Math.max(minZoom, Math.round(value)))
}

export function formatZoom(value: number): string {
  return String(Math.round(value))
}

export interface FitLayoutInput {
  /** Width available to the document desk, excluding its scrollbar. */
  availableWidth: number
  /** Logical (unscaled) width of the widest page. */
  pageWidth: number
  /** Zoom the user asked for. Fit never enlarges past it. */
  requestedZoom: number
  /** Non-scaling width that cannot shrink, such as the vertical ruler. */
  fixedChromeWidth?: number
  /** Preferred horizontal desk padding on each side. */
  paddingX: number
  /** Smallest horizontal desk padding on each side before zooming out. */
  minPaddingX: number
  minZoom?: number
  maxZoom?: number
}

export interface FitLayout {
  zoom: number
  paddingX: number
}

/**
 * Fit-to-width layout that gives up desk padding before page size: the
 * padding shrinks towards `minPaddingX` first, and only when the page still
 * does not fit is the zoom reduced below `requestedZoom`.
 */
export function computeFitLayout({
  availableWidth,
  pageWidth,
  requestedZoom,
  fixedChromeWidth = 0,
  paddingX,
  minPaddingX,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
}: FitLayoutInput): FitLayout {
  if (
    !Number.isFinite(availableWidth) ||
    availableWidth <= 0 ||
    !Number.isFinite(pageWidth) ||
    pageWidth <= 0
  ) {
    return { zoom: requestedZoom, paddingX }
  }
  const tightFit = computeFitZoom({
    availableWidth,
    pageWidth,
    chromeWidth: fixedChromeWidth + minPaddingX * 2,
    minZoom,
    maxZoom,
  })
  const zoom = Math.min(requestedZoom, tightFit)
  const spare =
    (availableWidth - fixedChromeWidth - (pageWidth * zoom) / 100) / 2
  const fitted = Math.min(paddingX, Math.max(minPaddingX, Math.floor(spare)))
  return { zoom, paddingX: fitted }
}
