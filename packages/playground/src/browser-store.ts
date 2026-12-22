const STORES = ['files', 'drafts'] as const

export function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

let database: Promise<IDBDatabase> | undefined

/** What this browser remembers about documents, by document id. */
export async function browserStore(
  name: (typeof STORES)[number],
  mode: IDBTransactionMode,
) {
  database ??= (async () => {
    const opening = indexedDB.open('scribo', 2)
    opening.onupgradeneeded = () => {
      for (const store of STORES) {
        if (!opening.result.objectStoreNames.contains(store)) {
          opening.result.createObjectStore(store)
        }
      }
    }
    const opened = await settled(opening)
    // Otherwise a tab left open would hold up a newer Scribo in another.
    opened.onversionchange = () => {
      opened.close()
      database = undefined
    }
    return opened
  })().catch((error: unknown) => {
    database = undefined
    throw error
  })
  return (await database).transaction(name, mode).objectStore(name)
}
