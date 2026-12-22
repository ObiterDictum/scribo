import type {
  DocumentModelWire,
  DocumentParagraphWire,
  DocumentStoryWire,
  DocumentTextRunWire,
} from '@scribo/contracts'
import {
  documentStory,
  editableParagraphs,
  editableStoryOf,
  runsText,
} from './document-model-text'
import { drawingFloat, paragraphAnchorXml } from './document-page-floats'
import { storyBlocks } from './document-page-tables'

export type LocalInsert = {
  clientId: string
  afterParagraphId: string
  beforeParagraphId?: string
  text: string
  runs?: DocumentTextRunWire[]
  /** Pending paragraph formatting, for display only. */
  painted?: Pick<DocumentParagraphWire, 'styleId' | 'preservedXmlFragments'>
}

export function insertPlainText(insert: LocalInsert): string {
  if (insert.runs && insert.runs.length > 0) {
    const joined = runsText(insert.runs)
    return joined.length > 0 ? joined : insert.text
  }
  return insert.text
}

export function insertRuns(insert: LocalInsert): DocumentTextRunWire[] {
  if (insert.runs && insert.runs.length > 0) {
    const joined = runsText(insert.runs)
    if (joined.length > 0 || !insert.text) return insert.runs
    return [{ ...insert.runs[0], text: insert.text }]
  }
  return [
    {
      id: insert.clientId,
      text: insert.text,
      preservedXmlFragments: [],
    },
  ]
}

const insertParagraphs = new WeakMap<LocalInsert, DocumentParagraphWire>()

/**
 * A new paragraph as the document shows it. The same insert always gives the
 * same paragraph, so text that has not changed is not measured or drawn again.
 */
export function insertParagraphWire(
  insert: LocalInsert,
): DocumentParagraphWire {
  const known = insertParagraphs.get(insert)
  if (known) return known
  const paragraph: DocumentParagraphWire = {
    id: insert.clientId,
    preservedXmlFragments: [],
    ...insert.painted,
    runs: insertRuns(insert),
  }
  insertParagraphs.set(insert, paragraph)
  return paragraph
}

export function removeInsert(
  inserts: LocalInsert[],
  clientId: string,
): { inserts: LocalInsert[]; selectId: string } | undefined {
  const removed = inserts.find((item) => item.clientId === clientId)
  if (!removed) return undefined
  return {
    inserts: inserts
      .filter((item) => item.clientId !== clientId)
      .map((item) => {
        if (item.afterParagraphId === clientId) {
          return { ...item, afterParagraphId: removed.afterParagraphId }
        }
        if (item.beforeParagraphId === clientId) {
          return { ...item, beforeParagraphId: removed.afterParagraphId }
        }
        return item
      }),
    selectId: removed.afterParagraphId,
  }
}

const noOmitHosts: ReadonlySet<string> = new Set()

export function flowIds(
  hostIds: readonly string[],
  inserts: readonly LocalInsert[],
  omitHosts: ReadonlySet<string> = noOmitHosts,
): string[] {
  const byAfter = new Map<string, LocalInsert[]>()
  const byBefore = new Map<string, LocalInsert[]>()
  for (const insert of inserts) {
    if (insert.beforeParagraphId) {
      const list = byBefore.get(insert.beforeParagraphId) ?? []
      list.push(insert)
      byBefore.set(insert.beforeParagraphId, list)
    } else {
      const list = byAfter.get(insert.afterParagraphId) ?? []
      list.push(insert)
      byAfter.set(insert.afterParagraphId, list)
    }
  }
  const ids: string[] = []
  // New paragraphs chain one after another, too many deep for recursion.
  const appendInserts = (id: string) => {
    const waiting = [...(byAfter.get(id) ?? [])].reverse()
    for (let next = waiting.pop(); next; next = waiting.pop()) {
      ids.push(next.clientId)
      waiting.push(...[...(byAfter.get(next.clientId) ?? [])].reverse())
    }
  }
  for (const id of hostIds) {
    for (const insert of byBefore.get(id) ?? []) {
      ids.push(insert.clientId)
      appendInserts(insert.clientId)
    }
    if (!omitHosts.has(id)) ids.push(id)
    appendInserts(id)
  }
  return ids
}

export function flowParagraphIds(
  model: DocumentModelWire,
  inserts: readonly LocalInsert[],
  deletedParagraphIds: readonly string[],
): string[] {
  return flowIds(
    (documentStory(model)?.paragraphs ?? []).map((paragraph) => paragraph.id),
    inserts,
    new Set(deletedParagraphIds),
  )
}

export function storyFlowParagraphIds(
  story: { paragraphs: readonly { id: string }[] } | undefined,
  inserts: readonly LocalInsert[],
  deletedParagraphIds: readonly string[],
): string[] {
  return flowIds(
    (story?.paragraphs ?? []).map((paragraph) => paragraph.id),
    inserts,
    new Set(deletedParagraphIds),
  )
}

export function resolveInsertAnchor(
  insert: LocalInsert,
  insertById: ReadonlyMap<string, LocalInsert>,
  realIds: ReadonlySet<string>,
): string {
  return insertAnchorResolver(insertById, realIds)(insert)
}

/**
 * Finds the saved paragraph each of many inserts hangs from. New paragraphs
 * chain from one to the next, so what one insert finds serves those after it.
 */
export function insertAnchorResolver(
  insertById: ReadonlyMap<string, LocalInsert>,
  realIds: ReadonlySet<string>,
): (insert: LocalInsert) => string {
  const known = new Map<string, string>()
  return (insert) => {
    const start = insert.beforeParagraphId ?? insert.afterParagraphId
    let id = start
    const seen = new Set<string>()
    while (!realIds.has(id)) {
      const found = known.get(id)
      if (found !== undefined) {
        id = found
        break
      }
      if (seen.has(id)) return start
      seen.add(id)
      const parent = insertById.get(id)
      if (!parent) return start
      id = parent.beforeParagraphId ?? parent.afterParagraphId
    }
    for (const visited of seen) known.set(visited, id)
    return id
  }
}

export function storyBodyParagraphIds(story: DocumentStoryWire): Set<string> {
  const hosted = new Set<string>()
  for (const paragraph of story.paragraphs) {
    for (const xml of paragraphAnchorXml(paragraph)) {
      const spec = drawingFloat(xml, paragraph.id)
      if (!spec) continue
      for (const id of spec.textBoxParaIds) hosted.add(id)
    }
  }
  const body = new Set<string>()
  for (const block of storyBlocks(story)) {
    if (block.type !== 'paragraph') continue
    if (hosted.has(block.paragraph.id)) continue
    body.add(block.paragraph.id)
  }
  return body
}

export function editingStoryOfFlowId(
  model: DocumentModelWire,
  inserts: readonly LocalInsert[],
  id: string,
): DocumentStoryWire | undefined {
  const insert = inserts.find((item) => item.clientId === id)
  if (!insert) return editableStoryOf(model, id)
  const insertById = new Map(inserts.map((item) => [item.clientId, item]))
  const realIds = new Set(
    editableParagraphs(model).map((paragraph) => paragraph.id),
  )
  return editableStoryOf(
    model,
    resolveInsertAnchor(insert, insertById, realIds),
  )
}

export function storyFlowOrder(
  model: DocumentModelWire,
  inserts: readonly LocalInsert[],
  deletedParagraphIds: readonly string[],
  paragraphId: string,
): string[] {
  return storyFlowParagraphIds(
    editingStoryOfFlowId(model, inserts, paragraphId) ?? documentStory(model),
    inserts,
    deletedParagraphIds,
  )
}

/**
 * Finds a paragraph again after a save. Some ids are only positions, so the
 * same id can name another paragraph once one is added above it; place in the
 * document decides while the save kept every paragraph. When it did not (a
 * tracked deletion stays in the document), ids are the best guide left.
 */
export function savedParagraphId(
  paragraphId: string,
  before: readonly string[],
  after: readonly string[],
): string | undefined {
  const index = before.indexOf(paragraphId)
  if (index !== -1 && before.length === after.length) return after[index]
  if (after.includes(paragraphId)) return paragraphId
  if (index === -1) return undefined
  for (let step = 1; step <= index; step += 1) {
    const anchor = after.indexOf(before[index - step] ?? '')
    if (anchor !== -1) return after[anchor + step]
  }
  return after[index]
}
