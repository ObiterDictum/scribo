export const MIN_ZOOM = 50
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

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 100
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value)))
}

export function formatZoom(value: number): string {
  return String(Math.round(value * 100) / 100)
}
