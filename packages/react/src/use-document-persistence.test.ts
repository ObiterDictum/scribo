import { describe, expect, it } from 'bun:test'
import {
  DocumentPersistenceError,
  createInMemoryDocumentPersistenceAdapter,
  type DocumentPersistenceAdapter,
  type DocumentVersionSnapshot,
} from '@scribo/core'
import { createDocumentPersistenceController } from './use-document-persistence'

const encoder = new TextEncoder()

function bytesOf(text: string): Uint8Array {
  return encoder.encode(text)
}

function textOf(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes)
}

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (reason: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('document persistence controller', () => {
  it('starts idle with empty state', () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const controller = createDocumentPersistenceController({
      adapter,
      documentId: 'doc_1',
    })

    expect(controller.getState()).toEqual({
      status: 'idle',
      versions: [],
      current: null,
      error: null,
    })
  })

  it('surfaces a missing document explicitly on reload', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const controller = createDocumentPersistenceController({
      adapter,
      documentId: 'doc_1',
    })

    expect(await controller.reload()).toBeNull()
    const state = controller.getState()
    expect(state.status).toBe('error')
    expect(state.current).toBeNull()
    expect(state.versions).toEqual([])
    expect(state.error?.code).toBe('document_not_found')
    expect(state.error?.cause).toBeInstanceOf(DocumentPersistenceError)
  })

  it('saves an initial version, then reloads the head and version list', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter({
      now: () => '2026-01-01T00:00:00.000Z',
    })
    const controller = createDocumentPersistenceController({
      adapter,
      documentId: 'doc_1',
    })

    const saved = await controller.save({
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: 'Initial',
    })
    if (!saved) throw new Error('initial save failed')
    expect(saved.versionId).toBe('ver_1')
    expect(controller.getState().status).toBe('ready')
    expect(controller.getState().current?.meta).toEqual(saved)
    expect(
      textOf(controller.getState().current?.bytes ?? new Uint8Array()),
    ).toBe('one')
    expect(controller.getState().versions).toEqual([saved])

    const reloaded = await controller.reload()
    expect(reloaded?.meta).toEqual(saved)
    expect(textOf(reloaded?.bytes ?? new Uint8Array())).toBe('one')
    expect(controller.getState().versions).toEqual([saved])
  })

  it('keeps history while a stale save reports stale_base_version', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const controller = createDocumentPersistenceController({
      adapter,
      documentId: 'doc_1',
    })
    const first = await controller.save({
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: null,
    })
    if (!first) throw new Error('initial save failed')
    const second = await controller.save({
      baseVersionId: first.versionId,
      bytes: bytesOf('two'),
      reason: 'Edit',
    })
    if (!second) throw new Error('second save failed')

    const stale = await controller.save({
      baseVersionId: first.versionId,
      bytes: bytesOf('stale writer'),
      reason: 'Stale',
    })
    expect(stale).toBeNull()
    const state = controller.getState()
    expect(state.status).toBe('error')
    expect(state.error?.code).toBe('stale_base_version')
    expect(state.current?.meta.versionId).toBe(second.versionId)
    expect(textOf(state.current?.bytes ?? new Uint8Array())).toBe('two')
    expect(state.versions.map((version) => version.versionId)).toEqual([
      first.versionId,
      second.versionId,
    ])

    const loaded = await controller.load(first.versionId)
    expect(loaded?.meta.versionId).toBe(first.versionId)
    expect(controller.getState().status).toBe('ready')
    expect(controller.getState().error).toBeNull()
    expect(
      textOf(controller.getState().current?.bytes ?? new Uint8Array()),
    ).toBe('one')
  })

  it('restores an older version as a new head snapshot', async () => {
    const adapter = createInMemoryDocumentPersistenceAdapter()
    const controller = createDocumentPersistenceController({
      adapter,
      documentId: 'doc_1',
    })
    const first = await controller.save({
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: 'Initial',
    })
    if (!first) throw new Error('initial save failed')
    const second = await controller.save({
      baseVersionId: first.versionId,
      bytes: bytesOf('two'),
      reason: 'Edit',
    })
    if (!second) throw new Error('second save failed')

    const restored = await controller.restore({
      targetVersionId: first.versionId,
      reason: 'Undo edit',
    })
    expect(restored?.versionId).toBe('ver_3')
    expect(restored?.parentVersionId).toBe(second.versionId)
    const state = controller.getState()
    expect(state.status).toBe('ready')
    expect(state.current?.meta.versionId).toBe('ver_3')
    expect(textOf(state.current?.bytes ?? new Uint8Array())).toBe('one')
    expect(state.versions.map((version) => version.versionId)).toEqual([
      first.versionId,
      second.versionId,
      'ver_3',
    ])
  })

  it('ignores an older load that settles after a newer load', async () => {
    const base = createInMemoryDocumentPersistenceAdapter()
    const first = await base.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: null,
    })
    const second = await base.saveVersion({
      documentId: 'doc_1',
      baseVersionId: first.versionId,
      bytes: bytesOf('two'),
      reason: null,
    })
    const firstSnapshot = await base.loadVersion('doc_1', first.versionId)
    const secondSnapshot = await base.loadVersion('doc_1', second.versionId)

    const requests: Deferred<DocumentVersionSnapshot>[] = []
    const adapter: DocumentPersistenceAdapter = {
      loadVersion: () => {
        const request = deferred<DocumentVersionSnapshot>()
        requests.push(request)
        return request.promise
      },
      saveVersion: (input) => base.saveVersion(input),
      listVersions: (documentId) => base.listVersions(documentId),
      restoreVersion: (input) => base.restoreVersion(input),
    }
    const controller = createDocumentPersistenceController({
      adapter,
      documentId: 'doc_1',
    })

    const staleLoad = controller.load(first.versionId)
    const freshLoad = controller.load(second.versionId)
    const [firstRequest, secondRequest] = requests
    if (!firstRequest || !secondRequest) {
      throw new Error('expected two load requests')
    }
    secondRequest.resolve(secondSnapshot)
    expect((await freshLoad)?.meta.versionId).toBe(second.versionId)
    firstRequest.resolve(firstSnapshot)
    expect(await staleLoad).toBeNull()

    const state = controller.getState()
    expect(state.status).toBe('ready')
    expect(state.current?.meta.versionId).toBe(second.versionId)
    expect(state.error).toBeNull()
  })

  it('ignores a failure from a superseded load', async () => {
    const base = createInMemoryDocumentPersistenceAdapter()
    const first = await base.saveVersion({
      documentId: 'doc_1',
      baseVersionId: null,
      bytes: bytesOf('one'),
      reason: null,
    })
    const second = await base.saveVersion({
      documentId: 'doc_1',
      baseVersionId: first.versionId,
      bytes: bytesOf('two'),
      reason: null,
    })
    const secondSnapshot = await base.loadVersion('doc_1', second.versionId)

    const requests: Deferred<DocumentVersionSnapshot>[] = []
    const adapter: DocumentPersistenceAdapter = {
      loadVersion: () => {
        const request = deferred<DocumentVersionSnapshot>()
        requests.push(request)
        return request.promise
      },
      saveVersion: (input) => base.saveVersion(input),
      listVersions: (documentId) => base.listVersions(documentId),
      restoreVersion: (input) => base.restoreVersion(input),
    }
    const controller = createDocumentPersistenceController({
      adapter,
      documentId: 'doc_1',
    })

    const staleLoad = controller.load(first.versionId)
    const freshLoad = controller.load(second.versionId)
    const [firstRequest, secondRequest] = requests
    if (!firstRequest || !secondRequest) {
      throw new Error('expected two load requests')
    }
    secondRequest.resolve(secondSnapshot)
    await freshLoad
    firstRequest.reject(
      new DocumentPersistenceError('version_not_found', 'missing version'),
    )
    expect(await staleLoad).toBeNull()

    const state = controller.getState()
    expect(state.status).toBe('ready')
    expect(state.error).toBeNull()
    expect(state.current?.meta.versionId).toBe(second.versionId)
  })

  it('normalises unknown failures and notifies subscribers', async () => {
    const adapter: DocumentPersistenceAdapter = {
      loadVersion: () => Promise.reject(new Error('boom')),
      saveVersion: () => Promise.reject(new Error('unused')),
      listVersions: () => Promise.reject(new Error('unused')),
      restoreVersion: () => Promise.reject(new Error('unused')),
    }
    const controller = createDocumentPersistenceController({
      adapter,
      documentId: 'doc_1',
    })
    let notifications = 0
    const unsubscribe = controller.subscribe(() => {
      notifications += 1
    })

    await controller.load()
    expect(controller.getState().error).toEqual({
      code: 'unknown',
      message: 'boom',
      cause: expect.any(Error),
    })
    expect(notifications).toBeGreaterThanOrEqual(2)
    unsubscribe()
    const before = notifications
    await controller.reload()
    expect(notifications).toBe(before)
  })

  it('drops in-flight work after dispose', async () => {
    const request = deferred<DocumentVersionSnapshot>()
    const adapter: DocumentPersistenceAdapter = {
      loadVersion: () => request.promise,
      saveVersion: () => Promise.reject(new Error('unused')),
      listVersions: () => Promise.reject(new Error('unused')),
      restoreVersion: () => Promise.reject(new Error('unused')),
    }
    const controller = createDocumentPersistenceController({
      adapter,
      documentId: 'doc_1',
    })

    const load = controller.load()
    controller.dispose()
    request.resolve({
      meta: {
        versionId: 'ver_1',
        parentVersionId: null,
        contentHash: 'hash',
        authorId: 'user',
        authorName: 'User',
        createdAt: '2026-01-01T00:00:00.000Z',
        reason: null,
      },
      bytes: bytesOf('one'),
    })
    expect(await load).toBeNull()
    expect(controller.getState().current).toBeNull()
    expect(await controller.load()).toBeNull()
  })
})
