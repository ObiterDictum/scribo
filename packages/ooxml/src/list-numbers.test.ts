import { describe, expect, it } from 'bun:test'

import { createBlankDocx } from './blank'
import { listNumbers } from './list-numbers'
import { parseDocx } from './parse'

describe('listNumbers', () => {
  it('counts on through a list and its sub-clauses, and starts them again', async () => {
    const { model } = await parseDocx(await createBlankDocx())
    const story = model.stories.find(({ kind }) => kind === 'document')!
    const at = (id: string, ilvl: number) => ({
      id,
      runs: [],
      preservedXmlFragments: [
        `<w:pPr><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="9"/></w:numPr></w:pPr>`,
      ],
    })
    const numbers = listNumbers({
      ...model,
      numbering: [
        {
          numberingId: '9',
          sourceFragment: '',
          levels: [
            { ilvl: 0, start: 4, numFmt: 'decimal', lvlText: '%1.' },
            { ilvl: 1, start: 1, numFmt: 'lowerRoman', lvlText: '%1(%2)' },
          ],
        },
      ],
      stories: [
        {
          ...story,
          paragraphs: [
            at('a', 0),
            at('b', 1),
            at('c', 1),
            at('d', 0),
            at('e', 1),
          ],
        },
      ],
    })
    expect([...numbers]).toEqual([
      ['a', '4.'],
      ['b', '4(i)'],
      ['c', '4(ii)'],
      ['d', '5.'],
      ['e', '5(i)'],
    ])
  })
})
