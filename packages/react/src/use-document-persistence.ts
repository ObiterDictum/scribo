import { useMemo, useSyncExternalStore } from 'react'
import {
  DocumentPersistenceError,
  type DocumentPersistenceAdapter,
  type DocumentPersistenceErrorCode,
  type DocumentVersionMeta,
  type DocumentVersionSnapshot,
  type RestoreDocumentVersionInput,
  type SaveDocumentVersionInput,
} from '@scribo/core'

export type DocumentPersistenceStatus =
  'idle' | 'loading' | 'ready' | 'saving' | 'restoring' | 'error'

export type DocumentPersistenceFailureCode =
  DocumentPersistenceErrorCode | 'unknown'

export interface DocumentPersistenceFailure {
  readonly code: DocumentPersistenceFailureCode
  readonly message: string
  readonly cause: unknown
}

export interface DocumentPersistenceState {
  readonly status: DocumentPersistenceStatus
  readonly versions: readonly DocumentVersionMeta[]
  readonly current: DocumentVersionSnapshot | null
  readonly error: DocumentPersistenceFailure | null
}

export type SaveDocumentInput = Omit<SaveDocumentVersionInput, 'documentId'>
export type RestoreDocumentInput = Omit<
  RestoreDocumentVersionInput,
  'documentId'
>

export interface DocumentPersistenceControllerOptions {
  readonly adapter: DocumentPersistenceAdapter
  readonly documentId: string
}

export interface DocumentPersistenceController {
  getState(): DocumentPersistenceState
  subscribe(listener: () => void): () => void
  load(versionId?: string): Promise<DocumentVersionSnapshot | null>
  reload(): Promise<DocumentVersionSnapshot | null>
  save(input: SaveDocumentInput): Promise<DocumentVersionMeta | null>
  restore(input: RestoreDocumentInput): Promise<DocumentVersionMeta | null>
  dispose(): void
}

const PERSISTENCE_ERROR_CODES: readonly DocumentPersistenceErrorCode[] = [
  'document_not_found',
  'version_not_found',
  'stale_base_version',
]

function isPersistenceErrorCode(
  value: unknown,
): value is DocumentPersistenceErrorCode {
  return (
    typeof value === 'string' &&
    (PERSISTENCE_ERROR_CODES as readonly string[]).includes(value)
  )
}

function readCode(error: unknown): unknown {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined
  }
  return (error as { code?: unknown }).code
}

function readMessage(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('message' in error)) {
    return undefined
  }
  const message = (error as { message?: unknown }).message
  return typeof message === 'string' ? message : undefined
}

function toFailure(error: unknown): DocumentPersistenceFailure {
  if (error instanceof DocumentPersistenceError) {
    return { code: error.code, message: error.message, cause: error }
  }
  const code = readCode(error)
  if (isPersistenceErrorCode(code)) {
    return {
      code,
      message: readMessage(error) ?? code,
      cause: error,
    }
  }
  return {
    code: 'unknown',
    message: error instanceof Error ? error.message : String(error),
    cause: error,
  }
}

function upsertVersion(
  versions: readonly DocumentVersionMeta[],
  meta: DocumentVersionMeta,
): readonly DocumentVersionMeta[] {
  const index = versions.findIndex((item) => item.versionId === meta.versionId)
  if (index === -1) return [...versions, meta]
  const next = versions.slice()
  next[index] = meta
  return next
}

/**
 * Headless state machine behind `useDocumentPersistence`.
 *
 * Every operation takes a request token so out-of-order responses can never
 * overwrite newer state. Errors are normalised into `state.error` while the
 * last successful `current` and `versions` remain readable.
 */
export function createDocumentPersistenceController({
  adapter,
  documentId,
}: DocumentPersistenceControllerOptions): DocumentPersistenceController {
  let state: DocumentPersistenceState = {
    status: 'idle',
    versions: [],
    current: null,
    error: null,
  }
  const listeners = new Set<() => void>()
  let requestSeq = 0
  let disposed = false

  function setState(next: DocumentPersistenceState) {
    if (disposed) return
    state = next
    for (const listener of listeners) listener()
  }

  function begin(status: DocumentPersistenceStatus): number | null {
    if (disposed) return null
    requestSeq += 1
    const token = requestSeq
    setState({ ...state, status, error: null })
    return token
  }

  function isCurrent(token: number): boolean {
    return !disposed && token === requestSeq
  }

  function fail(token: number, error: unknown) {
    if (!isCurrent(token)) return
    setState({ ...state, status: 'error', error: toFailure(error) })
  }

  async function load(
    versionId?: string,
  ): Promise<DocumentVersionSnapshot | null> {
    const token = begin('loading')
    if (token === null) return null
    try {
      const snapshot = await adapter.loadVersion(documentId, versionId)
      if (!isCurrent(token)) return null
      setState({
        status: 'ready',
        versions: state.versions,
        current: snapshot,
        error: null,
      })
      return snapshot
    } catch (error) {
      fail(token, error)
      return null
    }
  }

  async function reload(): Promise<DocumentVersionSnapshot | null> {
    const token = begin('loading')
    if (token === null) return null
    try {
      const [snapshot, versions] = await Promise.all([
        adapter.loadVersion(documentId),
        adapter.listVersions(documentId),
      ])
      if (!isCurrent(token)) return null
      setState({
        status: 'ready',
        versions: [...versions],
        current: snapshot,
        error: null,
      })
      return snapshot
    } catch (error) {
      fail(token, error)
      return null
    }
  }

  async function save(
    input: SaveDocumentInput,
  ): Promise<DocumentVersionMeta | null> {
    // Copy before the first await so caller mutation cannot race the save.
    const bytes = new Uint8Array(input.bytes)
    const token = begin('saving')
    if (token === null) return null
    try {
      const meta = await adapter.saveVersion({
        ...input,
        documentId,
        bytes,
      })
      if (!isCurrent(token)) return null
      setState({
        status: 'ready',
        versions: upsertVersion(state.versions, meta),
        current: { meta, bytes: new Uint8Array(bytes) },
        error: null,
      })
      return meta
    } catch (error) {
      fail(token, error)
      return null
    }
  }

  async function restore(
    input: RestoreDocumentInput,
  ): Promise<DocumentVersionMeta | null> {
    const token = begin('restoring')
    if (token === null) return null
    try {
      const meta = await adapter.restoreVersion({
        ...input,
        documentId,
      })
      if (!isCurrent(token)) return null
      const snapshot = await adapter.loadVersion(documentId, meta.versionId)
      if (!isCurrent(token)) return null
      setState({
        status: 'ready',
        versions: upsertVersion(state.versions, meta),
        current: snapshot,
        error: null,
      })
      return meta
    } catch (error) {
      fail(token, error)
      return null
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    load,
    reload,
    save,
    restore,
    dispose() {
      if (disposed) return
      disposed = true
      requestSeq += 1
      listeners.clear()
    },
  }
}

export interface UseDocumentPersistenceOptions {
  readonly adapter: DocumentPersistenceAdapter
  readonly documentId: string
}

export interface UseDocumentPersistenceResult extends DocumentPersistenceState {
  load(versionId?: string): Promise<DocumentVersionSnapshot | null>
  reload(): Promise<DocumentVersionSnapshot | null>
  save(input: SaveDocumentInput): Promise<DocumentVersionMeta | null>
  restore(input: RestoreDocumentInput): Promise<DocumentVersionMeta | null>
}

export function useDocumentPersistence({
  adapter,
  documentId,
}: UseDocumentPersistenceOptions): UseDocumentPersistenceResult {
  const controller = useMemo(
    () => createDocumentPersistenceController({ adapter, documentId }),
    [adapter, documentId],
  )
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  )
  return useMemo(
    () => ({
      ...state,
      load: controller.load,
      save: controller.save,
      restore: controller.restore,
      reload: controller.reload,
    }),
    [state, controller],
  )
}
