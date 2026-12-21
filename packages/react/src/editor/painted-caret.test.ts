import { describe, expect, test } from 'bun:test'
import type { DocumentParagraphWire } from '@scribo/contracts'
import { paragraphFace } from '@scribo/core'
import { needsPaintedCaret, wordRangeAt } from './painted-caret'

function paragraph(
  ...runs: Array<[text: string, rPr?: string]>
): DocumentParagraphWire {
  return {
    id: 'p',
    preservedXmlFragments: [],
    runs: runs.map(([text, rPr], index) => ({
      id: `r${index}`,
      text,
      preservedXmlFragments: rPr ? [`<w:rPr>${rPr}</w:rPr>`] : [],
    })),
  }
}

const needed = (value: DocumentParagraphWire) =>
  needsPaintedCaret(value, paragraphFace(value, []), [])

describe('needsPaintedCaret', () => {
  test('leaves plain text to the browser', () => {
    expect(needed(paragraph(['Dear Ms Harcourt'], [' and others']))).toBe(false)
  })

  test('is needed when the painted text has other widths', () => {
    expect(needed(paragraph(['We charge '], ['£1,850', '<w:b/>']))).toBe(true)
    expect(needed(paragraph(['Large', '<w:sz w:val="40"/>']))).toBe(true)
    expect(needed(paragraph(['1.\tFees']))).toBe(true)
  })

  test('ignores formatting that does not change widths', () => {
    expect(needed(paragraph(['Fees', '<w:u w:val="single"/>']))).toBe(false)
    expect(needed(paragraph(['Fees'], ['', '<w:b/>']))).toBe(false)
  })
})

describe('wordRangeAt', () => {
  test('picks the word, space or punctuation at a position', () => {
    const text = "The client's fee."
    expect(wordRangeAt(text, 5)).toEqual({ from: 4, to: 12 })
    expect(wordRangeAt(text, 3)).toEqual({ from: 3, to: 4 })
    expect(wordRangeAt(text, 16)).toEqual({ from: 16, to: 17 })
    expect(wordRangeAt(text, 17)).toEqual({ from: 17, to: 17 })
    expect(wordRangeAt('of £1,850.', 6)).toEqual({ from: 4, to: 9 })
  })
})
