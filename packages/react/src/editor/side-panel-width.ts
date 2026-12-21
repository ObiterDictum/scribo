export const SIDE_PANEL_MIN_WIDTH = 260
export const SIDE_PANEL_MAX_WIDTH = 480
export const SIDE_PANEL_DEFAULT_WIDTH = 320
export const SIDE_PANEL_KEYBOARD_STEP = 16

export function clampSidePanelWidth(value: number): number {
  if (!Number.isFinite(value)) return SIDE_PANEL_DEFAULT_WIDTH
  return Math.min(
    SIDE_PANEL_MAX_WIDTH,
    Math.max(SIDE_PANEL_MIN_WIDTH, Math.round(value)),
  )
}

/**
 * Keyboard step for the right-docked panel's left-edge separator. Moving the
 * separator left (ArrowLeft) widens the panel; ArrowRight narrows it.
 */
export function sidePanelWidthForKey(
  width: number,
  key: string,
  step = SIDE_PANEL_KEYBOARD_STEP,
): number | null {
  const current = clampSidePanelWidth(width)
  if (key === 'ArrowLeft') return clampSidePanelWidth(current + step)
  if (key === 'ArrowRight') return clampSidePanelWidth(current - step)
  if (key === 'Home') return SIDE_PANEL_MIN_WIDTH
  if (key === 'End') return SIDE_PANEL_MAX_WIDTH
  return null
}
