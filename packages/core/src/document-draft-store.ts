import type { DraftState } from './document-save-plan'
import {
  parseDraftSnapshot,
  type DocumentDraftSnapshot,
  type HeldChange,
} from './document-draft-schema'
import {
  CLAIM_PREFIX,
  DOCUMENT_DRAFT_KEY_PREFIX,
  DOCUMENT_DRAFT_SCHEMA_VERSION,
  REGISTRY_PREFIX,
  allKeys,
  clearDocumentDraftsMatching,
  documentDraftKey,
  documentDraftWritesSuspended,
  documentStaleDraftKey,
  newTabId,
  removeKey,
  writerIsLive,
  writeRegistry,
  type DraftScope,
  type DraftStorage,
  type RecoverableDraft,
} from './document-draft-identity'

export {
  DOCUMENT_DRAFT_SCHEMA_VERSION,
  clearStoredDocumentDrafts,
  documentDraftKey,
  documentDraftTabId,
  rememberDocumentDraftUser,
  releaseDocumentDraftWriterClaim,
  resolveDocumentDraftWriter,
  resumeDocumentDraftWrites,
  touchDocumentDraftWriterClaim,
  type DraftScope,
  type DraftStorage,
  type RecoverableDraft,
} from './document-draft-identity'

const EXPIRY_MS = 7 * 24 * 60 * 60 * 1000

export type { HeldChange } from './document-draft-schema'

export type DraftRestore =
  | { status: 'empty' }
  | {
      status: 'restored'
      state: DraftState
      held: HeldChange[]
      trackChangesFlip?: boolean
      draftId: string
    }
  | { status: 'stale'; baseVersionId: string }
  | { status: 'choice'; drafts: RecoverableDraft[] }
  | { status: 'unavailable' }

export function listDocumentDrafts(
  storage: DraftStorage,
  scope: Omit<DraftScope, 'tabId'>,
): RecoverableDraft[] {
  const listed: RecoverableDraft[] = []
  for (const record of scanPayloads(storage, scope)) {
    if (expired(record.snapshot.updatedAt)) {
      removeKey(storage, record.key)
      continue
    }
    listed.push(toRecoverable(record))
  }
  writeRegistry(
    storage,
    scope.organisationId,
    scope.userId,
    scope.documentId,
    listed,
  )
  return listed
}

export function listRecoverableDocumentDrafts(
  storage: DraftStorage,
  scope: DraftScope,
  excludeDraftId?: string,
): RecoverableDraft[] {
  return listDocumentDrafts(storage, scope).filter((item) => {
    if (item.draftId === excludeDraftId) return false
    if (item.writerId === scope.tabId && item.status === 'active') return false
    if (item.status === 'parked') return true
    return !writerIsLive(storage, item.writerId)
  })
}

export function readDocumentDraft(
  storage: DraftStorage,
  scope: DraftScope,
  currentVersionId: string,
): DraftRestore {
  try {
    storage.getItem(documentDraftKey(scope))
    const records: Scanned[] = []
    for (const record of scanPayloads(storage, scope)) {
      if (expired(record.snapshot.updatedAt)) {
        removeKey(storage, record.key)
        continue
      }
      const stale =
        record.status === 'active' &&
        record.snapshot.baseVersionId !== currentVersionId &&
        (record.writerId === scope.tabId ||
          !writerIsLive(storage, record.writerId))
      records.push(stale ? parkRecord(storage, record) : record)
    }
    writeRegistry(
      storage,
      scope.organisationId,
      scope.userId,
      scope.documentId,
      records.map(toRecoverable),
    )

    const own = records.filter((record) => record.writerId === scope.tabId)
    const ownActive = own.find((record) => record.status === 'active')
    if (ownActive) {
      return {
        status: 'restored',
        state: ownActive.snapshot.state,
        held: ownActive.snapshot.held,
        trackChangesFlip: ownActive.snapshot.trackChangesFlip,
        draftId: ownActive.draftId,
      }
    }

    const ownParked = own.find((record) => record.status === 'parked')
    const abandoned = records.filter(
      (record) =>
        record.status === 'active' &&
        record.snapshot.baseVersionId === currentVersionId &&
        record.writerId !== scope.tabId &&
        !writerIsLive(storage, record.writerId),
    )
    if (abandoned.length === 1 && abandoned[0]) {
      const adopted = adoptRecord(storage, abandoned[0], scope.tabId)
      return {
        status: 'restored',
        state: adopted.snapshot.state,
        held: adopted.snapshot.held,
        trackChangesFlip: adopted.snapshot.trackChangesFlip,
        draftId: adopted.draftId,
      }
    }
    if (abandoned.length > 1) {
      return { status: 'choice', drafts: abandoned.map(toRecoverable) }
    }
    if (ownParked) {
      return {
        status: 'stale',
        baseVersionId: ownParked.snapshot.baseVersionId,
      }
    }
    const parked = records.filter((record) => record.status === 'parked')
    if (parked[0]) {
      return {
        status: 'stale',
        baseVersionId: parked[0].snapshot.baseVersionId,
      }
    }
    return { status: 'empty' }
  } catch {
    return { status: 'unavailable' }
  }
}

export function readDocumentDraftSnapshot(
  storage: DraftStorage,
  scope: DraftScope,
  draftId: string,
):
  | {
      baseVersionId: string
      state: DraftState
      held: HeldChange[]
      updatedAt: string
    }
  | undefined {
  const record = scanPayloads(storage, scope).find(
    (item) => item.draftId === draftId,
  )
  if (!record || expired(record.snapshot.updatedAt)) return undefined
  return {
    baseVersionId: record.snapshot.baseVersionId,
    state: record.snapshot.state,
    held: record.snapshot.held,
    updatedAt: record.snapshot.updatedAt,
  }
}

export function adoptDocumentDraft(
  storage: DraftStorage,
  scope: DraftScope,
  draftId: string,
): DraftRestore {
  const match = scanPayloads(storage, scope).find(
    (record) => record.draftId === draftId,
  )
  if (!match) return { status: 'empty' }
  const adopted = adoptRecord(storage, match, scope.tabId)
  return {
    status: 'restored',
    state: adopted.snapshot.state,
    held: adopted.snapshot.held,
    trackChangesFlip: adopted.snapshot.trackChangesFlip,
    draftId: adopted.draftId,
  }
}

const parseSnapshot = parseDraftSnapshot

function expired(updatedAt: string) {
  const written = Date.parse(updatedAt)
  return !Number.isFinite(written) || Date.now() - written > EXPIRY_MS
}

const activeDraftIdCache = new WeakMap<DraftStorage, Map<string, string>>()

function activeDraftCacheKey(scope: DraftScope): string {
  return [
    scope.organisationId,
    scope.userId,
    scope.documentId,
    scope.tabId,
  ].join('\0')
}

function getCachedActiveDraftId(
  storage: DraftStorage,
  scope: DraftScope,
): string | undefined {
  const byScope = activeDraftIdCache.get(storage)
  const cached = byScope?.get(activeDraftCacheKey(scope))
  if (!cached) return undefined
  let raw: string | null = null
  try {
    raw = storage.getItem(documentDraftKey(scope, cached))
  } catch {
    byScope?.delete(activeDraftCacheKey(scope))
    return undefined
  }
  if (!raw) {
    byScope?.delete(activeDraftCacheKey(scope))
    return undefined
  }
  const parsed = parseSnapshot(raw)
  if (
    !parsed ||
    parsed.writerId !== scope.tabId ||
    parsed.status !== 'active'
  ) {
    byScope?.delete(activeDraftCacheKey(scope))
    return undefined
  }
  return cached
}

function setCachedActiveDraftId(
  storage: DraftStorage,
  scope: DraftScope,
  draftId: string,
) {
  let byScope = activeDraftIdCache.get(storage)
  if (!byScope) {
    byScope = new Map()
    activeDraftIdCache.set(storage, byScope)
  }
  byScope.set(activeDraftCacheKey(scope), draftId)
}

function clearCachedActiveDraftId(storage: DraftStorage, scope: DraftScope) {
  activeDraftIdCache.get(storage)?.delete(activeDraftCacheKey(scope))
}

export function writeDocumentDraft(
  storage: DraftStorage,
  scope: DraftScope,
  snapshot: {
    baseVersionId: string
    state: DraftState
    held: HeldChange[]
    trackChangesFlip?: boolean
  },
): boolean {
  if (documentDraftWritesSuspended()) return false
  let draftId = getCachedActiveDraftId(storage, scope)
  if (!draftId) {
    const active = scanPayloads(storage, scope).find(
      (record) => record.writerId === scope.tabId && record.status === 'active',
    )
    draftId = active?.draftId ?? newTabId()
  }
  const payload: DocumentDraftSnapshot = {
    schemaVersion: DOCUMENT_DRAFT_SCHEMA_VERSION,
    organisationId: scope.organisationId,
    userId: scope.userId,
    documentId: scope.documentId,
    draftId,
    writerId: scope.tabId,
    status: 'active',
    baseVersionId: snapshot.baseVersionId,
    updatedAt: new Date().toISOString(),
    state: snapshot.state,
    held: snapshot.held,
    ...(snapshot.trackChangesFlip !== undefined
      ? { trackChangesFlip: snapshot.trackChangesFlip }
      : {}),
  }
  try {
    storage.setItem(documentDraftKey(scope, draftId), JSON.stringify(payload))
    setCachedActiveDraftId(storage, scope, draftId)
    return true
  } catch {
    return false
  }
}

export function clearDocumentDraft(storage: DraftStorage, scope: DraftScope) {
  clearCachedActiveDraftId(storage, scope)
  for (const record of scanPayloads(storage, scope)) {
    if (record.writerId !== scope.tabId || record.status !== 'active') continue
    removeKey(storage, record.key)
  }
  listDocumentDrafts(storage, scope)
}

export function clearCommittedDocumentDrafts(
  storage: DraftStorage,
  scope: DraftScope,
  baseVersionId: string,
  isCommitted: (snapshot: DocumentDraftSnapshot) => boolean,
): string[] {
  const removed: string[] = []
  for (const record of scanPayloads(storage, scope)) {
    if (
      record.writerId !== scope.tabId &&
      !writerIsLive(storage, record.writerId) &&
      record.snapshot.baseVersionId === baseVersionId &&
      isCommitted(record.snapshot)
    ) {
      removeKey(storage, record.key)
      removed.push(record.draftId)
    }
  }
  return removed
}

export function discardDocumentDrafts(
  storage: DraftStorage,
  scope: DraftScope,
) {
  for (const record of scanPayloads(storage, scope)) {
    if (record.status !== 'parked') continue
    removeKey(storage, record.key)
  }
  removeKey(storage, documentStaleDraftKey(scope))
  listDocumentDrafts(storage, scope)
}

export function discardRecoverableDraft(
  storage: DraftStorage,
  scope: Omit<DraftScope, 'tabId'>,
  draftId: string,
) {
  removeKey(storage, documentDraftKey({ ...scope, tabId: draftId }, draftId))
  listDocumentDrafts(storage, scope)
}

export function clearAllDocumentDrafts(storage: DraftStorage) {
  clearDocumentDraftsMatching(storage, () => true)
}

type Scanned = {
  key: string
  draftId: string
  writerId: string
  status: 'active' | 'parked'
  snapshot: DocumentDraftSnapshot
}

function scanPayloads(
  storage: DraftStorage,
  scope: Omit<DraftScope, 'tabId'>,
): Scanned[] {
  const prefix = [
    DOCUMENT_DRAFT_KEY_PREFIX,
    String(DOCUMENT_DRAFT_SCHEMA_VERSION),
    scope.organisationId,
    scope.userId,
    scope.documentId,
    '',
  ].join('.')
  const found: Scanned[] = []
  for (const key of allKeys(storage)) {
    if (
      key.startsWith(`${CLAIM_PREFIX}.`) ||
      key.startsWith(`${REGISTRY_PREFIX}.`)
    ) {
      continue
    }
    if (!key.startsWith(prefix)) continue
    const suffix = key.slice(prefix.length)
    const parkedBySuffix = suffix.endsWith('.stale')
    const draftId = parkedBySuffix ? suffix.slice(0, -'.stale'.length) : suffix
    if (!draftId || draftId.includes('.')) continue
    const raw = storage.getItem(key)
    if (raw === null) continue
    const parsed = parseSnapshot(raw)
    if (
      !parsed ||
      parsed.organisationId !== scope.organisationId ||
      parsed.userId !== scope.userId ||
      parsed.documentId !== scope.documentId
    ) {
      removeKey(storage, key)
      continue
    }
    found.push({
      key,
      draftId: parsed.draftId ?? draftId,
      writerId: parsed.writerId ?? draftId,
      status:
        parkedBySuffix || parsed.status === 'parked' ? 'parked' : 'active',
      snapshot: parsed,
    })
  }
  return found
}

function toRecoverable(record: Scanned): RecoverableDraft {
  return {
    draftId: record.draftId,
    writerId: record.writerId,
    baseVersionId: record.snapshot.baseVersionId,
    updatedAt: record.snapshot.updatedAt,
    status: record.status,
  }
}

function parkRecord(storage: DraftStorage, record: Scanned) {
  const parked: DocumentDraftSnapshot = {
    ...record.snapshot,
    draftId: record.draftId,
    writerId: record.writerId,
    status: 'parked',
  }
  try {
    storage.setItem(record.key, JSON.stringify(parked))
  } catch {}
  return { ...record, status: 'parked' as const, snapshot: parked }
}

function adoptRecord(
  storage: DraftStorage,
  record: Scanned,
  writerId: string,
): Scanned {
  const next: DocumentDraftSnapshot = {
    ...record.snapshot,
    draftId: record.draftId,
    writerId,
    status: 'active',
  }
  try {
    storage.setItem(record.key, JSON.stringify(next))
  } catch {}
  return { ...record, writerId, snapshot: next, status: 'active' }
}
