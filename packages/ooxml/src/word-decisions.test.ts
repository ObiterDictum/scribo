import { describe, expect, it } from 'bun:test'
import JSZip from 'jszip'

import { buildOoxmlFixture } from '../fixtures/builder'
import { WORD_CHOICES, WORD_DECISIONS } from '../fixtures/word-decisions'
import { parseDocx } from './parse'
import { serialiseDocx } from './serialise'
import { applyTrackedChangeDecisions } from './tracked-change-decisions'

const PART = 'word/document.xml'

async function open(body: string) {
  const zip = await JSZip.loadAsync(
    await buildOoxmlFixture('full-fidelity-with-w14-ids'),
  )
  zip.file(
    PART,
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  )
  return parseDocx(await zip.generateAsync({ type: 'uint8array' }))
}

async function bodyOf(document: Awaited<ReturnType<typeof open>>) {
  const zip = await JSZip.loadAsync(await serialiseDocx(document))
  const xml = (await zip.file(PART)?.async('string')) ?? ''
  return xml.slice(xml.indexOf('<w:body>') + 8, xml.indexOf('</w:body>'))
}

const sameInWord = (body: string) =>
  body
    .replace(/<w:tblPrEx>.*?<\/w:tblPrEx>/gu, '')
    .replaceAll('<w:rPr></w:rPr>', '')
    .replaceAll('<w:pPr></w:pPr>', '')
    .replaceAll('<w:trPr></w:trPr>', '')
    .replace(/(<w:bookmarkStart [^>]*\/>)<w:p>/gu, '<w:p>$1')
    .replaceAll('<w:p></w:p>', '<w:p/>')

const decisions = WORD_DECISIONS.flatMap(
  ({ name, madeBy, original, accepted, rejected }) => [
    ...(accepted
      ? [['accept', name, madeBy, original, accepted] as const]
      : []),
    ...(rejected
      ? [['reject', name, madeBy, original, rejected] as const]
      : []),
  ],
)

describe('decisions as Word makes them', () => {
  it.each(decisions)(
    '%s: %s (made by %s)',
    async (action, _name, _madeBy, original, expected) => {
      const document = await open(original)
      applyTrackedChangeDecisions(
        document,
        document.model.changes
          .filter(({ storyPartName }) => storyPartName === PART)
          .map(({ id }) => id),
        action,
      )
      expect(sameInWord(await bodyOf(document))).toBe(sameInWord(expected))
    },
  )

  it('refuses the one it can’t make the way Word does, and says so', async () => {
    const original =
      WORD_DECISIONS.find(({ accepted }) => !accepted)?.original ?? ''
    const document = await open(original)
    const [change] = document.model.changes
    expect(document.model.undecidableChanges).toEqual([
      expect.objectContaining({
        changeId: change?.id,
        decision: 'accept',
        reason: 'content-control-boundary',
      }),
    ])
    expect(() =>
      applyTrackedChangeDecisions(document, [change?.id ?? ''], 'accept'),
    ).toThrow('content control')
    expect(await bodyOf(document)).toBe(original)
  })

  it('names the merged cell’s text among what goes', async () => {
    const original =
      WORD_DECISIONS.find(({ madeBy }) => madeBy !== 'Word')?.original ?? ''
    const { model } = await open(original)
    expect(model.changeSubjects?.[0]?.text).toContain('Merge starts here')
    expect(model.undecidableChanges).toBeUndefined()
  })
})

describe('some changes decided on their own, as Word does it', () => {
  it.each(
    WORD_CHOICES.map(
      (choice) => [choice.action, choice.name, choice.madeBy, choice] as const,
    ),
  )('%s: %s (made by %s)', async (action, _name, _madeBy, choice) => {
    const document = await open(choice.original)
    const chosen = document.model.changes.filter(
      ({ storyPartName, inlinePosition, ooxmlId }) =>
        storyPartName === PART &&
        (Array.isArray(choice.decides)
          ? choice.decides.includes(Number(ooxmlId))
          : (inlinePosition === null) === (choice.decides === 'break')),
    )
    expect(chosen).toHaveLength(
      Array.isArray(choice.decides) ? choice.decides.length : 1,
    )
    applyTrackedChangeDecisions(
      document,
      chosen.map(({ id }) => id),
      action,
    )
    expect(sameInWord(await bodyOf(document))).toBe(sameInWord(choice.result))
  })
})

describe('an addition and the break after it, one at a time', () => {
  const [, before] = WORD_CHOICES.filter(({ name }) =>
    name.includes('inside the addition'),
  )

  it.each([
    [1, 2],
    [2, 1],
  ])('comes to what Word has with %d before %d', async (...order) => {
    let document = await open(before?.original ?? '')
    for (const id of order) {
      const chosen = document.model.changes.find(
        ({ ooxmlId }) => ooxmlId === String(id),
      )
      applyTrackedChangeDecisions(document, [chosen?.id ?? ''], 'accept')
      document = await parseDocx(await serialiseDocx(document))
    }
    expect(sameInWord(await bodyOf(document))).toBe(
      sameInWord(before?.result ?? ''),
    )
  })
})
