import type {
  DocumentEditRun,
  DocumentModelWire,
  DocumentParagraphWire,
  DocumentTextRunWire,
} from '@scribo/contracts'

import type { OoxmlDocument, ParagraphAnchor } from './model'
import {
  recordInsertedParagraph,
  recordDeletedParagraph,
  type LineageRecorder,
} from './document-lineage'
import { requireEditablePart } from './model-edit-overlay'
import type { ParagraphFormat } from './model-property-edits'
import { withParagraphMark } from './paragraph-mark'
import { resolveParagraphNumbering } from './numbering-edits'
import { escapeXmlAttribute, setOverlayReplacement } from './parts/overlay'
import { wordRunInnerTextXml } from './text-run-edit'

export function insertParagraphAfter(
  document: OoxmlDocument,
  story: DocumentModelWire['stories'][number],
  anchor: ParagraphAnchor,
  runs: readonly DocumentEditRun[],
  styleId: string | null | undefined,
  offset: number,
  xml: {
    prefix: string
    wrapRun?: (run: string) => string
    paragraphFormat?: ParagraphFormat
    position?: 'after' | 'before'
    /** Records that the paragraph's mark was added. */
    mark?: string
  } = { prefix: 'w' },
  lineage?: {
    recorder: LineageRecorder
    operationIndex: number
    intentId?: string
  },
) {
  const part = requireEditablePart(document, anchor.partName)
  const paragraphId = allocateModelId(document, 'para-edit')
  const wireRuns: DocumentTextRunWire[] = runs.map((run) => ({
    id: allocateModelId(document, 'text-edit'),
    ...(run.styleId ? { styleId: run.styleId } : {}),
    text: run.text,
    preservedXmlFragments: [],
  }))
  const paragraph: DocumentParagraphWire = {
    id: paragraphId,
    ...(styleId ? { styleId } : {}),
    runs: wireRuns,
    preservedXmlFragments: [],
  }
  const index = story.paragraphs.indexOf(anchor.wire)
  const at = xml.position === 'before' ? index + offset : index + 1 + offset
  story.paragraphs.splice(at, 0, paragraph)
  const look = insertParagraphPropertiesXml(
    xml.prefix,
    styleId,
    resolvedInsertFormat(document, xml.paragraphFormat),
  )
  const properties =
    xml.mark === undefined
      ? look
      : withParagraphMark(look || `<${xml.prefix}:pPr/>`, xml.prefix, xml.mark)
  const runFragment = runs
    .map((run) => {
      const propertiesXml = insertRunPropertiesXml(xml.prefix, run)
      return `<${xml.prefix}:r>${propertiesXml}${wordRunInnerTextXml(xml.prefix, run.text)}</${xml.prefix}:r>`
    })
    .join('')
  const offsetPoint =
    xml.position === 'before'
      ? anchor.paragraphRange.start
      : anchor.paragraphRange.end
  setOverlayReplacement(part.overlay, `${paragraphId}:insert`, {
    start: offsetPoint,
    end: offsetPoint,
    value: `<${xml.prefix}:p>${properties}${xml.wrapRun?.(runFragment) ?? runFragment}</${xml.prefix}:p>`,
  })
  part.dirty = true
  if (lineage) {
    recordInsertedParagraph(
      lineage.recorder,
      paragraph,
      lineage.operationIndex,
      lineage.intentId,
    )
  }
  return paragraph
}

export function deleteParagraph(
  document: OoxmlDocument,
  story: DocumentModelWire['stories'][number],
  anchor: ParagraphAnchor,
  lineage?: { recorder: LineageRecorder; operationIndex: number },
) {
  const part = requireEditablePart(document, anchor.partName)
  setOverlayReplacement(part.overlay, `${anchor.wire.id}:delete`, {
    start: anchor.paragraphRange.start,
    end: anchor.paragraphRange.end,
    value: '',
  })
  story.paragraphs.splice(story.paragraphs.indexOf(anchor.wire), 1)
  part.dirty = true
  if (lineage) {
    recordDeletedParagraph(
      lineage.recorder,
      anchor.wire,
      lineage.operationIndex,
    )
  }
}

const allocatedSequences = new WeakMap<OoxmlDocument, Map<string, number>>()

/** An id no part of the document has. Ids already given out are not reused. */
export function allocateModelId(document: OoxmlDocument, prefix: string) {
  let sequences = allocatedSequences.get(document)
  if (!sequences) {
    sequences = new Map()
    allocatedSequences.set(document, sequences)
  }
  const last = sequences.get(prefix) ?? highestSequence(document, `${prefix}-`)
  sequences.set(prefix, last + 1)
  return `${prefix}-${String(last + 1).padStart(6, '0')}`
}

function highestSequence(document: OoxmlDocument, prefix: string): number {
  let highest = 0
  const read = (id: string) => {
    if (!id.startsWith(prefix)) return
    const sequence = Number.parseInt(id.slice(prefix.length), 10)
    if (sequence > highest) highest = sequence
  }
  for (const story of document.model.stories)
    for (const paragraph of story.paragraphs) {
      read(paragraph.id)
      for (const run of paragraph.runs) read(run.id)
    }
  return highest
}

function resolvedInsertFormat(
  document: OoxmlDocument,
  format: ParagraphFormat | undefined,
): ParagraphFormat | undefined {
  const numbering = format?.numbering
  if (!format || !numbering) return format
  const resolved = resolveParagraphNumbering(document, numbering)
  if (resolved.numId === null) {
    const { numbering: _numbering, ...rest } = format
    return rest
  }
  return {
    ...format,
    numbering: {
      numId: resolved.numId,
      ilvl: resolved.ilvl ?? numbering.ilvl,
    },
  }
}

function insertParagraphPropertiesXml(
  prefix: string,
  styleId: string | null | undefined,
  format: ParagraphFormat | undefined,
) {
  const children: string[] = []
  if (styleId) {
    children.push(
      `<${prefix}:pStyle ${prefix}:val="${escapeXmlAttribute(styleId)}"/>`,
    )
  }
  if (format?.numbering) {
    children.push(
      `<${prefix}:numPr><${prefix}:ilvl ${prefix}:val="${String(format.numbering.ilvl)}"/>` +
        `<${prefix}:numId ${prefix}:val="${escapeXmlAttribute(format.numbering.numId)}"/></${prefix}:numPr>`,
    )
  }
  if (
    format?.spaceBefore != null ||
    format?.spaceAfter != null ||
    format?.lineSpacing
  ) {
    const attrs: string[] = []
    if (format.spaceBefore != null) {
      attrs.push(`${prefix}:before="${String(format.spaceBefore)}"`)
    }
    if (format.spaceAfter != null) {
      attrs.push(`${prefix}:after="${String(format.spaceAfter)}"`)
    }
    if (format.lineSpacing) {
      attrs.push(`${prefix}:line="${String(format.lineSpacing.line)}"`)
      if (format.lineSpacing.lineRule) {
        attrs.push(`${prefix}:lineRule="${format.lineSpacing.lineRule}"`)
      }
    }
    children.push(`<${prefix}:spacing ${attrs.join(' ')}/>`)
  }
  if (format?.indentation) {
    const indent = format.indentation
    const attrs: string[] = []
    for (const key of ['left', 'right', 'firstLine', 'hanging'] as const) {
      const value = indent[key]
      if (value != null) attrs.push(`${prefix}:${key}="${String(value)}"`)
    }
    if (attrs.length > 0) {
      children.push(`<${prefix}:ind ${attrs.join(' ')}/>`)
    }
  }
  if (format?.alignment) {
    children.push(
      `<${prefix}:jc ${prefix}:val="${escapeXmlAttribute(format.alignment)}"/>`,
    )
  }
  return children.length === 0
    ? ''
    : `<${prefix}:pPr>${children.join('')}</${prefix}:pPr>`
}

export function insertRunPropertiesXml(prefix: string, run: DocumentEditRun) {
  const children: string[] = []
  if (run.styleId) {
    children.push(
      `<${prefix}:rStyle ${prefix}:val="${escapeXmlAttribute(run.styleId)}"/>`,
    )
  }
  if (run.fontFamily) {
    const name = escapeXmlAttribute(run.fontFamily)
    children.push(
      `<${prefix}:rFonts ${prefix}:ascii="${name}" ${prefix}:hAnsi="${name}"/>`,
    )
  }
  if (run.bold === true) children.push(`<${prefix}:b/>`)
  if (run.bold === false) children.push(`<${prefix}:b ${prefix}:val="0"/>`)
  if (run.italic === true) children.push(`<${prefix}:i/>`)
  if (run.italic === false) children.push(`<${prefix}:i ${prefix}:val="0"/>`)
  if (run.strikethrough === true) children.push(`<${prefix}:strike/>`)
  if (run.strikethrough === false) {
    children.push(`<${prefix}:strike ${prefix}:val="0"/>`)
  }
  if (run.smallCaps === true) children.push(`<${prefix}:smallCaps/>`)
  if (run.smallCaps === false) {
    children.push(`<${prefix}:smallCaps ${prefix}:val="0"/>`)
  }
  if (run.colour) {
    children.push(
      `<${prefix}:color ${prefix}:val="${escapeXmlAttribute(run.colour)}"/>`,
    )
  }
  if (run.fontSize != null) {
    children.push(`<${prefix}:sz ${prefix}:val="${String(run.fontSize)}"/>`)
    children.push(`<${prefix}:szCs ${prefix}:val="${String(run.fontSize)}"/>`)
  }
  if (run.highlight) {
    children.push(
      `<${prefix}:highlight ${prefix}:val="${escapeXmlAttribute(run.highlight)}"/>`,
    )
  }
  if (run.underline === true) {
    children.push(`<${prefix}:u ${prefix}:val="single"/>`)
  }
  if (run.underline === false) {
    children.push(`<${prefix}:u ${prefix}:val="none"/>`)
  }
  if (run.vertAlign) {
    children.push(
      `<${prefix}:vertAlign ${prefix}:val="${escapeXmlAttribute(run.vertAlign)}"/>`,
    )
  }
  return children.length === 0
    ? ''
    : `<${prefix}:rPr>${children.join('')}</${prefix}:rPr>`
}
