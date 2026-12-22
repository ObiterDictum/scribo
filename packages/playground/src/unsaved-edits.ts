import type { DocumentEditOperation } from '@scribo/contracts'
import type { EditBatch } from '@scribo/core'
import type { EditorDraft } from '@scribo/react'

import { browserStore, settled } from './browser-store'

/** Edits not saved as a version yet, enough to carry on or to save them. */
export type UnsavedEdits = {
  readonly baseVersionId: string
  readonly trackChanges: boolean
  readonly batches: readonly EditBatch[]
  readonly operations: readonly DocumentEditOperation[]
  readonly draft: EditorDraft
}

type EncryptedEdits = {
  readonly nonce: Uint8Array<ArrayBuffer>
  readonly encrypted: ArrayBuffer
}

const isEncrypted = (kept: unknown): kept is EncryptedEdits =>
  typeof kept === 'object' && kept !== null && 'encrypted' in kept

/** Given by the library if it is encrypted, and never stored here. */
let key: CryptoKey | null = null

const settings = (nonce: Uint8Array<ArrayBuffer>, documentId: string) => ({
  name: 'AES-GCM',
  iv: nonce,
  additionalData: new TextEncoder().encode(documentId),
})

async function encrypt(
  documentId: string,
  edits: UnsavedEdits,
  using: CryptoKey,
): Promise<EncryptedEdits> {
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt(
    settings(nonce, documentId),
    using,
    new TextEncoder().encode(JSON.stringify(edits)),
  )
  return { nonce, encrypted }
}

/**
 * Has unsaved edits encrypted with this key from now on, and encrypts any that
 * were kept before. Without a key they are kept as they are.
 */
export async function encryptUnsavedEdits(secret: string | null) {
  if (secret === null) {
    key = null
    return
  }
  // Browsers only encrypt on pages from this computer or over HTTPS.
  if (!globalThis.isSecureContext) {
    throw new Error(
      'Your library is encrypted, so Scribo has to be opened at localhost or over HTTPS.',
    )
  }
  const using = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(atob(secret), (character) => character.charCodeAt(0)),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  )
  key = using
  const ids = await settled(
    (await browserStore('drafts', 'readonly')).getAllKeys(),
  )
  for (const id of ids) {
    if (typeof id !== 'string') continue
    const kept: unknown = await settled(
      (await browserStore('drafts', 'readonly')).get(id),
    )
    if (kept === undefined || isEncrypted(kept)) continue
    const encrypted = await encrypt(id, kept as UnsavedEdits, using)
    const store = await browserStore('drafts', 'readwrite')
    await settled(store.put(encrypted, id))
  }
}

export async function unsavedEditsOf(
  documentId: string,
): Promise<UnsavedEdits | null> {
  const store = await browserStore('drafts', 'readonly')
  const kept: unknown = await settled(store.get(documentId))
  if (!isEncrypted(kept)) return (kept as UnsavedEdits | undefined) ?? null
  if (!key) throw new Error('These edits are encrypted.')
  const content = await crypto.subtle.decrypt(
    settings(kept.nonce, documentId),
    key,
    kept.encrypted,
  )
  return JSON.parse(new TextDecoder().decode(content)) as UnsavedEdits
}

export async function keepUnsavedEdits(
  documentId: string,
  edits: UnsavedEdits | null,
) {
  const kept = edits && key ? await encrypt(documentId, edits, key) : edits
  const store = await browserStore('drafts', 'readwrite')
  if (kept) await settled(store.put(kept, documentId))
  else await settled(store.delete(documentId))
}
