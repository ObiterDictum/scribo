import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import {
  TrackerRefusalError,
  type DocumentHistory,
  type DocumentLibrary,
  type Milestone,
  type SeparateDraft,
  type VersionMeta,
} from 'stet'

const DOCUMENT_ID = /^doc_[0-9a-f-]+$/u
const VERSION_FILE = /^(\d+)\.json$/u
const BROUGHT_OVER = 'moved-to-stet.json'

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

function readHistory(home: string, documentId: string): DocumentHistory {
  const numbers = readdirSync(home)
    .map((name) => Number(VERSION_FILE.exec(name)?.[1]))
    .filter((number) => Number.isInteger(number))
    .sort((left, right) => left - right)
  if (numbers.at(-1) !== numbers.length) {
    throw new Error('One of its versions is missing.')
  }
  const optional = <T>(name: string): T | null =>
    existsSync(join(home, name)) ? readJson<T>(join(home, name)) : null
  return {
    documentId,
    title: readJson<{ title: string }>(join(home, 'document.json')).title,
    fileExtension: 'docx',
    versions: numbers.map((number) => ({
      meta: readJson<VersionMeta>(join(home, `${String(number)}.json`)),
      bytes: new Uint8Array(readFileSync(join(home, `${String(number)}.docx`))),
    })),
    milestones: optional<Milestone[]>('milestones.json') ?? [],
    draftOf: optional<SeparateDraft>('draft.json'),
  }
}

/**
 * Scribo used to keep documents in a folder of its own. This copies them to
 * the library, once, and leaves that folder as it was apart from a note of what
 * was copied. What cannot be copied is tried again the next time.
 */
export async function bringOverOldDocuments(
  folder: string,
  library: DocumentLibrary,
): Promise<number> {
  if (!existsSync(folder)) return 0
  const note = join(folder, BROUGHT_OVER)
  const done = new Set(existsSync(note) ? readJson<string[]>(note) : [])
  let count = 0
  for (const name of readdirSync(folder)) {
    if (!DOCUMENT_ID.test(name) || done.has(name)) continue
    try {
      await library.addHistory(readHistory(join(folder, name), name))
      count += 1
    } catch (error) {
      const isThere =
        error instanceof TrackerRefusalError && error.code === 'document_exists'
      if (!isThere) {
        console.warn(`Could not bring over ${join(folder, name)}:`, error)
        continue
      }
    }
    // Noted one by one, so that one removed later does not come back.
    done.add(name)
    writeFileSync(`${note}.part`, JSON.stringify([...done]), { mode: 0o600 })
    renameSync(`${note}.part`, note)
  }
  return count
}

/** Whether the library has every version that is in the old folder. */
async function isInLibrary(
  old: DocumentHistory,
  { store }: DocumentLibrary,
): Promise<boolean> {
  for (const { meta, bytes } of old.versions) {
    const kept = await store
      .loadVersion(old.documentId, meta.versionId)
      .catch(() => null)
    if (!kept || !Buffer.from(kept.bytes).equals(bytes)) return false
  }
  return old.versions.length > 0
}

export function oldDocumentsIn(folder: string): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder).filter((name) => DOCUMENT_ID.test(name))
}

/**
 * Deletes the old copies of documents that the library has in full, and says how
 * many are left.
 */
export async function deleteOldDocuments(
  folder: string,
  library: DocumentLibrary,
): Promise<number> {
  for (const name of oldDocumentsIn(folder)) {
    const home = join(folder, name)
    try {
      if (await isInLibrary(readHistory(home, name), library)) {
        rmSync(home, { recursive: true })
      }
    } catch (error) {
      console.warn(`Could not delete ${home}:`, error)
    }
  }
  return oldDocumentsIn(folder).length
}
