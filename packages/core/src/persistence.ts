import type { DocumentVersionLineage } from '@scribo/contracts'

export interface DocumentVersionMeta {
  readonly versionId: string
  readonly parentVersionId: string | null
  readonly contentHash: string
  readonly authorId: string
  readonly authorName: string
  readonly createdAt: string
  readonly reason: string | null
  readonly lineage?: DocumentVersionLineage
  readonly restoredFromVersionId?: string
}

export interface DocumentVersionSnapshot {
  readonly meta: DocumentVersionMeta
  readonly bytes: Uint8Array
}

export interface SaveDocumentVersionInput {
  readonly documentId: string
  /**
   * The head version this save was prepared against. Initial saves pass
   * `null`; every later save must name the current head version so stale
   * writers are rejected instead of overwriting newer history.
   */
  readonly baseVersionId: string | null
  readonly bytes: Uint8Array
  readonly reason: string | null
  readonly lineage?: DocumentVersionLineage
  readonly authorId?: string
  readonly authorName?: string
}

export interface RestoreDocumentVersionInput {
  readonly documentId: string
  readonly targetVersionId: string
  readonly reason: string | null
  readonly authorId?: string
  readonly authorName?: string
  /**
   * The latest version this restore was prepared against. When provided, a
   * restore is rejected if newer history exists so concurrent restores cannot
   * silently overwrite each other.
   */
  readonly expectedBaseVersionId?: string
}

export interface DocumentPersistenceAdapter {
  loadVersion(
    documentId: string,
    versionId?: string,
  ): Promise<DocumentVersionSnapshot>
  saveVersion(input: SaveDocumentVersionInput): Promise<DocumentVersionMeta>
  listVersions(documentId: string): Promise<readonly DocumentVersionMeta[]>
  restoreVersion(
    input: RestoreDocumentVersionInput,
  ): Promise<DocumentVersionMeta>
}

export type DocumentPersistenceErrorCode =
  'document_not_found' | 'version_not_found' | 'stale_base_version'

export class DocumentPersistenceError extends Error {
  readonly code: DocumentPersistenceErrorCode

  constructor(code: DocumentPersistenceErrorCode, message: string) {
    super(message)
    this.name = 'DocumentPersistenceError'
    this.code = code
  }
}

export interface InMemoryDocumentPersistenceOptions {
  readonly authorId?: string
  readonly authorName?: string
  readonly now?: () => string
  readonly hashBytes?: (bytes: Uint8Array) => Promise<string> | string
  readonly nextVersionId?: (documentId: string, versionNumber: number) => string
  /** Versions saved earlier, oldest first, so that a host can bring them back. */
  readonly history?: readonly {
    readonly documentId: string
    readonly versions: readonly DocumentVersionSnapshot[]
  }[]
  /**
   * Called with each new version before it joins the history, so that a host
   * can write it somewhere lasting. If this throws, the version is not saved.
   */
  readonly onVersion?: (
    documentId: string,
    version: DocumentVersionSnapshot,
  ) => void
}

const DEFAULT_AUTHOR_ID = 'local-user'
const DEFAULT_AUTHOR_NAME = 'Local user'

interface DocumentHistory {
  readonly versions: Map<string, DocumentVersionSnapshot>
  headVersionId: string
  nextVersionNumber: number
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function cloneMeta(meta: DocumentVersionMeta): DocumentVersionMeta {
  return structuredClone(meta)
}

function copySnapshot(
  version: DocumentVersionSnapshot,
): DocumentVersionSnapshot {
  return {
    meta: cloneMeta(version.meta),
    bytes: new Uint8Array(version.bytes),
  }
}

/**
 * In-memory persistence adapter for deterministic round-trip, history and
 * conflict tests. History is append-only: saving or restoring never mutates
 * or removes prior versions, and callers only ever receive defensive copies
 * of metadata and document bytes.
 */
export function createInMemoryDocumentPersistenceAdapter(
  options: InMemoryDocumentPersistenceOptions = {},
): DocumentPersistenceAdapter {
  const defaultAuthorId = options.authorId ?? DEFAULT_AUTHOR_ID
  const defaultAuthorName = options.authorName ?? DEFAULT_AUTHOR_NAME
  const now = options.now ?? (() => new Date().toISOString())
  const hashBytes = options.hashBytes ?? sha256Hex
  const nextVersionId =
    options.nextVersionId ??
    ((_documentId: string, versionNumber: number) => `ver_${versionNumber}`)
  const documents = new Map<string, DocumentHistory>()
  for (const { documentId, versions } of options.history ?? []) {
    const head = versions.at(-1)
    if (!head) continue
    documents.set(documentId, {
      versions: new Map(
        versions.map((version) => [
          version.meta.versionId,
          copySnapshot(version),
        ]),
      ),
      headVersionId: head.meta.versionId,
      nextVersionNumber: versions.length + 1,
    })
  }

  function commit(
    documentId: string,
    document: DocumentHistory,
    version: DocumentVersionSnapshot,
  ): DocumentVersionMeta {
    options.onVersion?.(documentId, copySnapshot(version))
    document.versions.set(version.meta.versionId, version)
    document.headVersionId = version.meta.versionId
    document.nextVersionNumber += 1
    documents.set(documentId, document)
    return cloneMeta(version.meta)
  }

  function requireDocument(documentId: string): DocumentHistory {
    const document = documents.get(documentId)
    if (!document) {
      throw new DocumentPersistenceError(
        'document_not_found',
        `Document ${documentId} has no saved versions.`,
      )
    }
    return document
  }

  function requireVersion(
    document: DocumentHistory,
    documentId: string,
    versionId: string,
  ): DocumentVersionSnapshot {
    const version = document.versions.get(versionId)
    if (!version) {
      throw new DocumentPersistenceError(
        'version_not_found',
        `Version ${versionId} was not found for document ${documentId}.`,
      )
    }
    return version
  }

  function buildVersion(
    document: DocumentHistory,
    documentId: string,
    input: {
      readonly parentVersionId: string | null
      readonly bytes: Uint8Array
      readonly contentHash: string
      readonly reason: string | null
      readonly lineage?: DocumentVersionLineage
      readonly restoredFromVersionId?: string
      readonly authorId?: string
      readonly authorName?: string
    },
  ): DocumentVersionSnapshot {
    const versionNumber = document.nextVersionNumber
    const meta: DocumentVersionMeta = {
      versionId: nextVersionId(documentId, versionNumber),
      parentVersionId: input.parentVersionId,
      contentHash: input.contentHash,
      authorId: input.authorId ?? defaultAuthorId,
      authorName: input.authorName ?? defaultAuthorName,
      createdAt: now(),
      reason: input.reason,
      ...(input.lineage === undefined ? {} : { lineage: input.lineage }),
      ...(input.restoredFromVersionId === undefined
        ? {}
        : { restoredFromVersionId: input.restoredFromVersionId }),
    }
    if (document.versions.has(meta.versionId)) {
      throw new Error(
        `Version id ${meta.versionId} already exists for document ${documentId}.`,
      )
    }
    return { meta, bytes: input.bytes }
  }

  return {
    async loadVersion(documentId, versionId) {
      const document = requireDocument(documentId)
      const resolvedVersionId = versionId ?? document.headVersionId
      const version = requireVersion(document, documentId, resolvedVersionId)
      return copySnapshot(version)
    },

    async saveVersion(input) {
      // Copy before any await so caller mutation cannot race the save.
      const bytes = new Uint8Array(input.bytes)
      const lineage =
        input.lineage === undefined ? undefined : structuredClone(input.lineage)
      const contentHash = await hashBytes(new Uint8Array(bytes))
      const existing = documents.get(input.documentId)

      if (!existing) {
        if (input.baseVersionId !== null) {
          throw new DocumentPersistenceError(
            'document_not_found',
            `Document ${input.documentId} does not exist; initial saves must pass a null baseVersionId.`,
          )
        }
        const document: DocumentHistory = {
          versions: new Map(),
          headVersionId: '',
          nextVersionNumber: 1,
        }
        const version = buildVersion(document, input.documentId, {
          parentVersionId: null,
          bytes,
          contentHash,
          reason: input.reason,
          lineage,
          authorId: input.authorId,
          authorName: input.authorName,
        })
        return commit(input.documentId, document, version)
      }

      if (input.baseVersionId !== existing.headVersionId) {
        throw new DocumentPersistenceError(
          'stale_base_version',
          `Save for document ${input.documentId} expected base version ${String(input.baseVersionId)} but the current head is ${existing.headVersionId}.`,
        )
      }

      const version = buildVersion(existing, input.documentId, {
        parentVersionId: existing.headVersionId,
        bytes,
        contentHash,
        reason: input.reason,
        lineage,
        authorId: input.authorId,
        authorName: input.authorName,
      })
      return commit(input.documentId, existing, version)
    },

    async listVersions(documentId) {
      const document = requireDocument(documentId)
      return [...document.versions.values()].map((version) =>
        cloneMeta(version.meta),
      )
    },

    async restoreVersion(input) {
      const document = requireDocument(input.documentId)
      if (
        input.expectedBaseVersionId !== undefined &&
        input.expectedBaseVersionId !== document.headVersionId
      ) {
        throw new DocumentPersistenceError(
          'stale_base_version',
          `Restore for document ${input.documentId} expected base version ${input.expectedBaseVersionId} but the latest version is ${document.headVersionId}.`,
        )
      }
      const target = requireVersion(
        document,
        input.documentId,
        input.targetVersionId,
      )
      const version = buildVersion(document, input.documentId, {
        parentVersionId: document.headVersionId,
        bytes: new Uint8Array(target.bytes),
        contentHash: target.meta.contentHash,
        reason: input.reason,
        restoredFromVersionId: input.targetVersionId,
        authorId: input.authorId,
        authorName: input.authorName,
      })
      return commit(input.documentId, document, version)
    },
  }
}
