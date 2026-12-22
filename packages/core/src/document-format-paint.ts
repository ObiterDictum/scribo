import type {
  DocumentModelWire,
  DocumentNumberingWire,
  DocumentParagraphWire,
} from '@scribo/contracts'
import {
  buildOverrideFragment,
  hasPureStartOverride,
  patchParagraphFormatXml,
  patchRunEmphasisXml,
} from '@scribo/ooxml'
import { xmlAttr, xmlTagAttrs } from './document-page-units'
import { insertParagraphWire, type LocalInsert } from './document-story-flow'
import { paintSectionFragments } from './document-section-format'
import type {
  FormatDrafts,
  NumberingDraft,
  ParagraphFormatDraft,
  PendingEmphasis,
} from './document-format-types'

/** A model with the formatting that is still held by position in its text. */
export type PaintedModel = DocumentModelWire & {
  pendingEmphasis?: readonly PendingEmphasis[]
}

export function formattedModel(
  model: DocumentModelWire,
  format: FormatDrafts,
): PaintedModel {
  const emphasisByRun = runEmphasisIndex(format)
  const numbering = paintedNumbering(model, format)
  const paintedFormat = numbering.instances.length
    ? { ...format, numbering: numbering.drafts }
    : format
  return {
    ...model,
    pendingEmphasis: format.emphasis,
    numbering: numbering.instances.length
      ? [...model.numbering, ...numbering.instances]
      : model.numbering,
    stories: model.stories.map((story) => {
      const painted = {
        ...story,
        paragraphs: story.paragraphs.map((paragraph) =>
          formattedParagraph(paragraph, paintedFormat, emphasisByRun),
        ),
      }
      if (story.kind !== 'document') return painted
      return {
        ...painted,
        preservedXmlFragments: paintSectionFragments(
          story.preservedXmlFragments,
          format.section,
        ),
      }
    }),
  }
}

export function formatPendingParagraphs(
  painted: DocumentModelWire,
  baseline: DocumentModelWire,
  format: FormatDrafts,
): DocumentModelWire {
  const known = new Set(
    baseline.stories.flatMap((story) =>
      story.paragraphs.map((paragraph) => paragraph.id),
    ),
  )
  if (
    painted.stories.every((story) =>
      story.paragraphs.every((paragraph) => known.has(paragraph.id)),
    )
  ) {
    return painted
  }
  const numbering = paintedNumbering(baseline, format)
  const paintedFormat = numbering.instances.length
    ? { ...format, numbering: numbering.drafts }
    : format
  const emphasisByRun = runEmphasisIndex(paintedFormat)
  return {
    ...painted,
    stories: painted.stories.map((story) => ({
      ...story,
      paragraphs: story.paragraphs.map((paragraph) =>
        known.has(paragraph.id)
          ? paragraph
          : formattedParagraph(paragraph, paintedFormat, emphasisByRun),
      ),
    })),
  }
}

function paintedNumbering(model: DocumentModelWire, format: FormatDrafts) {
  const drafts = { ...format.numbering }
  const instances: DocumentNumberingWire[] = []
  for (const [paragraphId, draft] of Object.entries(format.numbering)) {
    const start = draft.startOverride
    if (!draft.numId || start === undefined || start === null) continue
    const source = model.numbering.find(
      (instance) => instance.numberingId === draft.numId,
    )
    if (!source) continue
    const ilvl = draft.ilvl ?? 0
    if (hasPureStartOverride(source.sourceFragment, ilvl, start)) continue
    const abstractId = source.abstractNumberingId
    if (!abstractId) continue
    const matching = [...model.numbering, ...instances].find(
      (instance) =>
        instance.abstractNumberingId === abstractId &&
        hasPureStartOverride(instance.sourceFragment, ilvl, start),
    )
    if (matching) {
      drafts[paragraphId] = { ...draft, numId: matching.numberingId }
      continue
    }
    const numberingId = `draft:${paragraphId}`
    instances.push({
      numberingId,
      abstractNumberingId: abstractId,
      startOverride: start,
      sourceFragment: buildOverrideFragment(
        source.sourceFragment,
        'w',
        abstractId,
        numberingId,
        ilvl,
        start,
      ),
      ...(source.levels
        ? {
            levels: source.levels.map((level) =>
              level.ilvl === ilvl ? { ...level, start } : { ...level },
            ),
          }
        : {}),
    })
    drafts[paragraphId] = { ...draft, numId: numberingId }
  }
  return { drafts, instances }
}

function runEmphasisIndex(format: FormatDrafts) {
  return new Map(
    format.emphasis.flatMap((item) =>
      item.runId ? [[item.runId, item] as const] : [],
    ),
  )
}

export function formattedParagraphDraft(
  paragraph: DocumentParagraphWire,
  format: FormatDrafts,
): DocumentParagraphWire {
  return formattedParagraph(paragraph, format, runEmphasisIndex(format))
}

type PaintedInsert = {
  style: string | null | undefined
  numbering: NumberingDraft | undefined
  paragraph: ParagraphFormatDraft | undefined
  insert: LocalInsert
}

const paintedInserts = new WeakMap<LocalInsert, PaintedInsert>()

/** New paragraphs with their pending style, list and alignment to display. */
export function formattedInserts(
  inserts: readonly LocalInsert[],
  format: FormatDrafts,
): LocalInsert[] {
  return inserts.map((insert) => {
    const style = format.paragraphStyles[insert.clientId]
    const numbering = format.numbering[insert.clientId]
    const paragraph = format.paragraphFormats[insert.clientId]
    const known = paintedInserts.get(insert)
    if (
      known &&
      known.style === style &&
      known.numbering === numbering &&
      known.paragraph === paragraph
    )
      return known.insert
    const { styleId, preservedXmlFragments } = formattedParagraphDraft(
      insertParagraphWire(insert),
      format,
    )
    const painted = {
      ...insert,
      painted: { ...(styleId ? { styleId } : {}), preservedXmlFragments },
    }
    paintedInserts.set(insert, { style, numbering, paragraph, insert: painted })
    return painted
  })
}

export function projectRangeEmphasis(
  paragraph: DocumentParagraphWire,
  emphasis: readonly PendingEmphasis[],
): DocumentParagraphWire {
  let current = paragraph
  for (const item of emphasis) {
    current = paintRangeEmphasis(current, item)
  }
  return current
}

export function paragraphStyleOptions(model: DocumentModelWire) {
  const seen = new Set<string>()
  const options: Array<{ styleId: string; name: string }> = []
  for (const style of model.styles) {
    if (seen.has(style.styleId)) continue
    if (!isParagraphStyle(style.sourceFragment)) continue
    seen.add(style.styleId)
    options.push({
      styleId: style.styleId,
      name:
        xmlAttr(xmlTagAttrs(style.sourceFragment, 'name'), 'val') ??
        style.styleId,
    })
  }
  return options
}

function isParagraphStyle(sourceFragment: string) {
  const type = sourceFragment.match(/w:type\s*=\s*["']([^"']*)["']/iu)?.[1]
  return type === undefined || type === 'paragraph'
}
function paintRangeEmphasis(
  paragraph: DocumentParagraphWire,
  item: PendingEmphasis,
): DocumentParagraphWire {
  if (item.paragraphId !== paragraph.id) return paragraph
  const from = item.from
  const to = item.to
  if (from === undefined || to === undefined) return paragraph
  const runs: DocumentParagraphWire['runs'] = []
  let cursor = 0
  let changed = false
  for (const run of paragraph.runs) {
    const end = cursor + run.text.length
    const overlapFrom = Math.max(from, cursor)
    const overlapTo = Math.min(to, end)
    if (overlapFrom >= overlapTo) {
      runs.push(run)
    } else {
      const localFrom = snapRangeStart(run.text, overlapFrom - cursor)
      const localTo = snapRangeEnd(run.text, overlapTo - cursor)
      if (localFrom >= localTo) {
        runs.push(run)
      } else {
        changed = true
        const pieces: DocumentParagraphWire['runs'] = []
        if (localFrom > 0) {
          pieces.push({ ...run, text: run.text.slice(0, localFrom) })
        }
        pieces.push({
          ...run,
          text: run.text.slice(localFrom, localTo),
          preservedXmlFragments: patchFragments(
            run.preservedXmlFragments,
            emphasisXml(run.preservedXmlFragments, item),
            /<w:rPr\b/u,
          ),
        })
        if (localTo < run.text.length) {
          pieces.push({ ...run, text: run.text.slice(localTo) })
        }
        pieces.forEach((piece, index) => {
          runs.push(
            index === 0
              ? piece
              : {
                  ...piece,
                  id: `${run.id}:${String(localFrom)}:${String(localTo)}:${String(index)}`,
                },
          )
        })
      }
    }
    cursor = end
  }
  if (!changed) return paragraph
  return { ...paragraph, runs }
}

export type EmphasisRange = {
  from: number
  to: number
}

export function snapEmphasisRange(
  text: string,
  from: number,
  to: number,
): EmphasisRange {
  const start = snapRangeStart(text, Math.min(from, to))
  const end = snapRangeEnd(text, Math.max(from, to))
  return { from: start, to: Math.max(start, end) }
}

function snapRangeStart(text: string, index: number): number {
  return index > 0 && isLowSurrogate(text.charCodeAt(index)) ? index - 1 : index
}

function snapRangeEnd(text: string, index: number): number {
  return isLowSurrogate(text.charCodeAt(index))
    ? Math.min(text.length, index + 1)
    : index
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function formattedParagraph(
  paragraph: DocumentParagraphWire,
  format: FormatDrafts,
  emphasisByRun: ReadonlyMap<string, PendingEmphasis>,
): DocumentParagraphWire {
  const styleId = format.paragraphStyles[paragraph.id]
  const numbering = format.numbering[paragraph.id]
  const paragraphFormat = format.paragraphFormats[paragraph.id]
  if (
    styleId === undefined &&
    !numbering &&
    !paragraphFormat &&
    !paragraph.runs.some((run) => emphasisByRun.has(run.id))
  )
    return paragraph
  return {
    ...paragraph,
    ...(styleId !== undefined
      ? styleId === null
        ? { styleId: undefined }
        : { styleId }
      : {}),
    preservedXmlFragments: paragraphPropertiesFragments(
      paragraph,
      numbering,
      paragraphFormat,
    ),
    runs: paragraph.runs.map((run) => {
      const emphasis = emphasisByRun.get(run.id)
      if (!emphasis) return run
      return {
        ...run,
        preservedXmlFragments: patchFragments(
          run.preservedXmlFragments,
          emphasisXml(run.preservedXmlFragments, emphasis),
          /<w:rPr\b/u,
        ),
      }
    }),
  }
}

function paragraphPropertiesFragments(
  paragraph: DocumentParagraphWire,
  numbering: NumberingDraft | undefined,
  paragraphFormat: ParagraphFormatDraft | undefined,
) {
  if (!numbering && !paragraphFormat) return paragraph.preservedXmlFragments
  const current =
    paragraph.preservedXmlFragments.find((fragment) =>
      /<w:pPr\b/u.test(fragment),
    ) ?? '<w:pPr/>'
  let next = numbering ? numberingXml(current, numbering) : current
  if (paragraphFormat) {
    next = patchParagraphFormatXml(next, paragraphFormat)
  }
  return patchFragments(paragraph.preservedXmlFragments, next, /<w:pPr\b/u)
}

function numberingXml(fragment: string, numbering: NumberingDraft) {
  const base =
    fragment.trim() === '' || /\/\s*>$/u.test(fragment)
      ? '<w:pPr/>'
      : strip(fragment, 'numPr')
  if (numbering.numId === null) return base
  const numPr = `<w:numPr><w:ilvl w:val="${String(numbering.ilvl ?? 0)}"/><w:numId w:val="${numbering.numId}"/></w:numPr>`
  if (/\/\s*>$/u.test(base)) {
    return `${base.replace(/\/\s*>$/u, '>')}${numPr}</w:pPr>`
  }
  return base.replace(/(<\/[^>]+>)$/u, `${numPr}$1`)
}

function emphasisXml(fragments: readonly string[], emphasis: PendingEmphasis) {
  const current =
    fragments.find((fragment) => /<w:rPr\b/u.test(fragment)) ?? '<w:rPr/>'
  return patchRunEmphasisXml(current, emphasis)
}

function strip(fragment: string, localName: string) {
  return fragment.replace(
    new RegExp(
      `<w:${localName}\\b[^>]*?(?:/>|>[\\s\\S]*?</w:${localName}>)`,
      'u',
    ),
    '',
  )
}

function patchFragments(
  fragments: readonly string[],
  next: string,
  match: RegExp,
) {
  const index = fragments.findIndex((fragment) => match.test(fragment))
  if (index === -1) return [...fragments, next]
  return fragments.map((fragment, fragmentIndex) =>
    fragmentIndex === index ? next : fragment,
  )
}
