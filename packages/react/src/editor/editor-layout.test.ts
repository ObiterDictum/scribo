import { describe, expect, it } from 'bun:test'
import { RULER_CM_PX } from '@scribo/core'
import { ribbonOverflowCount } from './editor-ribbon'
import { rulerLabelStepCm, rulerMinorTicks } from './document-ruler'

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
