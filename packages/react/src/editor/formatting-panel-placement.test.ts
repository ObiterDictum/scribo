import { describe, expect, it } from 'bun:test'
import {
  intersectRects,
  placeFormattingPanel,
} from './formatting-panel-placement'

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
})

const desktop: Parameters<typeof placeFormattingPanel>[0] = {
  viewport: rect(0, 0, 1440, 900),
  editor: rect(0, 0, 1440, 900),
  visible: rect(0, 0, 1440, 900),
  sheetBottom: 872,
  toolbar: rect(0, 40, 1440, 44),
  panel: { width: 352, height: 480 },
  offset: null,
}

const phone: typeof desktop = {
  ...desktop,
  viewport: rect(0, 0, 390, 844),
  editor: rect(0, 0, 390, 844),
  visible: rect(0, 0, 390, 844),
  sheetBottom: 816,
  toolbar: rect(0, 40, 390, 44),
}

describe('formatting panel placement', () => {
  it('starts under the right end of the toolbar', () => {
    expect(placeFormattingPanel(desktop)).toMatchObject({
      mode: 'floating',
      left: 1080,
      top: 92,
      reserved: 0,
    })
  })

  it('starts above a toolbar that sits at the bottom', () => {
    const { top } = placeFormattingPanel({
      ...desktop,
      toolbar: rect(400, 840, 640, 44),
    })
    expect(top + desktop.panel.height).toBeLessThanOrEqual(840)
  })

  it('keeps a dragged panel inside the visible part of the editor', () => {
    const embedded = {
      ...desktop,
      editor: rect(200, 100, 900, 1200),
      visible: rect(200, 100, 900, 700),
    }
    const far = placeFormattingPanel({
      ...embedded,
      offset: { x: 5000, y: 5000 },
    })
    expect([far.left, far.top]).toEqual([1100 - 352 - 8, 800 - 480 - 8])
    const near = placeFormattingPanel({
      ...embedded,
      offset: { x: -5000, y: -5000 },
    })
    expect([near.left, near.top]).toEqual([208, 108])
  })

  it('goes back to the chosen place when a small window grows again', () => {
    const offset = { x: 1000, y: 350 }
    const small = placeFormattingPanel({
      ...desktop,
      viewport: rect(0, 0, 900, 600),
      editor: rect(0, 0, 900, 600),
      visible: rect(0, 0, 900, 600),
      offset,
    })
    expect(small.left + 352).toBeLessThanOrEqual(900)
    expect(small.top + 480).toBeLessThanOrEqual(600)
    expect(placeFormattingPanel({ ...desktop, offset })).toMatchObject({
      left: 1000,
      top: 350,
    })
  })

  it('limits its height to a short editor so it can scroll inside', () => {
    const placed = placeFormattingPanel({
      ...desktop,
      editor: rect(0, 0, 1440, 400),
      visible: rect(0, 0, 1440, 400),
    })
    expect(placed).toMatchObject({ top: 8, maxHeight: 384 })
  })

  it('is a sheet above the status bar when there is no room to move it', () => {
    const placed = placeFormattingPanel({ ...phone, offset: { x: 10, y: 10 } })
    expect(placed).toMatchObject({
      mode: 'sheet',
      left: 0,
      size: { width: 390, height: 338 },
      reserved: 338,
    })
    expect(placed.top + 338).toBe(816)
  })

  it('reserves the rest of the editor when its end is scrolled away', () => {
    const placed = placeFormattingPanel({
      ...phone,
      editor: rect(0, 0, 390, 1000),
      sheetBottom: 972,
    })
    expect(placed.reserved).toBe(972 - placed.top)
  })

  it('leaves a clipped host smaller than the panel', () => {
    const placed = placeFormattingPanel({
      ...desktop,
      editor: rect(200, 200, 300, 120),
      visible: rect(200, 200, 300, 120),
      toolbar: rect(200, 240, 300, 44),
    })
    expect(placed).toMatchObject({ mode: 'floating', top: 292 })
    expect(placed.maxHeight).toBeGreaterThan(480)
  })

  it('uses the far edge of a small screen when the editor is tiny', () => {
    const tiny = {
      ...phone,
      editor: rect(0, 700, 300, 120),
      visible: rect(0, 700, 300, 120),
    }
    expect(placeFormattingPanel(tiny)).toMatchObject({
      mode: 'sheet',
      top: 0,
      reserved: 0,
    })
  })

  it('has no size where two areas do not meet', () => {
    expect(
      intersectRects(rect(0, 0, 10, 10), rect(50, 50, 10, 10)),
    ).toMatchObject({ width: 0, height: 0 })
  })
})
