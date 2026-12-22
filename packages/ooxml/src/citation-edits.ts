import {
  citationInstruction,
  readCitationInstruction,
  type CitationRun,
  type DocumentCitation,
  type DocumentEditOperation,
  type DocumentTextRunWire,
} from '@scribo/contracts'

import { touchParagraph, type LineageRecorder } from './document-lineage'
import { fieldSpans } from './field-spans'
import { insertFootnote, type InlineContent } from './footnote-edits'
import { OoxmlError, type OoxmlDocument, type ParagraphAnchor } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { allocateModelId } from './model-paragraph-edits'
import { patchRunEmphasisXml } from './model-property-edits'
import {
  escapeXmlText,
  parseXmlElements,
  setOverlayReplacement,
} from './parts/overlay'
import { isWord } from './parts/xml-elements'
import { spliceInlineXml, spliceRunWires } from './structure-splice'
import { wordRunInnerTextXml } from './text-run-edit'

type Lineage = { recorder: LineageRecorder; operationIndex: number }
type UpdateCitation = Extract<
  DocumentEditOperation,
  { type: 'update_citation' }
>
type InsertCitation = Extract<
  DocumentEditOperation,
  { type: 'insert_citation' }
>

/** Adds a citation as a Word field, so its parts stay with the document. */
export function insertCitation(
  document: OoxmlDocument,
  paragraph: ParagraphAnchor,
  operation: InsertCitation,
  occurrence: number,
  lineage?: Lineage,
) {
  const { offset, citation, runs } = operation
  if (paragraph.hasTrackedChanges) {
    throw new OoxmlError('model-node-not-editable')
  }
  if (operation.placement === 'footnote') {
    insertFootnote(
      document,
      paragraph,
      offset,
      '',
      occurrence,
      lineage,
      joined([
        plainRun(document, ' '),
        citationField(document, citation, runs, ''),
        plainRun(document, '.'),
      ]),
    )
    return
  }
  const part = requireEditablePart(document, paragraph.partName)
  const field = citationField(
    document,
    citation,
    runs,
    propertiesAt(paragraph, offset),
  )
  spliceInlineXml(
    part.overlay,
    paragraph,
    offset,
    field.xml,
    `${paragraph.wire.id}:citation:${String(occurrence)}`,
  )
  part.dirty = true
  spliceRunWires(
    paragraph.wire,
    offset,
    field.runs,
    () => allocateModelId(document, 'text-edit'),
    lineage?.recorder,
  )
  if (lineage) recordNewRuns(lineage.recorder, field.runs)
}

/** Rewrites a citation where it stands, wherever in the document it is. */
export function updateCitation(
  document: OoxmlDocument,
  { citation, runs, occurrence }: UpdateCitation,
  lineage?: Lineage,
) {
  let earlier = 0
  for (const story of document.model.stories) {
    if (story.kind !== 'document' && story.kind !== 'footnotes') continue
    const part = requireEditablePart(document, story.partName)
    const { source } = part.overlay
    const spans = fieldSpans(parseXmlElements(source), source).filter(
      (item) => readCitationInstruction(item.instruction)?.id === citation.id,
    )
    const span = spans[occurrence - earlier]
    earlier += spans.length
    if (!span) continue
    const first = span.begin?.parent
    const last = span.end?.parent
    const paragraph = [...document.paragraphAnchors.values()].find(
      (item) =>
        item.partName === story.partName &&
        item.paragraphRange.start === span.beginParagraph?.start,
    )
    if (
      !first ||
      !last ||
      !paragraph ||
      paragraph.hasTrackedChanges ||
      !isWord(first, 'r') ||
      !isWord(last, 'r') ||
      first.parent !== span.beginParagraph ||
      last.parent !== span.beginParagraph
    ) {
      throw new OoxmlError('model-node-not-editable')
    }
    const range = { start: first.start, end: last.end }
    for (const pending of part.overlay.replacements.values()) {
      if (pending.start < range.end && pending.end > range.start) {
        throw new OoxmlError('invalid-document-edit')
      }
    }
    const replaced = paragraph.runs.filter(
      (run) =>
        run.runRange.start >= range.start && run.runRange.end <= range.end,
    )
    const field = citationField(
      document,
      citation,
      runs,
      replaced.find((run) => run.wire.text !== '')?.runProperties.join('') ??
        '',
    )
    setOverlayReplacement(part.overlay, `citation:${String(range.start)}`, {
      ...range,
      value: field.xml,
    })
    part.dirty = true
    const ids = new Set(replaced.map((run) => run.wire.id))
    const { wire } = paragraph
    const at = wire.runs.findIndex((run) => ids.has(run.id))
    const kept = wire.runs.filter((run) => !ids.has(run.id))
    kept.splice(at === -1 ? kept.length : at, 0, ...field.runs)
    wire.runs = kept
    if (lineage) {
      touchParagraph(lineage.recorder, wire, lineage.operationIndex)
      recordNewRuns(lineage.recorder, field.runs)
    }
    return
  }
  throw new OoxmlError('model-node-not-found')
}

function recordNewRuns(
  recorder: LineageRecorder,
  runs: readonly DocumentTextRunWire[],
) {
  for (const run of runs) {
    recorder.runOrigins.set(run, [
      { fromRunId: null, fromOffset: 0, toOffset: 0 },
    ])
  }
}

function propertiesAt(paragraph: ParagraphAnchor, offset: number) {
  let end = 0
  for (const run of paragraph.runs) {
    end += run.wire.text.length
    if (run.wire.text !== '' && end >= offset) return run.runProperties.join('')
  }
  return ''
}

function citationField(
  document: OoxmlDocument,
  citation: DocumentCitation,
  runs: readonly CitationRun[],
  properties: string,
): InlineContent {
  const marker = (type: string) => `<w:fldChar w:fldCharType="${type}"/>`
  const instruction = escapeXmlText(citationInstruction(citation))
  return joined([
    markupRun(document, marker('begin')),
    markupRun(
      document,
      `<w:instrText xml:space="preserve">${instruction}</w:instrText>`,
    ),
    markupRun(document, marker('separate')),
    ...runs.map((run) =>
      plainRun(document, run.text, runProperties(properties, run)),
    ),
    markupRun(document, marker('end')),
  ])
}

function runProperties(properties: string, run: CitationRun) {
  const patched = patchRunEmphasisXml(properties, {
    italic: run.italic ? true : null,
  })
  return /^<w:rPr\s*(?:\/>|>\s*<\/w:rPr>)$/u.test(patched) ? '' : patched
}

function markupRun(document: OoxmlDocument, xml: string): InlineContent {
  return {
    xml: `<w:r>${xml}</w:r>`,
    runs: [
      {
        id: allocateModelId(document, 'text-edit'),
        text: '',
        preservedXmlFragments: [xml],
      },
    ],
  }
}

function plainRun(
  document: OoxmlDocument,
  text: string,
  properties = '',
): InlineContent {
  return {
    xml: `<w:r>${properties}${wordRunInnerTextXml('w', text)}</w:r>`,
    runs: [
      {
        id: allocateModelId(document, 'text-edit'),
        text,
        preservedXmlFragments: properties ? [properties] : [],
      },
    ],
  }
}

function joined(parts: readonly InlineContent[]): InlineContent {
  return {
    xml: parts.map((part) => part.xml).join(''),
    runs: parts.flatMap((part) => part.runs),
  }
}
