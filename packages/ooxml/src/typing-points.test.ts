import { describe, expect, it } from 'bun:test'

import { typingPointId, type DocumentEditOperation } from '@scribo/contracts'
import {
  applyDocumentEdits,
  applyTrackedChangeDecisions,
  buildVersionLineage,
  canonicaliseParagraphIdentities,
  createLineageRecorder,
  reconcileDocumentEdits,
  type OoxmlDocument,
} from './index'
import {
  documentXml,
  load,
  paragraphs,
  save,
} from './model-run-emphasis.test-support'

const BEN = { author: 'Ben', date: '2026-01-02T00:00:00.000Z' }
const run = (text: string, properties = '') =>
  `<w:r>${properties}<w:t xml:space="preserve">${text}</w:t></w:r>`
const inserted = (content: string, id = 5) =>
  `<w:ins w:id="${String(id)}" w:author="Ada" w:date="2026-01-01T00:00:00.000Z">${content}</w:ins>`

const typedAt = (
  document: OoxmlDocument,
  offset: number,
  text: string,
  change = 0,
): DocumentEditOperation => ({
  type: 'replace_run_text',
  runId: typingPointId({
    changeId: document.model.changes[change]?.id ?? '',
    offset,
  }),
  text,
})

async function decided(
  document: OoxmlDocument,
  decision: 'accept' | 'reject',
  author?: string,
) {
  const copy = await save(document)
  applyTrackedChangeDecisions(
    copy,
    copy.model.changes
      .filter((change) => !author || change.author === author)
      .map((change) => change.id),
    decision,
  )
  return paragraphs(await save(copy)).map((paragraph) =>
    paragraph.runs.map((item) => item.text).join(''),
  )
}

describe('typing beside and inside a tracked insertion', () => {
  it.each([
    [
      'after it',
      run('Hello') + inserted(run(' abc')),
      4,
      'Hello abcone',
      'Helloone',
    ],
    [
      'after it, with words following',
      run('Hello') + inserted(run(' abc')) + run(' there'),
      4,
      'Hello abcone there',
      'Helloone there',
    ],
    ['before it', inserted(run('abc')), 0, 'oneabc', 'one'],
    ['inside it', inserted(run('abc')), 1, 'aonebc', 'one'],
    ['past a reference', inserted(run('a &amp; b')), 3, 'a &one b', 'one'],
    [
      'between two of its runs',
      inserted(run('ab') + run('cd', '<w:rPr><w:b/></w:rPr>')),
      2,
      'abonecd',
      'one',
    ],
    [
      'beside a tab',
      inserted('<w:r><w:t>a</w:t><w:tab/><w:t>b</w:t></w:r>'),
      2,
      'a\toneb',
      'one',
    ],
  ])(
    'keeps words typed %s in their place',
    async (_, content, offset, accepted, withoutAda) => {
      const document = await load(
        `<w:p>${content}</w:p><w:p>${run('Next')}</w:p>`,
      )
      const next = paragraphs(document)[1]?.runs[0]?.id ?? ''
      applyDocumentEdits(
        document,
        [
          typedAt(document, offset, 'one'),
          { type: 'replace_run_text', runId: next, text: 'Next too' },
        ],
        BEN,
      )
      const original = content.includes('Hello')
        ? content.includes('there')
          ? 'Hello there'
          : 'Hello'
        : ''
      expect(await decided(document, 'accept')).toEqual([accepted, 'Next too'])
      expect(await decided(document, 'reject')).toEqual([original, 'Next'])
      expect((await decided(await save(document), 'reject', 'Ada'))[0]).toBe(
        original,
      )
      const kept = await save(document)
      applyTrackedChangeDecisions(
        kept,
        kept.model.changes
          .filter(({ author }) => author === 'Ada')
          .map(({ id }) => id),
        'reject',
      )
      expect((await decided(kept, 'accept'))[0]).toBe(withoutAda)
    },
  )

  it('writes the new words as their own change, in the look around them', async () => {
    const document = await load(
      `<w:p>${inserted(run('one two', '<w:rPr><w:b/></w:rPr>'))}</w:p>`,
    )
    applyDocumentEdits(document, [typedAt(document, 4, 'more ')], BEN)
    const xml = await documentXml(document)
    expect(xml.slice(xml.indexOf('<w:p>'), xml.indexOf('</w:body>'))).toBe(
      `<w:p>${inserted(run('one ', '<w:rPr><w:b/></w:rPr>'))}` +
        `<w:ins w:id="6" w:author="Ben" w:date="${BEN.date}">${run('more ', '<w:rPr><w:b/></w:rPr>')}</w:ins>` +
        `${inserted(run('two', '<w:rPr><w:b/></w:rPr>'))}</w:p>`,
    )
  })

  it('keeps words typed at several places in one insertion apart', async () => {
    const document = await load(
      `<w:p>${inserted(run('abc'))}${run('x')}${inserted(run('de'), 6)}</w:p>`,
    )
    applyDocumentEdits(
      document,
      [
        typedAt(document, 2, '2', 1),
        typedAt(document, 3, '3'),
        typedAt(document, 1, '1'),
        typedAt(document, 2, '2'),
      ],
      BEN,
    )
    expect(await decided(document, 'accept')).toEqual(['a1b2c3xde2'])
  })

  it('writes plain words when changes are not tracked', async () => {
    const document = await load(`<w:p>${inserted(run('abc'))}</w:p>`)
    applyDocumentEdits(document, [typedAt(document, 1, 'one')])
    expect(await decided(document, 'accept')).toEqual(['aonebc'])
    expect(await decided(document, 'reject')).toEqual(['one'])
  })

  it('keeps words whole when an insertion cannot be divided', async () => {
    const document = await load(
      `<w:p>${inserted(`<w:smartTag w:element="x">${run('abc')}</w:smartTag>`)}</w:p>`,
    )
    applyDocumentEdits(document, [typedAt(document, 1, 'one')], BEN)
    expect(await decided(document, 'accept')).toEqual(['abcone'])
  })

  it('names the typing point in the lineage of the save', async () => {
    const document = await load(
      `<w:p>${run('Hello')}${inserted(run(' abc'))}</w:p>`,
    )
    const operation = typedAt(document, 4, 'one')
    const recorder = createLineageRecorder(document.model)
    applyDocumentEdits(document, [operation], BEN, recorder)
    const lineage = buildVersionLineage({
      recorder,
      model: document.model,
      canonicalParagraphIds: canonicaliseParagraphIdentities(document),
      baseVersionId: 'ver_1',
      versionId: 'ver_2',
      runAddressesReliable: false,
    })
    expect(lineage.reversals).toEqual([
      expect.objectContaining({
        operation: 0,
        fromRunId: 'runId' in operation ? operation.runId : '',
        rejectOoxmlIds: ['6'],
      }),
    ])
  })

  it('adds words to a paragraph whose own were all deleted', async () => {
    const document = await load(
      `<w:p><w:del w:id="5" w:author="Ada"><w:r><w:rPr><w:b/></w:rPr><w:delText>abc</w:delText></w:r></w:del></w:p>`,
    )
    applyDocumentEdits(document, [typedAt(document, 3, 'one')], BEN)
    expect(await documentXml(document)).toContain(
      `</w:del><w:ins w:id="6" w:author="Ben" w:date="${BEN.date}"><w:r><w:rPr><w:b/></w:rPr><w:t>one</w:t></w:r></w:ins></w:p>`,
    )
    expect(await decided(document, 'accept')).toEqual(['one'])
    expect(await decided(document, 'reject')).toEqual(['abc'])
  })

  it.each([
    [
      'place inside a deletion',
      `<w:del w:id="5" w:author="Ada"><w:r><w:delText>abc</w:delText></w:r></w:del>`,
      2,
    ],
    ['place past the end of an insertion', inserted(run('abc')), 4],
  ])('refuses to type at a %s', async (_, content, offset) => {
    const document = await load(`<w:p>${run('Hello')}${content}</w:p>`)
    expect(() =>
      applyDocumentEdits(document, [typedAt(document, offset, 'one')], BEN),
    ).toThrow('cannot be edited')
  })

  it('refuses to merge typing in an insertion of an older version', async () => {
    const base = await load(`<w:p>${run('Hello')}${inserted(run('abc'))}</w:p>`)
    const current = await load(
      `<w:p>${run('Hello')}${inserted(run('abd'))}</w:p>`,
    )
    expect(
      reconcileDocumentEdits(base, current, [typedAt(base, 3, 'one')], false),
    ).toEqual({ mergeable: false, operationIndexes: [0] })
  })
})
