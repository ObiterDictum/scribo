import { describe, expect, it } from 'bun:test'

import { typedCitation } from './citation-placement'

const typed = (
  text: string,
  { inNote = false, finished = false, typedFrom = 0 } = {},
) => {
  const found = typedCitation(text, {
    typedFrom,
    caret: text.length,
    finished,
    inNote,
  })
  return found && text.slice(found.from, found.to)
}

describe('a citation being typed', () => {
  it('is left until it is clear that it has ended', () => {
    for (const text of [
      'In Donoghue v Stevenson',
      'In Donoghue v Stevenson [1932]',
      'In Donoghue v Stevenson [1932] AC 5',
      'In Donoghue v Stevenson [1932] AC 562',
      'In Donoghue v Stevenson [1932] AC 562 ',
      'In Donoghue v Stevenson [1932] AC 562,',
      'In Donoghue v Stevenson [1932] AC 562, 58',
      'In Corr v IBC Vehicles Ltd [2008] UKHL 13 [2',
      'In Corr v IBC Vehicles Ltd [2008] UKHL 13 at',
      'In Corr v IBC Vehicles Ltd [2008] UKHL 13 para 2',
    ]) {
      expect(typed(text)).toBeUndefined()
    }
  })

  it('is found once the sentence goes on or ends', () => {
    const cited = 'Donoghue v Stevenson [1932] AC 562'
    expect(typed(`In ${cited} the`)).toBe(cited)
    expect(typed(`In ${cited}, the`)).toBe(cited)
    expect(typed(`In ${cited}, 580 the`)).toBe(`${cited}, 580`)
    expect(typed(`A duty is owed. ${cited}.`)).toBe(`${cited}.`)
    expect(typed(`A duty is owed (${cited}) an`)).toBe(`(${cited})`)
    expect(typed(`The House of Lords in ${cited} held`)).toBe(cited)
    expect(typed(`In ${cited}`, { finished: true })).toBe(cited)
  })

  it('takes in Acts and books only in a footnote', () => {
    const act = 'Human Rights Act 1998, s 6'
    const book = 'Jonathan Herring, Criminal Law (14th edn, OUP 2024) 45'
    expect(typed(` ${act}`, { inNote: true })).toBeUndefined()
    expect(typed(` ${act}.`, { inNote: true })).toBe(`${act}.`)
    expect(typed(` ${act}; ${book}.`, { inNote: true })).toBe(`${book}.`)
    expect(typed(`Under the ${act} it is`)).toBeUndefined()
  })

  it('leaves what was there before', () => {
    const text = 'In Donoghue v Stevenson [1932] AC 562 the House held'
    expect(typed(text, { typedFrom: 37 })).toBeUndefined()
    expect(typed(text, { typedFrom: 30 })).toBeDefined()
  })

  it('takes little time in a long paragraph', () => {
    const text = `${'The Seller (1999) shall pay the Buyer 2024 Pounds. '.repeat(200)}`
    const started = performance.now()
    expect(typed(text)).toBeUndefined()
    expect(performance.now() - started).toBeLessThan(200)
  })
})
