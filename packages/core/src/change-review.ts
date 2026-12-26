import type {
  ChangeDecision,
  DocumentChangeSubject,
  DocumentChangeWire,
  DocumentModelWire,
  DocumentParagraphWire,
  DocumentUndecidableChange,
} from '@scribo/contracts'
import { movedTogether, OoxmlError } from '@scribo/ooxml'

import {
  breaksThatMayWait,
  nextPart,
  refusals,
  removedRows,
  stageOrWait,
} from './change-batches'
import {
  keptParagraph,
  paragraphAfterStage,
  stageCitations,
  stageTyped,
  type InsertionDraft,
  type StageEdits,
} from './document-insertions'
import { editableParagraphs, paragraphPlainText } from './document-model-text'
import type { EditorCaret } from './document-word-edits'

/** What a reader sees as one change, which may be several in the file. */
export type ReviewItem = {
  readonly id: string
  readonly changeIds: readonly string[]
  readonly kind: 'added' | 'deleted' | 'replaced' | 'moved' | 'formatted'
  /** The words added, moved, formatted or, if nothing replaced them, deleted. */
  readonly text: string
  /** The words that `text` replaced. */
  readonly replaced?: string
  readonly author?: string
  readonly date?: string
  readonly paragraphId?: string
  /** It can't be decided from what the file records. */
  readonly undecidable: boolean
  readonly refuses?: ChangeDecision['decision']
  readonly subject?: DocumentChangeSubject['subject']
  readonly subjectText?: string
}

export type ChangesLeft = {
  readonly reason: DocumentUndecidableChange['reason']
  readonly author?: string
  readonly count: number
}

export const canDecide = (
  item: ReviewItem,
  decision: ChangeDecision['decision'],
) => !item.undecidable && item.refuses !== decision

export function decidableChanges(
  model: DocumentModelWire,
  decision: ChangeDecision['decision'],
) {
  const refused = refusals(model)
  return model.changes.flatMap(({ id, undecidable }) =>
    undecidable === 'missing-property-snapshot' || refused.get(id) === decision
      ? []
      : [id],
  )
}

export function changesLeftForWord(model: DocumentModelWire): ChangesLeft[] {
  const groups = new Map<string, ChangesLeft>()
  for (const { changeId, reason, author } of model.undecidableChanges ?? []) {
    if (changeId !== undefined) continue
    const key = JSON.stringify([reason, author])
    groups.set(key, {
      reason,
      ...(author ? { author } : {}),
      count: (groups.get(key)?.count ?? 0) + 1,
    })
  }
  return [...groups.values()]
}

type Side = 'added' | 'deleted' | undefined

function sideOf(change: DocumentChangeWire): Side {
  if (change.kind === 'insert') return 'added'
  if (change.kind === 'delete') return 'deleted'
  return undefined
}

/** An added paragraph mark, rather than words. */
const isAddedMark = (change: DocumentChangeWire) =>
  change.kind === 'insert' && !change.inlinePosition

/** Whether two changes sit together, with no unchanged words between them. */
function together(left: DocumentChangeWire, right: DocumentChangeWire) {
  if (
    !sideOf(left) ||
    !sideOf(right) ||
    left.author !== right.author ||
    left.storyPartName !== right.storyPartName ||
    left.paragraphId === undefined ||
    left.paragraphId !== right.paragraphId ||
    left.undecidable ||
    right.undecidable
  )
    return false
  // A change to the paragraph itself goes with the same change to its words.
  if (!left.inlinePosition || !right.inlinePosition)
    return left.kind === right.kind
  return left.inlinePosition.beforeRunId === right.inlinePosition.beforeRunId
}

function formattedWords(
  change: DocumentChangeWire,
  paragraph: DocumentParagraphWire | undefined,
) {
  if (!paragraph) return ''
  const run = paragraph.runs.find((item) => item.id === change.runId)
  return run?.text ?? paragraphPlainText(paragraph)
}

function reviewItem(
  changes: readonly DocumentChangeWire[],
  paragraph: DocumentParagraphWire | undefined,
  subject: DocumentChangeSubject | undefined,
  refused: ReadonlyMap<string, ChangeDecision['decision']>,
): ReviewItem[] {
  const [first] = changes
  if (!first) return []
  const words = (side: Side) =>
    changes
      .filter((change) => sideOf(change) === side)
      .map((change) => change.text)
      .join('')
  const added = words('added')
  const deleted = words('deleted')
  const moved = first.kind === 'move'
  const sides = new Set(
    changes.map((change) =>
      change.kind === 'move' ? change.direction : undefined,
    ),
  )
  const kind =
    moved && sides.size > 1
      ? 'moved'
      : moved
        ? // The file has lost the other side, so this is all there is.
          sides.has('from')
          ? 'deleted'
          : 'added'
        : first.kind === 'property'
          ? 'formatted'
          : added && deleted
            ? 'replaced'
            : changes.some((change) => change.kind === 'insert')
              ? 'added'
              : 'deleted'
  const [refuses, ...others] = new Set(
    changes.flatMap(({ id }) => refused.get(id) ?? []),
  )
  return [
    {
      id: first.id,
      changeIds: changes.map((change) => change.id),
      kind,
      text: moved
        ? changes
            .filter(
              (change) =>
                change.kind === 'move' &&
                change.text !== '' &&
                change.direction === (sides.has('to') ? 'to' : 'from'),
            )
            .map((change) => change.text)
            .join(' ')
        : first.kind === 'property'
          ? formattedWords(first, paragraph)
          : added || deleted,
      ...(kind === 'replaced' ? { replaced: deleted } : {}),
      ...(first.author ? { author: first.author } : {}),
      ...(first.date ? { date: first.date } : {}),
      ...(first.paragraphId ? { paragraphId: first.paragraphId } : {}),
      undecidable:
        others.length > 0 ||
        changes.some(
          (change) => change.undecidable === 'missing-property-snapshot',
        ),
      ...(refuses ? { refuses } : {}),
      ...(subject ? { subject: subject.subject } : {}),
      ...(subject?.text ? { subjectText: subject.text } : {}),
    },
  ]
}

/** The tracked changes to decide on, in the order they are in the document. */
export function reviewItems(model: DocumentModelWire): ReviewItem[] {
  const groups: DocumentChangeWire[][] = []
  const moves = new Map<string, DocumentChangeWire[]>()
  const subjects = new Map(
    (model.changeSubjects ?? []).map((item) => [item.changeId, item]),
  )
  const paragraphs = new Map(
    model.stories
      .flatMap((story) => story.paragraphs)
      .map((paragraph, index) => [paragraph.id, { paragraph, index }]),
  )
  const place = (change: DocumentChangeWire) =>
    paragraphs.get(change.paragraphId ?? '')
  /** Enter at the end of a paragraph, and what was then typed after it. */
  const startedBy = (group: DocumentChangeWire[], next: DocumentChangeWire) => {
    const [mark, last] = [group[0], group.at(-1)]
    const from = mark && place(mark)
    return (
      !!mark &&
      !!last &&
      !!from &&
      isAddedMark(mark) &&
      from.paragraph.runs.length > 0 &&
      (last === mark || last.kind === 'property') &&
      (next.kind === 'insert' ||
        (next.elementName === 'pPrChange' && last === mark)) &&
      !(next.kind === 'insert' && !next.inlinePosition) &&
      next.author === mark.author &&
      next.date === mark.date &&
      place(next)?.index === from.index + 1 &&
      place(next)?.paragraph.runs.length === 0
    )
  }
  for (const change of model.changes) {
    const key = change.moveId ?? change.pairId
    const move = moves.get(change.moveId ?? change.id)
    const previous = groups.at(-1)
    const last = previous?.at(-1)
    if (move) move.push(change)
    else if (
      previous &&
      last &&
      !subjects.has(change.id) &&
      !subjects.has(last.id) &&
      (together(last, change) || startedBy(previous, change))
    )
      previous.push(change)
    else {
      const group = [change]
      groups.push(group)
      if (key !== undefined) moves.set(key, group)
    }
  }
  const refused = refusals(model)
  return groups.flatMap((group) =>
    reviewItem(
      group,
      group[0] && place(group[0])?.paragraph,
      subjects.get(group[0]?.id ?? ''),
      refused,
    ),
  )
}

const describe = (change: DocumentChangeWire) =>
  JSON.stringify([
    change.storyPartName,
    change.elementName,
    change.ooxmlId,
    change.author,
    change.date,
    change.text,
  ])

/** The same changes in a later copy, where they may be numbered differently. */
export function sameChanges(
  before: DocumentModelWire,
  after: DocumentModelWire,
  changeIds: readonly string[],
): string[] {
  if (before === after) return [...changeIds]
  const wanted = new Set(changeIds)
  const seen = new Map<string, number>()
  const places: { key: string; index: number }[] = []
  for (const change of before.changes) {
    const key = describe(change)
    const index = seen.get(key) ?? 0
    seen.set(key, index + 1)
    if (wanted.has(change.id)) places.push({ key, index })
  }
  const later = new Map<string, string[]>()
  for (const change of after.changes) {
    const key = describe(change)
    later.set(key, [...(later.get(key) ?? []), change.id])
  }
  return places.flatMap(({ key, index }) => later.get(key)?.[index] ?? [])
}

export function leftUndecided(
  before: DocumentModelWire,
  after: DocumentModelWire,
  changeIds: readonly string[],
): string[] {
  const chosen = new Set(changeIds)
  const others = new Map<string, number>()
  for (const change of before.changes) {
    if (chosen.has(change.id)) continue
    const key = describe(change)
    others.set(key, (others.get(key) ?? 0) + 1)
  }
  return after.changes.flatMap((change) => {
    const key = describe(change)
    const count = others.get(key) ?? 0
    if (count === 0) return [change.id]
    others.set(key, count - 1)
    return []
  })
}

async function decideChosen(
  start: DocumentModelWire,
  { decision, changeIds }: ChangeDecision,
  stage: StageEdits,
) {
  let model = start
  // Later changes first, so that each part leaves the ones before it alone.
  const { contents } = removedRows(start, new Set(changeIds), decision)
  let left: readonly string[] = changeIds.filter((id) => !contents.has(id))
  let mayWait = breaksThatMayWait(start, left, decision)
  while (left.length > 0) {
    const part = nextPart(model, new Set(left), new Set(mayWait), decision)
    const decided = new Set(part.changeIds)
    const { changes } = model
    const parts = changes.filter(({ id }) => decided.has(id))
    // The rest of a move is decided with the part of it that is here.
    const rest = left.filter((id) => {
      if (decided.has(id)) return false
      const change = changes.find((item) => item.id === id)
      return (
        change?.kind !== 'move' ||
        !parts.some((other) => movedTogether(change, other))
      )
    })
    if (decided.size === 0)
      throw new OoxmlError('invalid-tracked-change-decision')
    const next = await stageOrWait(model, part, (changeIds) =>
      stage(model, { decision, changeIds }),
    )
    const later = sameChanges(model, next, rest)
    if (later.length !== rest.length)
      throw new OoxmlError('invalid-tracked-change-decision')
    const waiting = new Set(mayWait)
    mayWait = sameChanges(
      model,
      next,
      rest.filter((id) => waiting.has(id)),
    )
    model = next
    left = later
  }
  return model
}

/** What an accepted addition showed is left as it is where it is refused. */
async function decideRevealed(
  model: DocumentModelWire,
  chosen: ChangeDecision,
  stage: StageEdits,
) {
  try {
    return await decideChosen(model, chosen, stage)
  } catch (error) {
    if (error instanceof OoxmlError) return model
    throw error
  }
}

export type StagedDecision = ChangeDecision & {
  /** Decide on what this brings to light too, as Word's Accept All does. */
  everything?: boolean
}

/**
 * Works out what the document is once some changes are accepted or rejected,
 * keeping what has been typed since. `tracked` says who typed it, when that is
 * to be recorded as tracked changes too.
 */
export async function stageDecision(
  draft: InsertionDraft,
  caret: EditorCaret | null,
  { decision, changeIds, everything = false }: StagedDecision,
  stage: StageEdits,
  tracked?: { author: string; date: string },
): Promise<{
  model: DocumentModelWire
  caret: EditorCaret | undefined
  undecidedIds: string[]
}> {
  const before = await stageTyped(draft, stage, tracked)
  let model = before
  const found = sameChanges(draft.model, before, changeIds)
  if (found.length !== new Set(changeIds).size)
    throw new OoxmlError('invalid-tracked-change-decision')
  model = await decideChosen(before, { decision, changeIds: found }, stage)
  let undecidedIds = leftUndecided(before, model, found)
  while (everything && undecidedIds.length > 0) {
    const decidable = new Set(decidableChanges(model, decision))
    const revealed = undecidedIds.filter((id) => decidable.has(id))
    if (revealed.length === 0) break
    const next = await decideRevealed(
      model,
      { decision, changeIds: revealed },
      stage,
    )
    if (next === model) break
    model = next
    undecidedIds = leftUndecided(before, model, found)
  }
  if (!tracked) model = await stageCitations(model, stage)
  undecidedIds = leftUndecided(before, model, found)
  if (!caret) return { model, caret: undefined, undecidedIds }
  const paragraphId = keptParagraph(
    before,
    model,
    paragraphAfterStage(draft, before, caret),
  )
  const paragraph = editableParagraphs(model).find(
    (item) => item.id === paragraphId,
  )
  const length = paragraph ? paragraphPlainText(paragraph).length : 0
  return {
    model,
    caret: { paragraphId, offset: Math.min(caret.offset, length) },
    undecidedIds,
  }
}
