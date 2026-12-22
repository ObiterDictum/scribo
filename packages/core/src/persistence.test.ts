import { describe, expect, it } from 'bun:test'

import type { DocumentVersionLineage } from '@scribo/contracts'

import {
  DocumentPersistenceError,
  createInMemoryDocumentPersistenceAdapter,
  type DocumentVersionSnapshot,
  type DocumentPersistenceErrorCode,
} from './persistence'

const encoder = new TextEncoder()

function bytesOf(text: string): Uint8Array {
  return encoder.encode(text)
}

async function expectPersistenceError(
  promise: Promise<unknown>,
  code: DocumentPersistenceErrorCode,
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

describe('in-memory document persistence adapter', () => {
  it('saves an initial version with a SHA-256 content hash and null parent', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter({
      now: () => '2026-01-01T12:00:00.000Z',
    })

    const meta = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: bytesOf('hello'),
      reason: 'Initial import',
    })

    expect(meta).toEqual({
      versionId: 'ver_1',
      parentVersionId: null,
      contentHash:
        '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
      authorId: 'local-user',
      authorName: 'Local user',
      createdAt: '2026-01-01T12:00:00.000Z',
      reason: 'Initial import',
    })
    expect(await adapter.listVersions('doc_1')).toEqual([meta])

    const snapshot = await adapter.loadVersion('doc_1')
    expect(snapshot.meta).toEqual(meta)
    expect([...snapshot.bytes]).toEqual([...bytesOf('hello')])
  })

  it('appends sequential versions against the current head', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const first = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: 'First',
    })
    const second = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: first.versionId,
      bytes: bytesOf('two'),
      reason: 'Second',
    })

    expect(second.versionId).toBe('ver_2')
    expect(second.parentVersionId).toBe('ver_1')
    expect(second.contentHash).not.toBe(first.contentHash)

    const versions = await adapter.listVersions('doc_1')
    expect(versions.map((version) => version.versionId)).toEqual([
      'ver_1',
      'ver_2',
    ])

    expect([...(await adapter.loadVersion('doc_1')).bytes]).toEqual([
      ...bytesOf('two'),
    ])
    expect([...(await adapter.loadVersion('doc_1', 'ver_1')).bytes]).toEqual([
      ...bytesOf('one'),
    ])
  })

  it('rejects a stale base version instead of overwriting history', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const first = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: null,
    })
    const second = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: first.versionId,
      bytes: bytesOf('two'),
      reason: null,
    })

    await expectPersistenceError(
      adapter.saveVersion({
        documentId: 'doc_1',
        baseVersionId: first.versionId,
        bytes: bytesOf('stale writer'),
        reason: null,
      }),
      'stale_base_version',
    )
    await expectPersistenceError(
      adapter.saveVersion({
        documentId: 'doc_1',
        baseVersionId: null,
        bytes: bytesOf('second initial save'),
        reason: null,
      }),
      'stale_base_version',
    )

    const versions = await adapter.listVersions('doc_1')
    expect(versions.map((version) => version.versionId)).toEqual([
      first.versionId,
      second.versionId,
    ])
    expect([...(await adapter.loadVersion('doc_1')).bytes]).toEqual([
      ...bytesOf('two'),
    ])
  })

  it('allows only one concurrent save from the same base version', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const first = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: null,
    })

    const results = await Promise.allSettled([
      adapter.saveVersion({
        documentId: 'doc_1',
        baseVersionId: first.versionId,
        bytes: bytesOf('writer a'),
        reason: 'a',
      }),
      adapter.saveVersion({
        documentId: 'doc_1',
        baseVersionId: first.versionId,
        bytes: bytesOf('writer b'),
        reason: 'b',
      }),
    ])

    const fulfilled = results.filter((result) => result.status === 'fulfilled')
    const rejected = results.filter((result) => result.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    const reason = (rejected[0] as PromiseRejectedResult).reason
    expect(reason).toBeInstanceOf(DocumentPersistenceError)
    expect((reason as DocumentPersistenceError).code).toBe('stale_base_version')
    expect(await adapter.listVersions('doc_1')).toHaveLength(2)
  })

  it('isolates stored snapshots from caller mutations', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const original = new Uint8Array([1, 2, 3, 4])
    const lineage: DocumentVersionLineage = {
      version: 1,
      baseVersionId: 'ver_0',
      versionId: 'ver_1',
      acceptedOperations: [0],
      paragraphs: [],
    }

    const pending = adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: original,
      reason: 'Original',
      lineage,
    })
    original[0] = 99
    lineage.acceptedOperations.push(7)
    const saved = await pending

    original[3] = 88
    const loaded = await adapter.loadVersion('doc_1')
    expect([...loaded.bytes]).toEqual([1, 2, 3, 4])
    expect(loaded.meta.lineage?.acceptedOperations).toEqual([0])
    expect(saved.lineage?.acceptedOperations).toEqual([0])

    loaded.bytes[1] = 77
    loaded.meta.lineage?.acceptedOperations.push(42)
    Object.assign(loaded.meta, { reason: 'tampered' })
    const listed = await adapter.listVersions('doc_1')
    Object.assign(listed[0]!, { reason: 'also tampered' })

    const reloaded = await adapter.loadVersion('doc_1')
    expect([...reloaded.bytes]).toEqual([1, 2, 3, 4])
    expect(reloaded.meta.reason).toBe('Original')
    expect(reloaded.meta.lineage?.acceptedOperations).toEqual([0])
    expect((await adapter.listVersions('doc_1'))[0]?.reason).toBe('Original')
  })

  it('restores a target as a new head version without mutating prior history', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const first = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: 'Initial',
    })
    const second = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: first.versionId,
      bytes: bytesOf('two'),
      reason: 'Edit',
    })
    const beforeRestore = await adapter.listVersions('doc_1')

    const restored = await adapter.restoreVersion({
      documentId: 'doc_1',
      targetVersionId: first.versionId,
      reason: 'Undo edit',
    })

    expect(restored.versionId).toBe('ver_3')
    expect(restored.parentVersionId).toBe(second.versionId)
    expect(restored.contentHash).toBe(first.contentHash)
    expect(restored.reason).toBe('Undo edit')
    expect(restored.restoredFromVersionId).toBe(first.versionId)

    const versions = await adapter.listVersions('doc_1')
    expect(versions.map((version) => version.versionId)).toEqual([
      'ver_1',
      'ver_2',
      'ver_3',
    ])
    expect(versions.slice(0, 2)).toEqual([...beforeRestore])
    expect([...(await adapter.loadVersion('doc_1')).bytes]).toEqual([
      ...bytesOf('one'),
    ])
    expect([...(await adapter.loadVersion('doc_1', 'ver_1')).bytes]).toEqual([
      ...bytesOf('one'),
    ])
    expect([...(await adapter.loadVersion('doc_1', 'ver_2')).bytes]).toEqual([
      ...bytesOf('two'),
    ])

    const chained = await adapter.restoreVersion({
      documentId: 'doc_1',
      targetVersionId: 'ver_2',
      reason: 'Redo edit',
    })
    expect(chained.versionId).toBe('ver_4')
    expect(chained.parentVersionId).toBe('ver_3')
    expect(chained.restoredFromVersionId).toBe('ver_2')
    expect([...(await adapter.loadVersion('doc_1')).bytes]).toEqual([
      ...bytesOf('two'),
    ])
    expect(await adapter.listVersions('doc_1')).toHaveLength(4)
  })

  it('restores against a matching expected base version', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const first = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: 'Initial',
    })
    const second = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: first.versionId,
      bytes: bytesOf('two'),
      reason: 'Edit',
    })

    const restored = await adapter.restoreVersion({
      documentId: 'doc_1',
      targetVersionId: first.versionId,
      reason: 'Undo edit',
      expectedBaseVersionId: second.versionId,
    })

    expect(restored.versionId).toBe('ver_3')
    expect(restored.parentVersionId).toBe(second.versionId)
    expect([...(await adapter.loadVersion('doc_1')).bytes]).toEqual([
      ...bytesOf('one'),
    ])
    expect(await adapter.listVersions('doc_1')).toHaveLength(3)
  })

  it('rejects a restore with a stale expected base version without changing history', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const first = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: 'Initial',
    })
    const second = await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: first.versionId,
      bytes: bytesOf('two'),
      reason: 'Edit',
    })
    const beforeRestore = await adapter.listVersions('doc_1')

    await expectPersistenceError(
      adapter.restoreVersion({
        documentId: 'doc_1',
        targetVersionId: first.versionId,
        reason: 'Stale restore',
        expectedBaseVersionId: first.versionId,
      }),
      'stale_base_version',
    )

    expect(await adapter.listVersions('doc_1')).toEqual(beforeRestore)
    expect(await adapter.listVersions('doc_1')).toHaveLength(2)
    const snapshot = await adapter.loadVersion('doc_1')
    expect(snapshot.meta.versionId).toBe(second.versionId)
    expect([...snapshot.bytes]).toEqual([...bytesOf('two')])
  })

  it('reports missing documents and versions explicitly', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    await adapter.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: null,
    })

    await expectPersistenceError(
      adapter.loadVersion('missing_doc'),
      'document_not_found',
    )
    await expectPersistenceError(
      adapter.listVersions('missing_doc'),
      'document_not_found',
    )
    await expectPersistenceError(
      adapter.restoreVersion({
        documentId: 'missing_doc',
        targetVersionId: 'ver_1',
        reason: null,
      }),
      'document_not_found',
    )
    await expectPersistenceError(
      adapter.saveVersion({
        documentId: 'missing_doc',
        baseVersionId: 'ver_1',
        bytes: bytesOf('one'),
        reason: null,
      }),
      'document_not_found',
    )
    await expectPersistenceError(
      adapter.loadVersion('doc_1', 'ver_missing'),
      'version_not_found',
    )
    await expectPersistenceError(
      adapter.restoreVersion({
        documentId: 'doc_1',
        targetVersionId: 'ver_missing',
        reason: null,
      }),
      'version_not_found',
    )
  })

  it('accepts custom author, clock, hash and version-id options', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter({
      authorId: 'usr_default',
      authorName: 'Default Author',
      now: () => '2026-02-03T04:05:06.000Z',
      hashBytes: async (bytes) => `custom-${String(bytes.length)}`,
      nextVersionId: (documentId, versionNumber) =>
        `${documentId}-v${String(versionNumber)}`,
    })

    const first = await adapter.saveVersion({
      documentId: 'doc_2',
      baseVersionId: null,
      bytes: new Uint8Array([1, 2, 3]),
      reason: null,
    })
    expect(first).toEqual({
      versionId: 'doc_2-v1',
      parentVersionId: null,
      contentHash: 'custom-3',
      authorId: 'usr_default',
      authorName: 'Default Author',
      createdAt: '2026-02-03T04:05:06.000Z',
      reason: null,
    })

    const second = await adapter.saveVersion({
      documentId: 'doc_2',
      baseVersionId: first.versionId,
      bytes: new Uint8Array([1, 2]),
      reason: 'Override author',
      authorId: 'usr_override',
      authorName: 'Override Author',
    })
    expect(second.versionId).toBe('doc_2-v2')
    expect(second.contentHash).toBe('custom-2')
    expect(second.authorId).toBe('usr_override')
    expect(second.authorName).toBe('Override Author')
  })
})

describe('keeping an in-memory history somewhere lasting', () => {
  it('carries on from versions saved earlier', async () => {
    const kept: DocumentVersionSnapshot[] = []
    const first = createInMemoryDocumentPersistenceAdapter({
      onVersion: (_documentId, version) => kept.push(version),
    })
    const saved = await first.saveVersion({
      documentId: 'doc',
      baseVersionId: null,
      bytes: new Uint8Array([1]),
      reason: null,
    })
    const second = createInMemoryDocumentPersistenceAdapter({
      history: [{ documentId: 'doc', versions: kept }],
    })
    const next = await second.saveVersion({
      documentId: 'doc',
      baseVersionId: saved.versionId,
      bytes: new Uint8Array([2]),
      reason: null,
    })
    expect(next.versionId).toBe('ver_2')
    expect(await second.listVersions('doc')).toEqual([saved, next])
  })

  it('does not save a version that could not be kept', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter({
      onVersion: () => {
        throw new Error('The disk is full.')
      },
    })
    await expect(
      adapter.saveVersion({
        documentId: 'doc',
        baseVersionId: null,
        bytes: new Uint8Array([1]),
        reason: null,
      }),
    ).rejects.toThrow('The disk is full.')
    await expect(adapter.listVersions('doc')).rejects.toThrow()
  })
})
