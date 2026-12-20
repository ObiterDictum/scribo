import type {
  DocumentModelWire,
  DocumentNumberingWire,
  DocumentParagraphWire,
} from '@scribo/contracts'
import { hasPureStartOverride, levelStartOverride } from '@scribo/ooxml'
import type { FormatDrafts } from './document-format-edits'
import { paragraphNumPr } from './document-page-lists'

export type ListKind = 'bullet' | 'number' | 'multilevel'

export function numberingKind(
  levels: ReadonlyArray<{ ilvl: number; numFmt: string }> | undefined,
): ListKind | null {
  if (!levels || levels.length === 0) return null
  if (levels.every((level) => level.numFmt === 'bullet')) return 'bullet'
  const ranked = levels.filter((level) => level.numFmt !== 'bullet')
  if (ranked.length >= 2) return 'multilevel'
  if (ranked.length === 1) return 'number'
  return null
}

export function findNumberingInstance(
  model: Pick<DocumentModelWire, 'numbering'>,
  numberingId: string | null | undefined,
): DocumentNumberingWire | undefined {
  if (!numberingId) return undefined
  return model.numbering.find((item) => item.numberingId === numberingId)
}

export function pickNumberingId(
  model: DocumentModelWire,
  kind: ListKind,
): string | undefined {
  return model.numbering
    .filter((item) => numberingKind(item.levels) === kind)
    .map((item) => item.numberingId)
    .sort(compareNumberingIds)[0]
}

export function paragraphListKind(
  model: DocumentModelWire,
  format: FormatDrafts,
  paragraph: DocumentParagraphWire | undefined,
): ListKind | null {
  if (!paragraph) return null
  const current =
    format.numbering[paragraph.id] ?? paragraphNumPr(paragraph, model.styles)
  if (!current?.numId) return null
  const instance = findNumberingInstance(model, current.numId)
  return numberingKind(instance?.levels)
}

export function findRestartInstance(
  model: Pick<DocumentModelWire, 'numbering'>,
  source: DocumentNumberingWire,
  ilvl: number,
  start: number,
): DocumentNumberingWire | undefined {
  const abstractId = source.abstractNumberingId
  if (!abstractId) return undefined
  return model.numbering.find(
    (instance) =>
      instance.abstractNumberingId === abstractId &&
      hasPureStartOverride(instance.sourceFragment, ilvl, start),
  )
}

export function paragraphStartOverride(
  model: DocumentModelWire,
  format: FormatDrafts,
  paragraph: DocumentParagraphWire | undefined,
): number | null | undefined {
  if (!paragraph) return undefined
  const draft = format.numbering[paragraph.id]
  const numPr = draft
    ? { numId: draft.numId, ilvl: draft.ilvl ?? 0 }
    : paragraphNumPr(paragraph, model.styles)
  if (!numPr?.numId) return undefined
  if (draft && draft.startOverride !== undefined) return draft.startOverride
  const instance = findNumberingInstance(model, numPr.numId)
  if (!instance) return undefined
  return levelStartOverride(instance.sourceFragment, numPr.ilvl ?? 0)
}

export function toggleParagraphListOnTargets(
  format: FormatDrafts,
  model: DocumentModelWire,
  paragraphs: readonly DocumentParagraphWire[],
  kind: ListKind,
): FormatDrafts {
  const numId = pickNumberingId(model, kind)
  if (!numId || paragraphs.length === 0) return format
  const everyListed = paragraphs.every(
    (paragraph) => paragraphListKind(model, format, paragraph) === kind,
  )
  const numbering = { ...format.numbering }
  for (const paragraph of paragraphs) {
    numbering[paragraph.id] = everyListed ? { numId: null } : { numId, ilvl: 0 }
  }
  return { ...format, numbering }
}

export function toggleParagraphList(
  format: FormatDrafts,
  model: DocumentModelWire,
  paragraph: DocumentParagraphWire,
  kind: ListKind,
): FormatDrafts {
  return toggleParagraphListOnTargets(format, model, [paragraph], kind)
}

function compareNumberingIds(left: string, right: string) {
  const leftNumber = Number(left)
  const rightNumber = Number(right)
  const leftNumeric = Number.isInteger(leftNumber)
  const rightNumeric = Number.isInteger(rightNumber)
  if (leftNumeric && rightNumeric && leftNumber !== rightNumber) {
    return leftNumber - rightNumber
  }
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1
  if (left === right) return 0
  return left < right ? -1 : 1
}
