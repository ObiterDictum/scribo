import { describe, expect, it } from 'bun:test'

import {
  documentEditOperationsSchema,
  type DocumentEditOperation,
} from '@scribo/contracts'
import {
  applyDocumentEdits,
  compareOoxmlPackages,
  createBlankDocx,
  loadOoxmlZipEntries,
  parseDocx,
  serialiseDocx,
  type ComparableOoxmlPackage,
  type OoxmlDocument,
} from '@scribo/ooxml'

import {
  DocumentPersistenceError,
  createInMemoryDocumentPersistenceAdapter,
} from './persistence'

async function expectPersistenceError(
  promise: Promise<unknown>,
  code: DocumentPersistenceError['code'],
) {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(DocumentPersistenceError)
    expect((error as DocumentPersistenceError).code).toBe(code)
    return
  }
  throw new Error(`Expected DocumentPersistenceError with code ${code}.`)
}

const DOCUMENT_ID = 'doc_roundtrip_1'
const decoder = new TextDecoder()

function documentStory(document: OoxmlDocument) {
  const story = document.model.stories.find((item) => item.kind === 'document')
  if (!story) throw new Error('Expected a document story.')
  return story
}

function paragraphTexts(document: OoxmlDocument): string[] {
  return documentStory(document).paragraphs.map((paragraph) =>
    paragraph.runs.map((run) => run.text).join(''),
  )
}

/**
 * Builds a synthetic legal `.docx` through the public `@scribo/ooxml` API:
 * start from the blank package, then insert contract text through typed
 * `@scribo/contracts` edit operations and serialise it.
 */
async function buildSyntheticLegalFixture(): Promise<Uint8Array> {
  const document = await parseDocx(await createBlankDocx())
  const first = documentStory(document).paragraphs[0]
  const firstRun = first?.runs[0]
  if (!first || !firstRun) {
    throw new Error(
      'Expected a body paragraph with a run in the blank package.',
    )
  }
  const edits: DocumentEditOperation[] = documentEditOperationsSchema.parse([
    {
      type: 'replace_run_text',
      runId: firstRun.id,
      text: 'IN THE MATTER OF a synthetic contract',
    },
    {
      type: 'insert_paragraph_after',
      paragraphId: first.id,
      intentId: 'clause_1',
      text: '1. The parties agree to keep this fixture synthetic.',
    },
  ])
  applyDocumentEdits(document, edits)
  return serialiseDocx(document)
}

/** Applies one typed text edit to the first body run and re-serialises. */
async function applyTypedEdit(
  bytes: Uint8Array,
  text: string,
): Promise<Uint8Array> {
  const document = await parseDocx(bytes)
  const run = documentStory(document).paragraphs[0]?.runs[0]
  if (!run) throw new Error('Expected a body run to edit.')
  const edits: DocumentEditOperation[] = documentEditOperationsSchema.parse([
    { type: 'replace_run_text', runId: run.id, text },
  ])
  applyDocumentEdits(document, edits)
  return serialiseDocx(document)
}

async function comparablePackage(
  bytes: Uint8Array,
): Promise<ComparableOoxmlPackage> {
  const document = await parseDocx(bytes)
  const parts = await loadOoxmlZipEntries(bytes)
  return new Map(
    [...parts].map(([name, partBytes]) => [
      name,
      document.sourceParts.get(name)?.kind === 'xml'
        ? { kind: 'xml' as const, xml: decoder.decode(partBytes) }
        : { kind: 'binary' as const, bytes: partBytes },
    ]),
  )
}

describe('round-trip persistence with a synthetic legal .docx', () => {
  it('saves, edits, rejects stale writers and restores as an append-only version', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()

    // v1 — initial synthetic legal document.
    const v1Bytes = await buildSyntheticLegalFixture()
    const v1 = await adapter.saveVersion({
      documentId: DOCUMENT_ID,
      baseVersionId: null,
      bytes: v1Bytes,
      reason: 'Initial import',
    })
    expect(v1.versionId).toBe('ver_1')
    expect(v1.parentVersionId).toBeNull()

    const v1Loaded = await adapter.loadVersion(DOCUMENT_ID, v1.versionId)
    expect([...v1Loaded.bytes]).toEqual([...v1Bytes])
    const v1Parsed = await parseDocx(v1Loaded.bytes)
    expect(paragraphTexts(v1Parsed)).toEqual([
      'IN THE MATTER OF a synthetic contract',
      '1. The parties agree to keep this fixture synthetic.',
    ])

    // v2 — load v1, apply a typed text edit, save against the v1 head.
    const v2Bytes = await applyTypedEdit(
      v1Loaded.bytes,
      'IN THE MATTER OF a synthetic contract (revised)',
    )
    const v2 = await adapter.saveVersion({
      documentId: DOCUMENT_ID,
      baseVersionId: v1.versionId,
      bytes: v2Bytes,
      reason: 'Amend the intitulement',
    })
    expect(v2.versionId).toBe('ver_2')
    expect(v2.parentVersionId).toBe(v1.versionId)
    expect(v2.contentHash).not.toBe(v1.contentHash)
    expect(paragraphTexts(await parseDocx(v2Bytes))).toEqual([
      'IN THE MATTER OF a synthetic contract (revised)',
      '1. The parties agree to keep this fixture synthetic.',
    ])

    // A stale writer still referencing v1 must be rejected.
    await expectPersistenceError(
      adapter.saveVersion({
        documentId: DOCUMENT_ID,
        baseVersionId: v1.versionId,
        bytes: await applyTypedEdit(
          v1Loaded.bytes,
          'IN THE MATTER OF a stale writer',
        ),
        reason: 'Stale draft',
      }),
      'stale_base_version',
    )
    // The rejected save must not have appended anything.
    expect(
      (await adapter.listVersions(DOCUMENT_ID)).map((meta) => meta.versionId),
    ).toEqual([v1.versionId, v2.versionId])

    // Restore v1 as v3 — append-only, prior versions untouched.
    const v3 = await adapter.restoreVersion({
      documentId: DOCUMENT_ID,
      targetVersionId: v1.versionId,
      reason: 'Revert draft edit',
    })
    expect(v3.versionId).toBe('ver_3')
    expect(v3.parentVersionId).toBe(v2.versionId)
    expect(v3.contentHash).toBe(v1.contentHash)
    expect(v3.reason).toBe('Revert draft edit')

    const v1After = await adapter.loadVersion(DOCUMENT_ID, v1.versionId)
    const v2After = await adapter.loadVersion(DOCUMENT_ID, v2.versionId)
    const v3After = await adapter.loadVersion(DOCUMENT_ID, v3.versionId)
    expect(v1After.meta).toEqual(v1)
    expect(v2After.meta).toEqual(v2)
    expect([...v1After.bytes]).toEqual([...v1Bytes])
    expect([...v2After.bytes]).toEqual([...v2Bytes])
    expect([...v3After.bytes]).toEqual([...v1Bytes])

    // Re-parsing v3 is semantically equivalent to v1.
    const v1Package = await comparablePackage(v1After.bytes)
    const v3Package = await comparablePackage(v3After.bytes)
    expect(compareOoxmlPackages(v1Package, v3Package)).toEqual({
      equivalent: true,
    })
    const v3Parsed = await parseDocx(v3After.bytes)
    expect(paragraphTexts(v3Parsed)).toEqual(paragraphTexts(v1Parsed))

    // History is oldest-first and contains exactly v1, v2, v3.
    const versions = await adapter.listVersions(DOCUMENT_ID)
    expect(versions).toEqual([v1, v2, v3])
    expect(versions.map((meta) => meta.versionId)).toEqual([
      'ver_1',
      'ver_2',
      'ver_3',
    ])
    const head = await adapter.loadVersion(DOCUMENT_ID)
    expect(head.meta).toEqual(v3)
  })
})
