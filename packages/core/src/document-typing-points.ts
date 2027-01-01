import {
  parseTypingPoint,
  typingPointId,
  type DocumentChangeWire,
  type DocumentModelWire,
  type DocumentParagraphWire,
  type DocumentTextRunWire,
} from '@scribo/contracts'
import { paragraphChanges } from './document-inline-index'

/** Part of a tracked insertion with words drafted inside it. */
export type DividedChange = DocumentChangeWire & {
  /** Where in the insertion this part starts. */
  from?: number
}

/** Whether a tracked change holds words that can have others typed in them. */
export function isInsertedText(change: DocumentChangeWire) {
  return (
    change.inlinePosition !== null &&
    (change.elementName === 'ins' || change.elementName === 'moveTo')
  )
}

const pointed = new WeakMap<
  DocumentModelWire,
  { key: string; model: DocumentModelWire }
>()
const stored = new WeakMap<DocumentModelWire, DocumentModelWire>()

/**
 * The document with an empty run at every typing point drafted in it, so words
 * typed beside or inside a tracked insertion are drafted as in any other run.
 */
export function withTypingPoints(
  model: DocumentModelWire,
  drafts: Readonly<Record<string, string>>,
): DocumentModelWire {
  const ids = Object.keys(drafts).filter((id) => id.includes('@'))
  if (ids.length === 0) return model
  const key = ids.sort().join()
  const known = pointed.get(model)
  if (known?.key === key) return known.model
  const runs = new Set(
    model.stories.flatMap((story) =>
      story.paragraphs.flatMap((paragraph) =>
        paragraph.runs.map(({ id }) => id),
      ),
    ),
  )
  const source = stored.get(model) ?? model
  const next = ids.every((id) => runs.has(id))
    ? model
    : addTypingPoints(source, ids)
  pointed.set(model, { key, model: next })
  if (next !== source) stored.set(next, source)
  return next
}

function addTypingPoints(model: DocumentModelWire, ids: readonly string[]) {
  const offsets = new Map<string, number[]>()
  for (const id of ids) {
    const point = parseTypingPoint(id)
    if (!point) continue
    offsets.set(point.changeId, [
      ...(offsets.get(point.changeId) ?? []),
      point.offset,
    ])
  }
  const added = new Map<DocumentChangeWire, DividedChange[]>()
  const stories = model.stories.map((story) => {
    const paragraphs = story.paragraphs.map((paragraph) => {
      const changes = paragraphChanges(paragraph, model.changes, story.partName)
      if (!changes.some(({ id }) => offsets.has(id))) return paragraph
      const runs = paragraph.runs.filter(({ id }) => !parseTypingPoint(id))
      const next: DocumentTextRunWire[] = []
      for (const run of [...runs, undefined]) {
        const here = changes.filter((change) => {
          const before = change.inlinePosition?.beforeRunId ?? null
          const known = runs.some(({ id }) => id === before)
          return (
            change.inlinePosition !== null && (run ? before === run.id : !known)
          )
        })
        next.push(...divide(here, offsets, run?.id ?? null, added))
        if (run) next.push(run)
      }
      return { ...paragraph, runs: next }
    })
    return paragraphs.some((item, index) => item !== story.paragraphs[index])
      ? { ...story, paragraphs }
      : story
  })
  return {
    ...model,
    stories,
    changes: model.changes.flatMap((change) => added.get(change) ?? [change]),
  }
}

/** Puts typing points among the changes that lie between two runs. */
function divide(
  changes: readonly DocumentChangeWire[],
  offsets: ReadonlyMap<string, readonly number[]>,
  beforeRunId: string | null,
  added: Map<DocumentChangeWire, DividedChange[]>,
): DocumentTextRunWire[] {
  const runs: DocumentTextRunWire[] = []
  const waiting: DividedChange[] = []
  const place = (id: string | null) => {
    for (const part of waiting.splice(0))
      if (part.inlinePosition)
        part.inlinePosition = { ...part.inlinePosition, beforeRunId: id }
  }
  for (const change of changes) {
    const { length } = change.text
    const at = [...(offsets.get(change.id) ?? [])]
      .filter((offset) =>
        isInsertedText(change)
          ? offset <= length
          : offset === 0 || offset === length,
      )
      .sort((a, b) => a - b)
    const parts: DividedChange[] = []
    let from = 0
    const upTo = (to: number) => {
      if (to === from && length > 0) return
      const part = to - from === length ? { ...change } : cut(change, from, to)
      parts.push(part)
      waiting.push(part)
      from = to
    }
    for (const offset of at) {
      upTo(offset)
      const id = typingPointId({ changeId: change.id, offset })
      place(id)
      runs.push({ id, text: '', preservedXmlFragments: [] })
    }
    if (from < length || parts.length === 0) upTo(length)
    added.set(change, parts)
  }
  place(beforeRunId)
  return runs
}

function cut(
  change: DocumentChangeWire,
  from: number,
  to: number,
): DividedChange {
  let start = 0
  const segments = change.inlinePosition?.segments?.flatMap((segment) => {
    const text = segment.text.slice(
      Math.max(0, from - start),
      Math.max(0, to - start),
    )
    start += segment.text.length
    return text ? [{ ...segment, text }] : []
  })
  return {
    ...change,
    text: change.text.slice(from, to),
    inlinePosition: change.inlinePosition && {
      ...change.inlinePosition,
      ...(segments ? { segments } : {}),
    },
    from,
  }
}

/** The typing point after everything a paragraph holds, if it ends in one. */
export function pointAtParagraphEnd(
  model: DocumentModelWire,
  paragraph: DocumentParagraphWire,
  partName?: string,
) {
  const known = new Set(paragraph.runs.map(({ id }) => id))
  const after = paragraphChanges(paragraph, model.changes, partName).filter(
    ({ inlinePosition }) =>
      inlinePosition !== null && !known.has(inlinePosition.beforeRunId ?? ''),
  )
  const last =
    after.filter(isInsertedText).at(-1) ??
    (known.size === 0 ? after.at(-1) : undefined)
  return last && endPoint(last)
}

export function endPoint(change: DividedChange) {
  return typingPointId({
    changeId: change.id,
    offset: (change.from ?? 0) + change.text.length,
  })
}
