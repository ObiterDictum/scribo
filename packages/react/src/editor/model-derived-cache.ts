import type { DocumentModelWire, DocumentStoryWire } from '@scribo/contracts'
import {
  documentListMarkers,
  paragraphNeighborResolver,
  storyFlowParagraphIds,
  type ExtraRuns,
  modelWithPendingParagraphs,
  pendingParagraphDeletion,
  type LocalInsert,
  type PendingRedlines,
} from '@scribo/core'
import { paragraphStoryResolver } from '@scribo/core'
import { documentNoteNumbers, documentNotes } from '@scribo/core'

const noteNumbersCache = new WeakMap<
  DocumentModelWire,
  ReturnType<typeof documentNoteNumbers>
>()

export function cachedDocumentNoteNumbers(model: DocumentModelWire) {
  let cached = noteNumbersCache.get(model)
  if (!cached) {
    cached = documentNoteNumbers(model)
    noteNumbersCache.set(model, cached)
  }
  return cached
}

export interface ModelDerived {
  story: DocumentStoryWire | undefined
  listMarkers: ReturnType<typeof documentListMarkers>
  noteParagraphIds: Set<string>
  noteMarks: Map<string, { mark: string; kind: 'footnote' | 'endnote' }>
  storyOf: ReturnType<typeof paragraphStoryResolver>
}

const modelDerivedCache = new WeakMap<DocumentModelWire, ModelDerived>()

export function cachedModelDerived(model: DocumentModelWire): ModelDerived {
  let cached = modelDerivedCache.get(model)
  if (!cached) {
    const story = model.stories.find((item) => item.kind === 'document')
    const listMarkers = documentListMarkers(model)
    const notes = documentNotes(model)
    const noteParagraphIds = new Set(
      notes.flatMap((note) => note.paragraphs.map((paragraph) => paragraph.id)),
    )
    const noteMarks = new Map(
      notes.flatMap((note) => {
        const first = note.paragraphs[0]
        return first
          ? [[first.id, { mark: note.mark, kind: note.kind }] as const]
          : []
      }),
    )
    const storyOf = paragraphStoryResolver(model)
    cached = {
      story,
      listMarkers,
      noteParagraphIds,
      noteMarks,
      storyOf,
    }
    modelDerivedCache.set(model, cached)
  }
  return cached
}

type ListMarkerInput = [
  model: DocumentModelWire,
  inserts: readonly LocalInsert[],
  deletedParagraphIds: readonly string[],
  pendingRedlines: PendingRedlines | undefined,
]
let latestListMarkers:
  { input: ListMarkerInput; markers: ModelDerived['listMarkers'] } | undefined

/** List numbers with unsaved paragraphs counted; every page asks for the same. */
export function cachedListMarkers(
  ...input: ListMarkerInput
): ModelDerived['listMarkers'] {
  const [model, inserts, deletedParagraphIds, pendingRedlines] = input
  if (inserts.length === 0 && deletedParagraphIds.length === 0)
    return cachedModelDerived(model).listMarkers
  if (latestListMarkers?.input.every((item, index) => item === input[index]))
    return latestListMarkers.markers
  // A tracked deletion stays in the list until it is accepted.
  const removed = deletedParagraphIds.filter(
    (id) => !pendingParagraphDeletion(pendingRedlines, id),
  )
  const markers = documentListMarkers(
    modelWithPendingParagraphs(model, inserts, removed),
  )
  latestListMarkers = { input, markers }
  return markers
}

type FlowInput = [
  model: DocumentModelWire,
  extraRuns: ExtraRuns | undefined,
  inserts: LocalInsert[],
  deletedParagraphIds: string[],
]
type Flow = {
  order: string[]
  neighbors: ReturnType<typeof paragraphNeighborResolver>
}
let latestFlow: { input: FlowInput; flow: Flow } | undefined

/** The order paragraphs are read in; every page asks for the same one. */
export function cachedFlow(...input: FlowInput): Flow {
  if (latestFlow?.input.every((item, index) => item === input[index]))
    return latestFlow.flow
  const [model, extraRuns, inserts, deletedParagraphIds] = input
  const { story } = cachedModelDerived(model)
  const order = storyFlowParagraphIds(story, inserts, deletedParagraphIds)
  const neighbors = paragraphNeighborResolver({
    model,
    extraRuns,
    inserts,
    deletedParagraphIds,
    paragraphs: story?.paragraphs ?? [],
    order,
  })
  latestFlow = { input, flow: { order, neighbors } }
  return latestFlow.flow
}
