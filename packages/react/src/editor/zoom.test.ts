import { describe, expect, it } from 'bun:test'
import { clampZoom, computeFitLayout, computeFitZoom, formatZoom } from './zoom'

describe('computeFitZoom', () => {
  it('computes the zoom that exactly fits the page and chrome', () => {
    expect(
      computeFitZoom({
        availableWidth: 900,
        pageWidth: 800,
        chromeWidth: 100,
        minZoom: 50,
        maxZoom: 200,
      }),
    ).toBe(100)
  })

  it('accounts for the page chrome when fitting', () => {
    expect(
      computeFitZoom({
        availableWidth: 701,
        pageWidth: 794,
        chromeWidth: 52,
        minZoom: 50,
        maxZoom: 200,
      }),
    ).toBe(81.74)
  })

  it('clamps to the minimum and maximum zoom', () => {
    expect(
      computeFitZoom({
        availableWidth: 300,
        pageWidth: 800,
        chromeWidth: 100,
        minZoom: 50,
        maxZoom: 200,
      }),
    ).toBe(50)
    expect(
      computeFitZoom({
        availableWidth: 2000,
        pageWidth: 800,
        chromeWidth: 100,
        minZoom: 50,
        maxZoom: 200,
      }),
    ).toBe(200)
  })

  it('rounds to 0.01 percent', () => {
    expect(
      computeFitZoom({
        availableWidth: 645,
        pageWidth: 794,
        chromeWidth: 0,
        minZoom: 50,
        maxZoom: 200,
      }),
    ).toBe(81.23)
  })

  it('returns the maximum zoom for an unusable page width', () => {
    expect(
      computeFitZoom({
        availableWidth: 800,
        pageWidth: 0,
        chromeWidth: 0,
        minZoom: 50,
        maxZoom: 200,
      }),
    ).toBe(200)
  })
})

describe('formatZoom', () => {
  it('shows the zoom as a whole percentage', () => {
    expect(formatZoom(77.58)).toBe('78')
    expect(formatZoom(100)).toBe('100')
  })
})

describe('clampZoom', () => {
  it('rounds and clamps to the supported range', () => {
    expect(clampZoom(50)).toBe(50)
    expect(clampZoom(100.6)).toBe(101)
    expect(clampZoom(10)).toBe(50)
    expect(clampZoom(500)).toBe(200)
    expect(clampZoom(Number.NaN)).toBe(100)
  })
})

describe('computeFitLayout', () => {
  const base = {
    pageWidth: 816,
    requestedZoom: 100,
    fixedChromeWidth: 28,
    paddingX: 12,
    minPaddingX: 4,
  }

  it('keeps full padding and the requested zoom when there is room', () => {
    expect(computeFitLayout({ ...base, availableWidth: 1000 })).toEqual({
      zoom: 100,
      paddingX: 12,
    })
  })

  it('shrinks padding before zoom when the page is only slightly too wide', () => {
    expect(computeFitLayout({ ...base, availableWidth: 857 })).toEqual({
      zoom: 100,
      paddingX: 6,
    })
  })

  it('zooms out at minimum padding once padding is used up', () => {
    const layout = computeFitLayout({ ...base, availableWidth: 700 })
    expect(layout.paddingX).toBe(4)
    expect(layout.zoom).toBe(81.37)
    expect(28 + 8 + (816 * layout.zoom) / 100).toBeLessThanOrEqual(700)
  })

  it('never enlarges past the requested zoom', () => {
    expect(
      computeFitLayout({ ...base, requestedZoom: 75, availableWidth: 2000 }),
    ).toEqual({ zoom: 75, paddingX: 12 })
  })

  it('keeps the requested zoom and padding while widths are unmeasured', () => {
    expect(computeFitLayout({ ...base, availableWidth: 0 })).toEqual({
      zoom: 100,
      paddingX: 12,
    })
    expect(computeFitLayout({ ...base, availableWidth: Number.NaN })).toEqual({
      zoom: 100,
      paddingX: 12,
    })
    expect(
      computeFitLayout({
        ...base,
        availableWidth: undefined as unknown as number,
      }),
    ).toEqual({ zoom: 100, paddingX: 12 })
    expect(
      computeFitLayout({ ...base, availableWidth: 1000, pageWidth: 0 }),
    ).toEqual({ zoom: 100, paddingX: 12 })
    expect(
      computeFitLayout({
        ...base,
        availableWidth: 1000,
        pageWidth: Number.NaN,
      }),
    ).toEqual({ zoom: 100, paddingX: 12 })
    expect(
      computeFitLayout({
        ...base,
        requestedZoom: 80,
        availableWidth: 0,
      }),
    ).toEqual({ zoom: 80, paddingX: 12 })
  })
})
