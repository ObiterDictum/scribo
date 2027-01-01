import type {
  DocumentModelWire,
  DocumentParagraphWire,
  DocumentTextRunWire,
} from '@scribo/contracts'
import { movedOffset } from './document-comments'
import {
  runPropertiesFromFragments,
  sameRunProperties,
  type RunEditProperties,
} from './document-edit-operations'
import { emphasisProperties } from './document-format-edits'
import type { FormatDrafts, PendingEmphasis } from './document-format-types'
import { inlineChanges, type InlineProjection } from './document-inline-changes'
import { withTypingPoints } from './document-typing-points'
import {
  heldByChanges,
  paragraphPartName,
  revisionOnlyParagraph,
  storedParagraphChanges,
} from './document-inline-index'
import {
  editableStories,
  effectiveParagraph,
  runsText,
  textDiff,
  type TextDiff,
} from './document-model-text'
import { flowIds, insertRuns, type LocalInsert } from './document-story-flow'
import {
  applyReplaceRange,
  blockRuns,
  emptyEditorState,
  type EditorState,
} from './document-word-edits'
import { writeRuns } from './document-write-runs'

/** Typing and formatting not saved yet. Plain data, so a host can store it. */
export type EditorDraft = {
  readonly editor: EditorState
  readonly format: FormatDrafts
}

type Runs = readonly DocumentTextRunWire[]
type Flow = { ids: string[]; runs: Map<string, Runs> }

/**
 * Carries on editing after a save. `draft` and `saved` are both edits to
 * `from`; `to` is the document that saving `saved` gave. The result is what
 * `draft` has and `saved` had not, as edits to `to`, so nothing typed during
 * the save is lost or added twice. Ids are not relied on: a save can give any
 * paragraph a new one.
 *
 * Returns undefined when part of it has no certain place in `to`. Keep `draft`
 * then, with `from`, and let the person decide.
 */
export function rebaseDraft(
  from: DocumentModelWire,
  saved: EditorDraft,
  draft: EditorDraft,
  to: DocumentModelWire,
): EditorDraft | undefined {
  from = withTypingPoints(from, {
    ...saved.editor.drafts,
    ...draft.editor.drafts,
  })
  const toStories = new Map(
    editableStories(to).map((story) => [story.partName, story]),
  )
  const originals = new Map<string, DocumentParagraphWire>()
  const places = new Map<string, string>()
  const targets = new Map<string, DocumentParagraphWire>()
  const sent = new Map<string, Runs>()
  const live = new Map<string, Runs>()
  const orders: { live: string[]; to: string[] }[] = []
  for (const story of editableStories(from)) {
    for (const paragraph of story.paragraphs)
      originals.set(paragraph.id, paragraph)
    const before = storyFlow(story.paragraphs, saved.editor)
    const now = storyFlow(story.paragraphs, draft.editor)
    const after = toStories.get(story.partName)?.paragraphs ?? []
    const kept = storyFlow(story.paragraphs, {
      ...saved.editor,
      deletedParagraphIds: [],
    })
    for (const [id, target] of placesAfterSave(before, kept.ids, after))
      places.set(id, target)
    for (const paragraph of after) targets.set(paragraph.id, paragraph)
    for (const [id, runs] of before.runs) sent.set(id, runs)
    for (const [id, runs] of now.runs) live.set(id, runs)
    orders.push({ live: now.ids, to: after.map(({ id }) => id) })
  }

  const drafted = new Map(
    draft.editor.inserts.map((insert) => [insert.clientId, insert]),
  )
  // A paragraph put back is a new one, and its old id may be in use again.
  const restoredId = (id: string) => (originals.has(id) ? `${id}~restored` : id)
  const placeOf = (id: string | undefined) =>
    id === undefined
      ? undefined
      : sent.has(id)
        ? places.get(id)
        : live.has(id)
          ? restoredId(id)
          : undefined
  let editor: EditorState = emptyEditorState()

  for (const order of orders) {
    for (const [index, id] of order.live.entries()) {
      if (sent.has(id)) continue
      const insert =
        drafted.get(id) ?? restoredParagraph(originals.get(id), live.get(id))
      if (!insert) return undefined
      const above = index > 0 ? order.live[index - 1] : undefined
      const before =
        placeOf(insert.beforeParagraphId) ??
        (above === undefined
          ? (placeOf(order.live.find((item) => sent.has(item))) ?? order.to[0])
          : undefined)
      const anchor = before ?? placeOf(above)
      if (!anchor) return undefined
      editor.inserts.push({
        ...insert,
        clientId: restoredId(id),
        afterParagraphId: anchor,
        beforeParagraphId: before,
      })
    }
  }
  for (const id of sent.keys()) {
    if (live.has(id)) continue
    const target = targets.get(places.get(id) ?? '')
    if (!target || heldByChanges(to, target)) return undefined
    editor.deletedParagraphIds.push(target.id)
  }

  const emphasis: PendingEmphasis[] = []
  /** Turns a range of a paragraph as drafted into one of it as saved. */
  const moves = new Map<string, (offset: number) => number>()
  for (const [id, runs] of live) {
    const was = sent.get(id)
    if (!was || sameRuns(was, runs)) continue
    const place = places.get(id)
    if (!place) return undefined
    const target = targets.get(place)
    if (!target) return undefined
    const text = runsText(target.runs)
    const edit = textDiff(runsText(was), runsText(runs))
    const original = originals.get(id)
    const written =
      writeBesideChanges(
        shownText(from, original, was),
        shownText(from, original, runs),
        to,
        editor,
        target,
      ) ??
      (revisionOnlyParagraph(to, target)
        ? undefined
        : writeEdit(to, editor, target, {
            edit,
            was: runsText(was),
            recorded: !sameRuns(was, original?.runs ?? []),
          }))
    if (!written) return undefined
    editor = written
    const move = draftedOffsets(edit, runsText(was), text)
    moves.set(id, move)
    const stored = runProperties(blockRuns(to, editor, place))
    emphasis.push(
      ...changedProperties(edit, was, runs, (offset) => stored(move(offset)))
        .map((item) => ({ ...item, from: move(item.from), to: move(item.to) }))
        .filter((item) => item.from < item.to)
        .map((item) => ({ ...item, paragraphId: place })),
    )
  }

  const format = rebasedFormat({
    originals,
    saved: saved.format,
    draft: draft.format,
    sent,
    live,
    placeOf,
    moveOf: (id) => {
      const moved = moves.get(id)
      if (moved) return moved
      const was = runsText(sent.get(id) ?? [])
      const target = runsText(targets.get(places.get(id) ?? '')?.runs ?? [])
      return sent.has(id)
        ? (offset) => movedOffset(was, target, offset)
        : (offset) => offset
    },
  })
  if (!format) return undefined

  // Every paragraph has to have ended up in the order it was in.
  for (const [index, story] of editableStories(from).entries()) {
    const target = toStories.get(story.partName)
    const wanted = (orders[index]?.live ?? []).map((id) => placeOf(id) ?? '')
    const known = new Set(wanted)
    const placed = target
      ? storyFlow(target.paragraphs, editor).ids.filter((id) => known.has(id))
      : []
    const expected = wanted.filter(Boolean)
    if (
      placed.length !== expected.length ||
      placed.some((id, place) => id !== expected[place])
    )
      return undefined
  }
  return {
    editor,
    format: { ...format, emphasis: [...emphasis, ...format.emphasis] },
  }
}

function storyFlow(
  paragraphs: readonly DocumentParagraphWire[],
  state: EditorState,
): Flow {
  const stored = new Map(paragraphs.map((item) => [item.id, item]))
  const added = new Map(state.inserts.map((item) => [item.clientId, item]))
  const ids = flowIds(
    [...stored.keys()],
    state.inserts,
    new Set(state.deletedParagraphIds),
  )
  const runs = new Map<string, Runs>()
  for (const id of ids) {
    const insert = added.get(id)
    const paragraph = stored.get(id)
    if (insert) runs.set(id, insertRuns(insert))
    else if (paragraph)
      runs.set(
        id,
        effectiveParagraph(paragraph, state.drafts, state.extraRuns[id]).runs,
      )
  }
  return { ids, runs }
}

/** The saved paragraph each paragraph of a draft became. */
function placesAfterSave(
  before: Flow,
  /** The same with deleted paragraphs, which stay while a deletion is tracked. */
  withDeleted: readonly string[],
  after: readonly DocumentParagraphWire[],
): Map<string, string> {
  const places = new Map<string, string>()
  const whole = [before.ids, withDeleted].find(
    ({ length }) => length === after.length,
  )
  if (whole) {
    for (const [index, id] of whole.entries()) {
      const paragraph = after[index]
      if (paragraph && before.runs.has(id)) places.set(id, paragraph.id)
    }
    return places
  }
  const texts = before.ids.map((id) => runsText(before.runs.get(id) ?? []))
  const saved = after.map(({ runs }) => runsText(runs))
  const place = (index: number, target: number) => {
    const id = before.ids[index]
    const paragraph = after[target]
    if (id !== undefined && paragraph) places.set(id, paragraph.id)
  }
  // Some paragraphs came or went, so only what lines up from an end is sure.
  let start = 0
  while (start < texts.length && texts[start] === saved[start]) {
    place(start, start)
    start += 1
  }
  let end = 1
  while (
    end <= Math.min(texts.length, saved.length) - start &&
    texts[texts.length - end] === saved[saved.length - end]
  ) {
    place(texts.length - end, saved.length - end)
    end += 1
  }
  return places
}

/** A deletion that was saved and then undone; plain paragraphs only. */
function restoredParagraph(
  paragraph: DocumentParagraphWire | undefined,
  runs: Runs | undefined,
): LocalInsert | undefined {
  if (
    !paragraph ||
    !runs ||
    paragraph.styleId ||
    paragraph.preservedXmlFragments.length > 0 ||
    runs.some((run) =>
      run.preservedXmlFragments.some((xml) => !/^<w:rPr\b/u.test(xml)),
    )
  )
    return undefined
  return {
    clientId: paragraph.id,
    afterParagraphId: '',
    text: runsText(runs),
    runs: [...runs],
  }
}

function sameRuns(a: Runs, b: Runs): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((run, index) => {
        const other = b[index]
        return (
          run === other ||
          (run.text === other?.text &&
            run.preservedXmlFragments.join() ===
              other.preservedXmlFragments.join())
        )
      }))
  )
}

type ShownPart = { text: string; from: number; recorded: boolean }

/**
 * A paragraph as it reads with its changes accepted: its own words, and between
 * them the words of each tracked change.
 */
function shownParts({ spans, text }: InlineProjection): ShownPart[] {
  const parts: ShownPart[] = []
  let at = 0
  for (const span of spans) {
    parts.push({ text: text.slice(at, span.from), from: at, recorded: false })
    parts.push({
      text: span.deleted ? '' : text.slice(span.from, span.to),
      from: span.from,
      recorded: true,
    })
    at = span.to
  }
  parts.push({ text: text.slice(at), from: at, recorded: false })
  return parts
}

function shownText(
  model: DocumentModelWire,
  original: DocumentParagraphWire | undefined,
  runs: Runs,
) {
  if (!original) return [{ text: runsText(runs), from: 0, recorded: false }]
  return shownParts(
    inlineChanges(
      { ...original, runs: [...runs] },
      model.changes,
      paragraphPartName(model, original),
    ),
  )
}

/**
 * Makes the edits between two drafts of a paragraph in what the first was saved
 * as. Reading both with their changes accepted finds where each edit goes even
 * when the save recorded the words around it. Returns undefined when the saved
 * paragraph reads differently, or an edit takes out words it recorded.
 */
function writeBesideChanges(
  was: readonly ShownPart[],
  now: readonly ShownPart[],
  to: DocumentModelWire,
  state: EditorState,
  target: DocumentParagraphWire,
): EditorState | undefined {
  const shown = inlineChanges(target, to.changes, paragraphPartName(to, target))
  const parts = shownParts(shown)
  if (runsText(parts) !== runsText(was) || was.length !== now.length)
    return undefined
  const displayed = (offset: number) => {
    let end = 0
    for (const part of parts) {
      if (offset > end && offset <= end + part.text.length)
        return part.from + offset - end
      end += part.text.length
    }
    return 0
  }
  let written: EditorState | undefined = state
  let start = runsText(was).length
  for (const [index, part] of [...was.entries()].reverse()) {
    start -= part.text.length
    const edit = textDiff(part.text, now[index]?.text ?? '')
    if (part.recorded || (edit.from === edit.to && !edit.insert)) continue
    const at = displayed(start + edit.from)
    const from = shown.toEditable(at)
    const end = shown.toEditable(displayed(start + edit.to))
    if (end - from !== edit.to - edit.from) return undefined
    written = applyReplaceRange(
      to,
      written,
      target.id,
      from,
      end,
      edit.insert,
      edit.insert ? shown.pointAt(at) : undefined,
    )?.state
    if (!written) return undefined
  }
  return written
}

/**
 * Makes an edit to `was` in the paragraph it became. The two differ when a
 * change was decided on, or when the save `recorded` its words as a tracked
 * change: those are not part of the paragraph's own text, so what was typed
 * straight after them has to start the run that follows them.
 */
function writeEdit(
  to: DocumentModelWire,
  state: EditorState,
  target: DocumentParagraphWire,
  { edit, was, recorded }: { edit: TextDiff; was: string; recorded: boolean },
): EditorState | undefined {
  const text = runsText(target.runs)
  const write = (shift: number) =>
    edit.from === edit.to && !edit.insert
      ? state
      : applyReplaceRange(
          to,
          state,
          target.id,
          edit.from + shift,
          edit.to + shift,
          edit.insert,
        )?.state
  if (was === text) return write(0)
  const other = textDiff(was, text)
  const shift = other.insert.length - (other.to - other.from)
  if (edit.to < other.from || (edit.to === other.from && edit.from > 0))
    return write(0)
  if (edit.from > other.to || (edit.from === other.to && !recorded))
    return write(shift)
  if (edit.from !== other.to || edit.to !== edit.from) return undefined
  let offset = 0
  const following = target.runs.findIndex((run) => {
    const found = offset === edit.from + shift && run.text.length > 0
    offset += run.text.length
    return found
  })
  const run = target.runs[following]
  if (
    !run ||
    !storedParagraphChanges(to, target).some(
      (change) => change.inlinePosition?.beforeRunId === run.id,
    )
  )
    return undefined
  return writeRuns(
    to,
    state,
    target.id,
    target.runs.map((item) =>
      item === run ? { ...item, text: edit.insert + item.text } : item,
    ),
  )
}

function draftedOffsets(edit: TextDiff, was: string, target: string) {
  const grown = edit.insert.length - (edit.to - edit.from)
  const saved = (offset: number) => movedOffset(was, target, offset)
  return (offset: number) => {
    if (offset <= edit.from) return saved(offset)
    const after = edit.from + edit.insert.length
    if (offset < after) return saved(edit.from) + (offset - edit.from)
    return saved(offset - grown) + grown
  }
}

function runProperties(runs: Runs) {
  let cursor = 0
  const spans = runs.map((run) => {
    const from = cursor
    cursor += run.text.length
    return { from, to: cursor, xml: run.preservedXmlFragments }
  })
  const read = new Map<readonly string[], RunEditProperties>()
  return (offset: number): RunEditProperties => {
    const xml =
      spans.find((span) => offset >= span.from && offset < span.to)?.xml ?? []
    const known = read.get(xml) ?? runPropertiesFromFragments(xml)
    read.set(xml, known)
    return known
  }
}

/** Stretches of a drafted paragraph whose own formatting is not saved yet. */
function changedProperties(
  edit: TextDiff,
  was: Runs,
  now: Runs,
  written: (offset: number) => RunEditProperties,
): (RunEditProperties & { from: number; to: number })[] {
  const before = runProperties(was)
  const wanted = runProperties(now)
  const grown = edit.insert.length - (edit.to - edit.from)
  const typedTo = edit.from + edit.insert.length
  const spans: (RunEditProperties & { from: number; to: number })[] = []
  const length = runsText(now).length
  for (let offset = 0; offset < length; offset += 1) {
    const properties = wanted(offset)
    const has =
      offset >= edit.from && offset < typedTo
        ? written(offset)
        : before(offset < edit.from ? offset : offset - grown)
    if (sameRunProperties(properties, has)) continue
    const last = spans.at(-1)
    if (last?.to === offset && sameRunProperties(last, properties))
      last.to = offset + 1
    else spans.push({ ...properties, from: offset, to: offset + 1 })
  }
  return spans
}

function rebasedFormat(input: {
  originals: ReadonlyMap<string, DocumentParagraphWire>
  saved: FormatDrafts
  draft: FormatDrafts
  sent: ReadonlyMap<string, Runs>
  live: ReadonlyMap<string, Runs>
  placeOf: (id: string) => string | undefined
  moveOf: (id: string) => (offset: number) => number
}): FormatDrafts | undefined {
  const { originals, saved, draft, sent, live, placeOf, moveOf } = input
  const keyed = <T>(
    before: Record<string, T>,
    now: Record<string, T>,
    undone?: (id: string) => T,
  ): Record<string, T> | undefined => {
    const next: Record<string, T> = {}
    for (const id of new Set([...Object.keys(before), ...Object.keys(now)])) {
      if (!live.has(id)) continue
      const value = now[id] ?? undone?.(id)
      if (sent.has(id) && same(before[id], now[id])) continue
      const place = placeOf(id)
      if (value === undefined || !place) return undefined
      next[place] = value
    }
    return next
  }
  const paragraphStyles = keyed(
    saved.paragraphStyles,
    draft.paragraphStyles,
    (id) => originals.get(id)?.styleId ?? null,
  )
  const numbering = keyed(saved.numbering, draft.numbering)
  const paragraphFormats = keyed(saved.paragraphFormats, draft.paragraphFormats)
  const emphasis = rebasedEmphasis(saved.emphasis, draft.emphasis, input)
  const sectionKept = Object.keys(saved.section).every(
    (key) => key in draft.section,
  )
  if (
    !paragraphStyles ||
    !numbering ||
    !paragraphFormats ||
    !emphasis ||
    !sectionKept
  )
    return undefined
  return {
    paragraphStyles,
    numbering,
    paragraphFormats,
    emphasis: emphasis.map(({ id, item }) => {
      const move = moveOf(id)
      return {
        ...emphasisProperties(item),
        paragraphId: placeOf(id) ?? id,
        from: move(item.from ?? 0),
        to: move(item.to ?? 0),
      }
    }),
    section: same(saved.section, draft.section) ? {} : draft.section,
  }
}

function rebasedEmphasis(
  before: readonly PendingEmphasis[],
  now: readonly PendingEmphasis[],
  { sent, live, placeOf }: Parameters<typeof rebasedFormat>[0],
): { id: string; item: PendingEmphasis }[] | undefined {
  type Located = { id: string; source: PendingEmphasis; item: PendingEmphasis }
  const locate = (
    source: PendingEmphasis,
    flow: ReadonlyMap<string, Runs>,
  ): Located | undefined => {
    if (source.runId === undefined)
      return source.paragraphId !== undefined && flow.has(source.paragraphId)
        ? { id: source.paragraphId, source, item: source }
        : undefined
    for (const [id, runs] of flow) {
      let from = 0
      for (const run of runs) {
        const to = from + run.text.length
        if (run.id === source.runId)
          return { id, source, item: { ...source, from, to } }
        from = to
      }
    }
    return undefined
  }
  const retyped = (id: string) =>
    !sameRuns(sent.get(id) ?? [], live.get(id) ?? [])
  const current = now.flatMap((item) => locate(item, live) ?? [])
  // Formatting that was saved and then undone has nothing here to undo it.
  for (const item of before) {
    const place = locate(item, sent)
    if (!place || !live.has(place.id)) continue
    const { from = 0, to = 0 } = place.item
    const kept = Object.keys(emphasisProperties(item)).every((property) =>
      current.some(
        (other) =>
          other.id === place.id &&
          property in other.item &&
          (retyped(place.id) ||
            ((other.item.from ?? 0) <= from && (other.item.to ?? 0) >= to)),
      ),
    )
    if (!kept) return undefined
  }
  const known = new Set(before.map((item) => JSON.stringify(item)))
  const fresh = current.filter(
    ({ id, source, item }) =>
      (item.to ?? 0) > (item.from ?? 0) &&
      (!sent.has(id) || retyped(id) || !known.has(JSON.stringify(source))),
  )
  return fresh.every(({ id }) => placeOf(id)) ? fresh : undefined
}

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}
