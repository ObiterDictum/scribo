import type { DocumentModelWire, DocumentStoryWire } from '@scribo/contracts'
import { documentListMarkers } from '@scribo/core'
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
