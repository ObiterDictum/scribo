/** A document's own file on this computer. */
export type LocalFile = {
  readonly handle: FileSystemFileHandle
  /** The version the file holds. */
  readonly versionId: string
  /** When the file was last changed, as far as Scribo knows. */
  readonly modified: number
}

type FilePermission = { readonly mode: 'readwrite' }

// Chromium browsers have these; the standard TypeScript library does not.
type FilePickers = {
  showOpenFilePicker?(options: object): Promise<FileSystemFileHandle[]>
  showSaveFilePicker?(options: object): Promise<FileSystemFileHandle>
}
type PermissionedHandle = FileSystemFileHandle & {
  queryPermission(descriptor: FilePermission): Promise<PermissionState>
  requestPermission(descriptor: FilePermission): Promise<PermissionState>
}

const PICKER = {
  id: 'scribo-documents',
  types: [
    {
      description: 'Word document',
      accept: {
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
          ['.docx'],
      },
    },
  ],
}
const STORE = 'files'

const pickers = () => window as unknown as FilePickers

/** Whether this browser lets a page save to a file the person chose. */
export function canUseLocalFiles() {
  return (
    typeof pickers().showOpenFilePicker === 'function' &&
    typeof pickers().showSaveFilePicker === 'function'
  )
}

async function unlessCancelled<T>(pick: () => Promise<T>): Promise<T | null> {
  try {
    return await pick()
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError')
      return null
    throw error
  }
}

export function chooseFileToOpen() {
  return unlessCancelled(async () => {
    const [handle] = (await pickers().showOpenFilePicker?.(PICKER)) ?? []
    return handle ?? null
  })
}

export function chooseFileToSave(title: string) {
  // Characters that Windows, macOS or Linux don't allow in a file name.
  const name = title.replace(/[\\/:*?"<>|…]+/gu, ' ').trim() || 'Document'
  return unlessCancelled(
    async () =>
      (await pickers().showSaveFilePicker?.({
        ...PICKER,
        suggestedName: `${name}.docx`,
      })) ?? null,
  )
}

/** Asks, if the browser needs to, to be allowed to change the file. */
export async function mayWrite(handle: FileSystemFileHandle) {
  const file = handle as PermissionedHandle
  const mode = { mode: 'readwrite' } as const
  return (
    (await file.queryPermission(mode)) === 'granted' ||
    (await file.requestPermission(mode)) === 'granted'
  )
}

/** Replaces what the file holds, all at once, and says when it was changed. */
export async function writeFile(handle: FileSystemFileHandle, content: Blob) {
  const stream = await handle.createWritable()
  try {
    await stream.write(content)
    await stream.close()
  } catch (error) {
    await stream.abort().catch(() => undefined)
    throw error
  }
  return (await handle.getFile()).lastModified
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

let database: Promise<IDBDatabase> | undefined

/** Browsers can keep hold of a file between visits only in IndexedDB. */
async function files(mode: IDBTransactionMode) {
  database ??= (() => {
    const opening = indexedDB.open('scribo', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE)
    return settled(opening)
  })()
  return (await database).transaction(STORE, mode).objectStore(STORE)
}

export async function fileOf(documentId: string): Promise<LocalFile | null> {
  const found: unknown = await settled(
    (await files('readonly')).get(documentId),
  )
  return (found as LocalFile | undefined) ?? null
}

/** The document a file belongs to, however the person came to open it again. */
export async function documentOf(handle: FileSystemFileHandle) {
  const store = await files('readonly')
  const [ids, links] = await Promise.all([
    settled(store.getAllKeys()),
    settled(store.getAll()) as Promise<LocalFile[]>,
  ])
  for (const [index, link] of links.entries()) {
    if (await link.handle.isSameEntry(handle)) {
      return { documentId: String(ids[index]), file: link }
    }
  }
  return null
}

/** A file belongs to one document, so any other document lets go of it. */
export async function rememberFile(documentId: string, file: LocalFile) {
  const previous = await documentOf(file.handle)
  const store = await files('readwrite')
  if (previous && previous.documentId !== documentId) {
    store.delete(previous.documentId)
  }
  await settled(store.put(file, documentId))
}

export async function forgetFile(documentId: string) {
  await settled((await files('readwrite')).delete(documentId))
}
