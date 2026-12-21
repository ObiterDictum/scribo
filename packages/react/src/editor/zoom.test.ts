import { describe, expect, it } from 'bun:test'
import { clampZoom, computeFitZoom } from './zoom'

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

describe('clampZoom', () => {
  it('rounds and clamps to the supported range', () => {
    expect(clampZoom(50)).toBe(50)
    expect(clampZoom(100.6)).toBe(101)
    expect(clampZoom(10)).toBe(50)
    expect(clampZoom(500)).toBe(200)
    expect(clampZoom(Number.NaN)).toBe(100)
  })
})
