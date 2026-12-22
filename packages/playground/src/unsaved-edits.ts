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

export async function unsavedEditsOf(
  documentId: string,
): Promise<UnsavedEdits | null> {
  const store = await browserStore('drafts', 'readonly')
  const found: unknown = await settled(store.get(documentId))
  return (found as UnsavedEdits | undefined) ?? null
}

export async function keepUnsavedEdits(
  documentId: string,
  edits: UnsavedEdits | null,
) {
  const store = await browserStore('drafts', 'readwrite')
  if (edits) await settled(store.put(edits, documentId))
  else await settled(store.delete(documentId))
}
