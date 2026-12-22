import {
  TRACKED_DECISION_MAX_IDS,
  type ChangeDecision,
  type DocumentChangeWire,
  type DocumentModelWire,
} from '@scribo/contracts'
import { OoxmlError } from '@scribo/ooxml'

import { citationUpdates } from './document-citations'
import {
  draftOperations,
  keptParagraph,
  paragraphAfterStage,
  type InsertionDraft,
  type StageEdits,
} from './document-insertions'
import { editableParagraphs, paragraphPlainText } from './document-model-text'
import { hasLastingIds } from './document-working-copy'
import type { EditorCaret } from './document-word-edits'
import { refreshCitationTables } from './citation-tables'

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
}

type Side = 'added' | 'deleted' | undefined

function sideOf(change: DocumentChangeWire): Side {
  if (change.kind === 'insert') return 'added'
  if (change.kind === 'delete') return 'deleted'
  return undefined
}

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

function formattedWords(change: DocumentChangeWire, model: DocumentModelWire) {
  const paragraph = model.stories
    .find((story) => story.partName === change.storyPartName)
    ?.paragraphs.find((item) => item.id === change.paragraphId)
  if (!paragraph) return ''
  const run = paragraph.runs.find((item) => item.id === change.runId)
  return run?.text ?? paragraphPlainText(paragraph)
}

function reviewItem(
  changes: readonly DocumentChangeWire[],
  model: DocumentModelWire,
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
  const kind =
    first.kind === 'move'
      ? 'moved'
      : first.kind === 'property'
        ? 'formatted'
        : added && deleted
          ? 'replaced'
          : changes.some((change) => change.kind === 'insert')
            ? 'added'
            : 'deleted'
  return [
    {
      id: first.id,
      changeIds: changes.map((change) => change.id),
      kind,
      text:
        first.kind === 'move'
          ? first.text
          : first.kind === 'property'
            ? formattedWords(first, model)
            : added || deleted,
      ...(kind === 'replaced' ? { replaced: deleted } : {}),
      ...(first.author ? { author: first.author } : {}),
      ...(first.date ? { date: first.date } : {}),
      ...(first.paragraphId ? { paragraphId: first.paragraphId } : {}),
      undecidable: changes.some((change) => change.undecidable !== undefined),
    },
  ]
}

/** The tracked changes to decide on, in the order they are in the document. */
export function reviewItems(model: DocumentModelWire): ReviewItem[] {
  const groups: DocumentChangeWire[][] = []
  const pairs = new Map<string, DocumentChangeWire[]>()
  for (const change of model.changes) {
    const pair = change.pairId === undefined ? undefined : pairs.get(change.id)
    const previous = groups.at(-1)
    const last = previous?.at(-1)
    if (pair) pair.push(change)
    else if (previous && last && together(last, change)) previous.push(change)
    else {
      const group = [change]
      groups.push(group)
      if (change.pairId !== undefined) pairs.set(change.pairId, group)
    }
  }
  return groups.flatMap((group) => reviewItem(group, model))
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
function sameChanges(
  before: DocumentModelWire,
  after: DocumentModelWire,
  changeIds: readonly string[],
) {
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
  const found = places.flatMap(
    ({ key, index }) => later.get(key)?.[index] ?? [],
  )
  return found.length === wanted.size ? found : undefined
}

/**
 * Works out what the document is once some changes are accepted or rejected,
 * keeping what has been typed since. `tracked` says who typed it, when that is
 * to be recorded as tracked changes too.
 */
export async function stageDecision(
  draft: InsertionDraft,
  caret: EditorCaret | null,
  { decision, changeIds }: ChangeDecision,
  stage: StageEdits,
  tracked?: { author: string; date: string },
): Promise<{ model: DocumentModelWire; caret: EditorCaret | undefined }> {
  const typed = draftOperations(draft)
  let model = draft.model
  if (typed.length > 0) {
    model = await stage(model, tracked ? { tracked, operations: typed } : typed)
  } else if (!hasLastingIds(model)) model = await stage(model, [])
  const before = model
  const found = sameChanges(draft.model, before, changeIds)
  if (!found) throw new OoxmlError('invalid-tracked-change-decision')
  // Later changes first, so that each part leaves the numbers before it alone.
  for (let end = found.length; end > 0; end -= TRACKED_DECISION_MAX_IDS) {
    const part = found.slice(Math.max(0, end - TRACKED_DECISION_MAX_IDS), end)
    model = await stage(model, { decision, changeIds: part })
  }
  if (!tracked) {
    const updates = citationUpdates(model)
    if (updates.length > 0) model = await stage(model, updates)
    ;({ model } = await refreshCitationTables(model, stage))
  }
  if (!caret) return { model, caret: undefined }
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
  }
}
