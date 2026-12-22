import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import type { DocumentVersionSnapshot } from '@scribo/core'
import {
  createInMemoryDraftStore,
  createInMemoryMilestoneStore,
  type DraftStore,
  type Milestone,
  type MilestoneStore,
  type SeparateDraft,
} from '@scribo/tracker'

export type DocumentInfo = {
  readonly title: string
  readonly downloadName: string
}

type DocumentHistory = {
  readonly documentId: string
  readonly versions: readonly DocumentVersionSnapshot[]
}

export type Library = {
  readonly documents: ReadonlyMap<string, DocumentInfo>
  readonly history: readonly DocumentHistory[]
  readonly milestones: MilestoneStore
  readonly drafts: DraftStore
  saveVersion(documentId: string, version: DocumentVersionSnapshot): void
  describe(documentId: string, info: DocumentInfo): void
  /** Forgets a document and every version of it. */
  remove(documentId: string): void
}

const DOCUMENT_ID = /^doc_[0-9a-f-]+$/u
const VERSION_FILE = /^(\d+)\.json$/u

/** Written beside the real file first, so a crash can't leave half of one. */
function writeWhole(path: string, content: string | Uint8Array) {
  const draft = `${path}.part`
  writeFileSync(draft, content, { mode: 0o600 })
  renameSync(draft, path)
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

/**
 * The documents on this computer. Each has a folder holding its name
 * (`document.json`), its milestones, what it is a draft of (`draft.json`) and,
 * for every version, a numbered .docx with a .json beside it saying who saved
 * it and when.
 */
export function createLibrary(folder?: string): Library {
  const documents = new Map<string, DocumentInfo>()
  const history: DocumentHistory[] = []
  const milestones = new Map<string, Milestone[]>()
  const drafts = new Map<string, SeparateDraft>()
  const versionCounts = new Map<string, number>()

  function load(root: string, documentId: string) {
    const home = join(root, documentId)
    const info = readJson<DocumentInfo>(join(home, 'document.json'))
    const numbers = readdirSync(home)
      .map((name) => Number(VERSION_FILE.exec(name)?.[1]))
      .filter((number) => Number.isInteger(number))
      .sort((left, right) => left - right)
    if (numbers.length === 0) throw new Error('It has no versions.')
    if (numbers.at(-1) !== numbers.length) {
      throw new Error('One of its versions is missing.')
    }
    const versions = numbers.map((number) => ({
      meta: readJson<DocumentVersionSnapshot['meta']>(
        join(home, `${String(number)}.json`),
      ),
      bytes: new Uint8Array(readFileSync(join(home, `${String(number)}.docx`))),
    }))
    const marked = join(home, 'milestones.json')
    const loaded = existsSync(marked) ? readJson<Milestone[]>(marked) : []
    const started = join(home, 'draft.json')
    const draft = existsSync(started)
      ? readJson<SeparateDraft>(started)
      : undefined
    documents.set(documentId, info)
    if (draft) drafts.set(documentId, draft)
    history.push({ documentId, versions })
    versionCounts.set(documentId, versions.length)
    milestones.set(documentId, loaded)
  }

  if (folder !== undefined) {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    for (const name of readdirSync(folder)) {
      if (!DOCUMENT_ID.test(name)) continue
      try {
        load(folder, name)
      } catch (error) {
        // Left where it is, so that nothing recoverable is lost.
        console.warn(`Could not open ${join(folder, name)}:`, error)
      }
    }
  }

  const memory = createInMemoryMilestoneStore()
  const memoryDrafts = createInMemoryDraftStore()

  return {
    documents,
    history,

    milestones:
      folder === undefined
        ? memory
        : {
            async listMilestones(documentId) {
              return structuredClone(milestones.get(documentId) ?? [])
            },
            async addMilestone(milestone) {
              const { documentId } = milestone
              const next = [
                ...(milestones.get(documentId) ?? []),
                structuredClone(milestone),
              ]
              writeWhole(
                join(folder, documentId, 'milestones.json'),
                JSON.stringify(next),
              )
              milestones.set(documentId, next)
              return structuredClone(milestone)
            },
          },

    drafts:
      folder === undefined
        ? memoryDrafts
        : {
            async loadDraft(draftId) {
              return structuredClone(drafts.get(draftId) ?? null)
            },
            async listDrafts(documentId) {
              return structuredClone(
                [...drafts.values()].filter(
                  (draft) => draft.documentId === documentId,
                ),
              )
            },
            async saveDraft(draft) {
              writeWhole(
                join(folder, draft.draftId, 'draft.json'),
                JSON.stringify(draft),
              )
              drafts.set(draft.draftId, structuredClone(draft))
            },
          },

    saveVersion(documentId, { meta, bytes }) {
      if (folder === undefined) return
      const number = (versionCounts.get(documentId) ?? 0) + 1
      const home = join(folder, documentId)
      mkdirSync(home, { recursive: true, mode: 0o700 })
      const path = join(home, String(number))
      if (existsSync(`${path}.json`)) {
        throw new Error('Another copy of Scribo has saved this document.')
      }
      writeWhole(`${path}.docx`, bytes)
      writeWhole(`${path}.json`, JSON.stringify(meta))
      versionCounts.set(documentId, number)
    },

    describe(documentId, info) {
      if (folder !== undefined) {
        writeWhole(
          join(folder, documentId, 'document.json'),
          JSON.stringify(info),
        )
      }
      documents.set(documentId, info)
    },

    remove(documentId) {
      if (folder !== undefined) {
        rmSync(join(folder, documentId), { recursive: true, force: true })
      }
      documents.delete(documentId)
      milestones.delete(documentId)
      drafts.delete(documentId)
      versionCounts.delete(documentId)
    },
  }
}
