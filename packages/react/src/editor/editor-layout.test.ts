import { describe, expect, it } from 'bun:test'
import { RULER_CM_PX } from '@scribo/core'
import {
  MIN_FIT_ZOOM,
  pageFitZoom,
  splitPageZoom,
  type SplitPaneMetrics,
} from './matter-split-scale'
import { ribbonOverflowCount } from './editor-ribbon'
import { rulerLabelStepCm, rulerMinorTicks } from './document-ruler'

const narrowDesk: SplitPaneMetrics = {
  paneWidth: 590,
  scrollbarWidth: 15,
  paperWidth: 794,
}

describe('page fit zoom', () => {
  it('leaves the user zoom alone when the page fits the desk', () => {
    const wideDesk: SplitPaneMetrics = {
      paneWidth: 1400,
      scrollbarWidth: 15,
      paperWidth: 794,
    }
    expect(pageFitZoom(wideDesk)).toBeGreaterThan(100)
    expect(splitPageZoom([wideDesk], 100)).toBe(100)
    expect(splitPageZoom([wideDesk], 150)).toBe(150)
  })

  it('scales the page down to fit a narrow desk', () => {
    expect(pageFitZoom(narrowDesk)).toBe(64)
    expect(splitPageZoom([narrowDesk], 100)).toBe(64)
  })

  it('keeps user zoom below the fit limit and caps zoom above it', () => {
    expect(splitPageZoom([narrowDesk], 50)).toBe(50)
    expect(splitPageZoom([narrowDesk], 150)).toBe(64)
  })

  it('clamps very narrow desks at the minimum fit zoom', () => {
    const tinyDesk: SplitPaneMetrics = {
      paneWidth: 250,
      scrollbarWidth: 15,
      paperWidth: 794,
    }
    expect(MIN_FIT_ZOOM).toBe(50)
    expect(pageFitZoom(tinyDesk)).toBeLessThan(MIN_FIT_ZOOM)
    expect(splitPageZoom([tinyDesk], 100)).toBe(MIN_FIT_ZOOM)
  })

  it('keeps the user zoom when the desk is not measured yet', () => {
    const unmeasured: SplitPaneMetrics = {
      paneWidth: 0,
      scrollbarWidth: 0,
      paperWidth: 794,
    }
    const wideDesk: SplitPaneMetrics = {
      paneWidth: 1400,
      scrollbarWidth: 15,
      paperWidth: 794,
    }
    expect(pageFitZoom(unmeasured)).toBe(100)
    expect(splitPageZoom([unmeasured], 100)).toBe(100)
    expect(splitPageZoom([unmeasured], 150)).toBe(150)
    expect(splitPageZoom([wideDesk, unmeasured], 130)).toBe(130)
  })
})

describe('ribbon overflow grouping', () => {
  it('keeps every item when they fit', () => {
    expect(ribbonOverflowCount([100, 100, 100], 350, 4, 28)).toBe(3)
  })

  it('collapses trailing items to make room for the more button', () => {
    expect(ribbonOverflowCount([100, 100, 100], 250, 4, 28)).toBe(2)
    expect(ribbonOverflowCount([100, 100, 100], 200, 4, 28)).toBe(1)
    expect(ribbonOverflowCount([100, 100, 100], 50, 4, 28)).toBe(0)
  })

  it('handles an empty ribbon panel', () => {
    expect(ribbonOverflowCount([], 200, 4, 28)).toBe(0)
  })

  it('keeps every item when container or item widths are not measured', () => {
    expect(ribbonOverflowCount([0, 0, 0], 0, 4, 28)).toBe(3)
    expect(ribbonOverflowCount([0, 120, 80], 100, 4, 28)).toBe(3)
    expect(ribbonOverflowCount([100, 100, 100], 0, 4, 28)).toBe(3)
  })
})

describe('ruler label and tick thinning', () => {
  it('keeps centimetre labels and quarter-centimetre ticks at 100%', () => {
    expect(rulerLabelStepCm(RULER_CM_PX)).toBe(1)
    const ticks = rulerMinorTicks(RULER_CM_PX * 3, 1)
    expect(ticks).toHaveLength(9)
    expect(
      ticks
        .filter((tick) => tick.half)
        .map((tick) => Number((tick.positionPx / RULER_CM_PX).toFixed(2))),
    ).toEqual([0.5, 1.5, 2.5])
  })

  it('thins labels and minor ticks at low zoom', () => {
    expect(rulerLabelStepCm(RULER_CM_PX * 0.5)).toBe(1)
    expect(rulerLabelStepCm(RULER_CM_PX * 0.4)).toBe(2)
    expect(rulerLabelStepCm(RULER_CM_PX * 0.25)).toBe(2)
    expect(rulerLabelStepCm(RULER_CM_PX * 0.1)).toBe(5)
    const quarterZoomTicks = rulerMinorTicks(RULER_CM_PX * 3, 0.25)
    expect(quarterZoomTicks).toHaveLength(3)
    expect(quarterZoomTicks.every((tick) => tick.half)).toBe(true)
    expect(rulerMinorTicks(RULER_CM_PX * 3, 0.05)).toHaveLength(0)
  })
})
