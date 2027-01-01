import { describe, expect, it } from 'bun:test'
import { clampSidePanelWidth, sidePanelWidthForKey } from './side-panel-width'

describe('clampSidePanelWidth', () => {
  it('falls back to 320px for non-finite widths and clamps to 260-480px', () => {
    expect(clampSidePanelWidth(200)).toBe(260)
    expect(clampSidePanelWidth(600)).toBe(480)
    expect(clampSidePanelWidth(320.4)).toBe(320)
    expect(clampSidePanelWidth(320.6)).toBe(321)
    expect(clampSidePanelWidth(Number.POSITIVE_INFINITY)).toBe(320)
  })
})

describe('sidePanelWidthForKey', () => {
  it('steps the width by 16px and clamps at both ends', () => {
    expect(sidePanelWidthForKey(320, 'ArrowLeft')).toBe(336)
    expect(sidePanelWidthForKey(320, 'ArrowRight')).toBe(304)
    expect(sidePanelWidthForKey(480, 'ArrowLeft')).toBe(480)
    expect(sidePanelWidthForKey(260, 'ArrowRight')).toBe(260)
    expect(sidePanelWidthForKey(320, 'Home')).toBe(260)
    expect(sidePanelWidthForKey(320, 'End')).toBe(480)
  })

  it('ignores unrelated keys', () => {
    expect(sidePanelWidthForKey(320, 'Enter')).toBeNull()
    expect(sidePanelWidthForKey(320, 'Tab')).toBeNull()
  })
})
