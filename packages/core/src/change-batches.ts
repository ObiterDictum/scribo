import {
  TRACKED_DECISION_MAX_IDS,
  type ChangeDecision,
  type DocumentChangeWire,
  type DocumentModelWire,
} from '@scribo/contracts'
import { OoxmlError } from '@scribo/ooxml'

export const refusals = (model: DocumentModelWire) =>
  new Map(
    (model.undecidableChanges ?? []).flatMap(({ changeId, decision }) =>
      changeId && decision ? [[changeId, decision] as const] : [],
    ),
  )

export function removedRows(
  { changes, changeSubjects }: DocumentModelWire,
  chosen: ReadonlySet<string>,
  decision: ChangeDecision['decision'],
) {
  const removes = decision === 'accept' ? 'delete' : 'insert'
  const kinds = new Map(changes.map(({ id, kind }) => [id, kind]))
  const rows = new Set<string>()
  const contents = new Set<string>()
  const moves = new Set<string>()
  for (const { changeId, rowChangeIds } of changeSubjects ?? []) {
    if (
      !rowChangeIds ||
      !chosen.has(changeId) ||
      contents.has(changeId) ||
      kinds.get(changeId) !== removes
    )
      continue
    rows.add(changeId)
    for (const id of rowChangeIds)
      (kinds.get(id) === 'move' ? moves : contents).add(id)
  }
  return { rows, contents, moves }
}

const isBreak = (change: DocumentChangeWire) =>
  (change.kind === 'insert' || change.kind === 'delete') &&
  !change.inlinePosition

const takesBreak = (
  change: DocumentChangeWire,
  decision: ChangeDecision['decision'],
) =>
  isBreak(change) &&
  change.kind === (decision === 'accept' ? 'delete' : 'insert')

const MARK_ORDER = ['ins', 'del', 'moveFrom', 'moveTo']
const markOrder = ({ elementName }: DocumentChangeWire) =>
  MARK_ORDER.indexOf(elementName)

function byParagraph(changes: readonly DocumentChangeWire[]) {
  const paragraphs = new Map<string, DocumentChangeWire[]>()
  let unlisted: DocumentChangeWire[] = []
  for (const change of changes) {
    if (change.paragraphId) {
      const together = paragraphs.get(change.paragraphId)
      if (together) together.push(change)
      else paragraphs.set(change.paragraphId, [change])
      unlisted = []
      continue
    }
    const last = unlisted.at(-1)
    if (
      last &&
      (change.kind === 'property' ||
        (last.kind !== 'property' && markOrder(last) < markOrder(change)))
    )
      unlisted.push(change)
    else {
      unlisted = [change]
      paragraphs.set(change.id, unlisted)
    }
  }
  return paragraphs
}

function joinedParagraphs(
  model: DocumentModelWire,
  left: ReadonlySet<string>,
  decision: ChangeDecision['decision'],
) {
  const { changes, stories } = model
  const { rows, contents, moves } = removedRows(model, left, decision)
  const order = new Map(
    stories
      .flatMap(({ paragraphs }) => paragraphs)
      .map(({ id }, index) => [id, index]),
  )
  const groups: DocumentChangeWire[][][] = []
  let previous: readonly DocumentChangeWire[] = []
  for (const paragraph of byParagraph(changes).values()) {
    const group = groups.at(-1)
    const isInRow =
      paragraph.some(({ id }) => contents.has(id) || moves.has(id)) &&
      !paragraph.some(({ id }) => rows.has(id))
    if (isInRow && group) {
      group.push(paragraph)
      continue
    }
    const at = order.get(paragraph[0]?.paragraphId ?? '')
    const before = order.get(previous[0]?.paragraphId ?? '')
    const joins =
      previous.some(
        (change) => left.has(change.id) && takesBreak(change, decision),
      ) &&
      (at === undefined || before === undefined || at === before + 1)
    if (joins && group) group.push(paragraph)
    else groups.push([paragraph])
    previous = paragraph
  }
  return groups
}

export function breaksThatMayWait(
  model: DocumentModelWire,
  changeIds: readonly string[],
  decision: ChangeDecision['decision'],
) {
  if (decision === 'reject' || changeIds.length <= TRACKED_DECISION_MAX_IDS)
    return []
  const chosen = new Set(changeIds)
  const refused = refusals(model)
  return [...byParagraph(model.changes).values()].flatMap((changes) =>
    changes.every(
      ({ id, undecidable }) =>
        chosen.has(id) || undecidable === 'missing-property-snapshot',
    )
      ? changes
          .filter(
            (change) =>
              change.kind === 'delete' &&
              isBreak(change) &&
              refused.get(change.id) !== decision,
          )
          .map(({ id }) => id)
      : [],
  )
}

type Part = { changeIds: string[]; mayWait: string[] }

const idsOf = (changes: readonly DocumentChangeWire[]) =>
  changes.slice(0, TRACKED_DECISION_MAX_IDS).map(({ id }) => id)

function frontOf(
  joined: readonly (readonly DocumentChangeWire[])[],
  rowIds: ReadonlySet<string>,
  holder: DocumentChangeWire | undefined,
  decision: ChangeDecision['decision'],
): DocumentChangeWire[] {
  const isTaken = (change: DocumentChangeWire) => takesBreak(change, decision)
  const rows = joined.flat().filter(({ id }) => rowIds.has(id))
  if (rows.length > 0)
    return rows.sort(
      (a, b) => Number(b.kind === 'move') - Number(a.kind === 'move'),
    )
  const last = joined.at(-1) ?? []
  const content = joined
    .slice(0, -1)
    .flat()
    .filter((change) => !isTaken(change))
  if (content.length > 0) return content
  const breaks = joined
    .slice(0, -2)
    .flat()
    .filter((change) => change !== holder)
  if (breaks.length > 0) return breaks
  const words = [...last]
    .reverse()
    .find((change) => change.inlinePosition && change.kind !== 'property')
  return last.filter((change) => change !== words && !isTaken(change))
}

export function nextPart(
  model: DocumentModelWire,
  left: ReadonlySet<string>,
  mayWait: ReadonlySet<string>,
  decision: ChangeDecision['decision'],
): Part {
  const isLeft = ({ id }: DocumentChangeWire) => left.has(id)
  const { rows, moves } = removedRows(model, left, decision)
  const rowIds = new Set([...moves, ...rows])
  const part: DocumentChangeWire[] = []
  for (const group of joinedParagraphs(model, left, decision).reverse()) {
    const joined = group
      .map((paragraph) => paragraph.filter(isLeft))
      .filter((paragraph) => paragraph.length > 0)
    const changes = joined.flat()
    const waiting = group.flatMap((paragraph) =>
      paragraph.every(isLeft)
        ? []
        : paragraph.filter(
            (change) => isLeft(change) && mayWait.has(change.id),
          ),
    )
    const fits = part.length + changes.length <= TRACKED_DECISION_MAX_IDS
    if (fits && waiting.length === 0) {
      part.push(...changes)
      continue
    }
    if (part.length > 0) break
    const now = fits ? changes : frontOf(joined, rowIds, waiting[0], decision)
    return {
      changeIds: idsOf(now),
      mayWait: idsOf(
        (fits ? waiting : now).filter((change) => mayWait.has(change.id)),
      ),
    }
  }
  return { changeIds: idsOf(part), mayWait: [] }
}

export async function stageOrWait(
  model: DocumentModelWire,
  { changeIds, mayWait }: Part,
  stage: (changeIds: string[]) => Promise<DocumentModelWire>,
): Promise<DocumentModelWire> {
  if (changeIds.length === 0) return model
  try {
    return await stage(changeIds)
  } catch (error) {
    if (mayWait.length === 0 || !(error instanceof OoxmlError)) throw error
  }
  for (const waiting of [...mayWait].reverse())
    try {
      const others = changeIds.filter((id) => id !== waiting)
      return await stageOrWait(model, { changeIds: others, mayWait: [] }, stage)
    } catch (error) {
      if (!(error instanceof OoxmlError)) throw error
    }
  const last = mayWait.at(-1)
  return stageOrWait(
    model,
    {
      changeIds: changeIds.filter((id) => id !== last),
      mayWait: mayWait.slice(0, -1),
    },
    stage,
  )
}
