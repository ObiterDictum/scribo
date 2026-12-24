import { useEffect, useRef, useState } from 'react'
import type {
  DocumentEditOperation,
  DocumentModelWire,
} from '@scribo/contracts'
import {
  citationUpdates,
  cleanCopy,
  documentCitations,
  refreshCitationTables,
  tablesIn,
  editWorkingCopy,
  openWorkingCopy,
  type CleanCopy,
  type EditBatch,
  type WorkingCopy,
} from '@scribo/core'
import { readPackageImageParts } from '@scribo/ooxml'

import { useLatestCallback } from './use-latest-callback'

/** Applies insertions to an open document, before it is saved. */
export type EditorWorkingCopy = {
  /** Works out the result of some edits. Nothing changes on screen. */
  stage: (
    model: DocumentModelWire,
    batch: EditBatch,
  ) => Promise<DocumentModelWire>
  /**
   * Works out how the document would read with its tracked changes, and those
   * in some edits, accepted. Without it changes can't be hidden.
   */
  clean?: (model: DocumentModelWire, batch: EditBatch) => Promise<CleanCopy>
  /** Puts a staged document, or the saved one, on screen. */
  show: (model: DocumentModelWire) => void
  /** Where to find each picture, by its name in the file. */
  imageUrls?: Record<string, string>
}

export type WorkingCopyState = EditorWorkingCopy & {
  /** The document to edit: the saved one with any insertions made since. */
  model: DocumentModelWire | undefined
  /** The insertions, in order. Each batch applies to the result of the last. */
  batches: readonly EditBatch[]
  /** What `pending` leaves to put right in the citations before saving. */
  refreshCitations: (
    pending: readonly DocumentEditOperation[],
  ) => Promise<EditBatch[]>
}

const NO_BATCHES: readonly EditBatch[] = []

type OpenDocument = {
  saved: DocumentModelWire
  bytes?: Promise<Uint8Array>
  copies: WeakMap<DocumentModelWire, WorkingCopy>
}

/**
 * Keeps the insertions made to a saved document. A new `saved` model starts
 * again from there; `load` reads its bytes the first time they are needed.
 */
export function useWorkingCopy(
  saved: DocumentModelWire | undefined,
  load: () => Promise<Uint8Array>,
): WorkingCopyState {
  const [shown, setShown] = useState<{
    saved: DocumentModelWire
    copy: WorkingCopy
  } | null>(null)
  const open = useRef<OpenDocument | null>(null)
  if (saved && open.current?.saved !== saved) {
    open.current = { saved, copies: new WeakMap() }
  }
  const current = shown && shown.saved === saved ? shown.copy : undefined
  const model = current?.model ?? saved

  const savedBytes = useLatestCallback(() => {
    const document = open.current
    if (!document) throw new Error('No document is open.')
    document.bytes ??= load().catch((error: unknown) => {
      document.bytes = undefined
      throw error
    })
    return document.bytes
  })

  const copyOf = async (document: OpenDocument, of: DocumentModelWire) => {
    let copy = document.copies.get(of)
    if (!copy) {
      if (of !== document.saved) {
        throw new Error('That document is no longer open.')
      }
      copy = { ...(await openWorkingCopy(await savedBytes())), model: of }
      document.copies.set(of, copy)
    }
    return copy
  }

  const stage = useLatestCallback(
    async (of: DocumentModelWire, batch: EditBatch) => {
      const document = open.current
      if (!document) throw new Error('No document is open.')
      const next = await editWorkingCopy(await copyOf(document, of), batch)
      document.copies.set(next.model, next)
      return next.model
    },
  )

  const clean = useLatestCallback(
    async (of: DocumentModelWire, batch: EditBatch) => {
      const document = open.current
      if (!document) throw new Error('No document is open.')
      return cleanCopy((await copyOf(document, of)).bytes, batch)
    },
  )

  const show = useLatestCallback((next: DocumentModelWire) => {
    const document = open.current
    const copy = document?.copies.get(next)
    setShown(
      document && copy && next !== document.saved
        ? { saved: document.saved, copy }
        : null,
    )
  })

  const refreshCitations = useLatestCallback(
    async (pending: readonly DocumentEditOperation[]) => {
      const cites =
        model &&
        (documentCitations(model).length > 0 || tablesIn(model).length > 0)
      if (!cites || pending.length === 0) return []
      let next = await stage(model, pending)
      const updates = citationUpdates(next)
      if (updates.length > 0) next = await stage(next, updates)
      const { batches } = await refreshCitationTables(next, stage)
      return updates.length > 0 ? [updates, ...batches] : batches
    },
  )

  const imageUrls = useImageUrls(model, () =>
    current ? Promise.resolve(current.bytes) : savedBytes(),
  )

  return {
    model,
    batches: current?.batches ?? NO_BATCHES,
    stage,
    clean,
    show,
    refreshCitations,
    imageUrls,
  }
}

type LoadedImage = { bytes: Uint8Array; url: string }

const sameBytes = (left: Uint8Array, right: Uint8Array) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index])

/** Pictures keep their address while they stay the same, so they don't flash. */
function useImageUrls(
  model: DocumentModelWire | undefined,
  readBytes: () => Promise<Uint8Array>,
) {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const loaded = useRef(new Map<string, LoadedImage>())
  const read = useLatestCallback(readBytes)

  useEffect(() => {
    let current = true
    const load = async () => {
      const hasPictures = model?.relationships.some((item) =>
        item.type.endsWith('/image'),
      )
      const parts = hasPictures
        ? await readPackageImageParts(await read())
        : new Map<string, { bytes: Uint8Array; contentType: string }>()
      if (!current) return
      const next = new Map<string, LoadedImage>()
      for (const [name, { bytes, contentType }] of parts) {
        const known = loaded.current.get(name)
        next.set(
          name,
          known && sameBytes(known.bytes, bytes)
            ? known
            : {
                bytes,
                url: URL.createObjectURL(
                  new Blob([bytes.slice().buffer], { type: contentType }),
                ),
              },
        )
      }
      for (const [name, image] of loaded.current) {
        if (next.get(name) !== image) URL.revokeObjectURL(image.url)
      }
      if (next.size === 0 && loaded.current.size === 0) return
      loaded.current = next
      setUrls(
        Object.fromEntries([...next].map(([name, { url }]) => [name, url])),
      )
    }
    // A picture that can't be read is shown as a labelled space.
    load().catch(() => undefined)
    return () => {
      current = false
    }
  }, [model, read])

  useEffect(
    () => () => {
      for (const { url } of loaded.current.values()) URL.revokeObjectURL(url)
      loaded.current = new Map()
    },
    [],
  )
  return urls
}
