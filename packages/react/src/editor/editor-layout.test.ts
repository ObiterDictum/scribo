import { describe, expect, it } from 'bun:test'
import {
  MIN_FIT_ZOOM,
  pageFitZoom,
  splitPageZoom,
  type SplitPaneMetrics,
} from './matter-split-scale'
import { ribbonOverflowCount } from './editor-ribbon'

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
    expect(pageFitZoom(tinyDesk)).toBeLessThan(MIN_FIT_ZOOM)
    expect(splitPageZoom([tinyDesk], 100)).toBe(MIN_FIT_ZOOM)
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
})
