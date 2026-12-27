import { describe, expect, it } from 'bun:test'

import type { DocumentEditOperation } from '@scribo/contracts'
import {
  applyDocumentEdits,
  buildVersionLineage,
  canonicaliseParagraphIdentities,
  createLineageRecorder,
  type OoxmlDocument,
} from './index'
import { load, paragraphs, save } from './model-run-emphasis.test-support'

const AUTHOR = { author: 'Ada', date: '2026-01-01T00:00:00.000Z' }
const words = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
const NOTE =
  '<w:r><w:rPr><w:b/></w:rPr><w:t>Clause</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r>'

async function saveWithLineage(
  document: OoxmlDocument,
  operations: DocumentEditOperation[],
  tracking?: typeof AUTHOR,
) {
  const recorder = createLineageRecorder(document.model)
  applyDocumentEdits(document, operations, tracking, recorder)
  const canonicalParagraphIds = canonicaliseParagraphIdentities(document)
  const lineage = buildVersionLineage({
    recorder,
    model: document.model,
    canonicalParagraphIds,
    baseVersionId: 'ver_1',
    versionId: 'ver_2',
  })
  return { lineage, after: await save(document) }
}

const texts = (document: OoxmlDocument) =>
  paragraphs(document).map((paragraph) =>
    paragraph.runs.map((run) => run.text).join(''),
  )

function runIdAt(document: OoxmlDocument, paragraph: number, run: number) {
  const id = paragraphs(document)[paragraph]?.runs[run]?.id
  if (!id) throw new Error('run')
  return id
}

describe('typing where a run holds no text, with lineage recorded', () => {
  it('accepts words typed in a new paragraph that was saved empty', async () => {
    const base = await load(`<w:p>${words('Before')}</w:p>`)
    const paragraphId = paragraphs(base)[0]?.id
    if (!paragraphId) throw new Error('paragraph')
    const { after: saved } = await saveWithLineage(base, [
      { type: 'insert_paragraph_after', paragraphId, text: '' },
    ])
    const { after } = await saveWithLineage(saved, [
      { type: 'replace_run_text', runId: runIdAt(saved, 1, 0), text: 'added' },
    ])
    expect(texts(after)).toEqual(['Before', 'added'])
  })

  it.each([
    ['plain', undefined],
    ['tracked', AUTHOR],
  ] as const)(
    'names the runs of the base document after opening a run: %s',
    async (_, tracking) => {
      const document = await load(
        `<w:p>${NOTE}</w:p><w:p>${words('Next')}</w:p><w:p>${words('Last')}</w:p>`,
      )
      const typedAt = runIdAt(document, 0, 1)
      const next = runIdAt(document, 1, 0)
      const last = runIdAt(document, 2, 0)
      const { lineage, after } = await saveWithLineage(
        document,
        [
          { type: 'replace_run_text', runId: typedAt, text: ' typed' },
          { type: 'replace_run_text', runId: next, text: 'Next too' },
        ],
        tracking,
      )
      const origins = lineage.paragraphs.map((paragraph) =>
        paragraph.runs.map((run) =>
          run.segments.map((segment) => segment.fromRunId),
        ),
      )
      expect(origins[0]?.slice(1)).toEqual([[typedAt], [typedAt]])
      expect(origins.slice(1, 3)).toEqual([[[next]], [[last]]])
      if (tracking) {
        expect(lineage.reversals?.map((item) => item.fromRunId)).toEqual([
          typedAt,
          next,
        ])
      } else {
        expect(texts(after)).toEqual(['Clause typed', 'Next too', 'Last'])
        expect(lineage.paragraphs[0]?.runs[2]?.segments).toEqual([
          { fromRunId: typedAt, fromOffset: 0, toOffset: 6 },
        ])
      }
    },
  )
})
