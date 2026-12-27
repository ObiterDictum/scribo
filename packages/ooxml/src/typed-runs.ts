import {
  parseTypingPoint,
  type DocumentEditOperation,
  type DocumentTextRunWire,
} from '@scribo/contracts'

import type { LineageRecorder } from './document-lineage'
import type { OoxmlDocument, SourcePart } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { reparseDocument } from './parse'
import { parseXmlElements, setOverlayReplacement } from './parts/overlay'
import { openTypingPoint, type OpenedPoint } from './typing-points'

const FIELD_OPENING =
  /<w:instrText\b|<w:fldChar\b[^>]*\bw:fldCharType="(?:begin|separate)"/u
const isProperties = (fragment: string) => /^<w:rPr\b/u.test(fragment)

/** Holds a note number, picture, break or the like, and no words. */
export function isObjectRun(run: DocumentTextRunWire) {
  return (
    run.text === '' &&
    run.preservedXmlFragments.some((fragment) => !isProperties(fragment)) &&
    !FIELD_OPENING.test(run.preservedXmlFragments.join(''))
  )
}

/** The formatting for words typed after a run that holds none. */
export function typingPropertiesAfter(
  runs: readonly DocumentTextRunWire[],
  index: number,
): string[] {
  let fields = 0
  for (const run of runs.slice(0, index + 1).reverse()) {
    const xml = run.preservedXmlFragments.join('')
    if (/w:fldCharType="end"/u.test(xml)) fields += 1
    if (/w:fldCharType="begin"/u.test(xml)) fields -= 1
    if (fields > 0 || run.text === '') continue
    return run.preservedXmlFragments
      .filter(isProperties)
      .map((fragment) =>
        fragment.replace(/<w:rStyle\b[^>]*w:val="Hyperlink"[^>]*\/>/u, ''),
      )
  }
  return []
}

/**
 * Words typed where a run has nowhere to put them, such as after a note number
 * or beside a tracked insertion, need a run of their own. Adds those runs and points the edits at them.
 */
export function openTypedRuns(
  document: OoxmlDocument,
  operations: readonly DocumentEditOperation[],
  lineage?: LineageRecorder,
): readonly DocumentEditOperation[] {
  const typed = new Set(
    operations.flatMap((operation) =>
      operation.type === 'replace_run_text' && operation.text
        ? [operation.runId]
        : [],
    ),
  )
  const opened = new Set<string>()
  for (const paragraph of document.paragraphAnchors.values()) {
    paragraph.runs.forEach((run, index) => {
      const { id, preservedXmlFragments } = run.wire
      if (
        !typed.has(id) ||
        run.textRanges.length > 0 ||
        run.textBreaks.length > 0 ||
        run.textTabs.length > 0 ||
        FIELD_OPENING.test(preservedXmlFragments.join(''))
      )
        return
      const part = requireEditablePart(document, paragraph.partName)
      const properties = isObjectRun(run.wire)
        ? typingPropertiesAfter(
            paragraph.runs.map((item) => item.wire),
            index,
          )
        : preservedXmlFragments.filter(isProperties)
      setOverlayReplacement(part.overlay, `${id}:typed-run`, {
        start: run.runRange.end,
        end: run.runRange.end,
        value: `<w:r>${properties.join('')}<w:t></w:t></w:r>`,
      })
      part.dirty = true
      opened.add(id)
    })
  }
  const points = openTypingPoints(document, typed)
  if (opened.size === 0 && points.length === 0) return operations

  const before = document.model.stories.flatMap((story) =>
    story.paragraphs.flatMap((paragraph) => {
      const here = points.filter((point) => point.paragraphId === paragraph.id)
      const idsBefore = (runId: string | null) =>
        here
          .filter((point) => point.beforeRunId === runId)
          .map((point) => point.id)
      return [
        ...paragraph.runs.flatMap((run) => [...idsBefore(run.id), run.id]),
        ...idsBefore(null),
      ]
    }),
  )
  reparseDocument(document)
  const after = storyRuns(document)
  const moved = new Map<string, string>()
  let next = 0
  for (const id of before) {
    for (const run of after.slice(next, next + (opened.has(id) ? 2 : 1))) {
      moved.set(id, run.id)
      lineage?.runOrigins.set(run, [
        { fromRunId: id, fromOffset: 0, toOffset: run.text.length },
      ])
      next += 1
    }
  }
  return operations.map((operation) =>
    'runId' in operation && operation.runId !== undefined
      ? { ...operation, runId: moved.get(operation.runId) ?? operation.runId }
      : operation,
  )
}

function openTypingPoints(document: OoxmlDocument, typed: ReadonlySet<string>) {
  const parsed = new Map<SourcePart, ReturnType<typeof parseXmlElements>>()
  const elementsOf = (part: SourcePart) => {
    const elements =
      parsed.get(part) ?? parseXmlElements(part.overlay?.source ?? '')
    parsed.set(part, elements)
    return elements
  }
  const points: OpenedPoint[] = []
  for (const id of typed) {
    const point = parseTypingPoint(id)
    if (point) points.push(openTypingPoint(document, id, point, elementsOf))
  }
  points.sort((left, right) => left.position - right.position)
  for (const { id, partName, position, value, textOpening } of points) {
    const part = requireEditablePart(document, partName)
    if (textOpening)
      setOverlayReplacement(
        part.overlay,
        `text-space:${String(textOpening.start)}`,
        textOpening,
      )
    setOverlayReplacement(part.overlay, `${id}:typed-run`, {
      start: position,
      end: position,
      value,
    })
    part.dirty = true
  }
  return points
}

function storyRuns(document: OoxmlDocument) {
  return document.model.stories.flatMap((story) =>
    story.paragraphs.flatMap((paragraph) => paragraph.runs),
  )
}
