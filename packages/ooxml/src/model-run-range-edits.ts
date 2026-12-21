import {
  hasSplittableProperties,
  isSplittableRun,
} from './run-revision-eligibility'
import { isWord } from './parts/xml-elements'
import { trackedElementText } from './parts/tracked-change-display'
import { sliceRunRevisionMetadata } from './run-revision-slice'
import { normaliseEditText, type DocumentTextRunWire } from '@scribo/contracts'

import {
  editableTextNodes,
  locateOffset,
  preserveTextOpeningTag,
  type InsertionPoint,
} from './text-offsets'
import { OoxmlError, type OoxmlDocument, type ParagraphAnchor } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { recordSplitRun, type LineageRecorder } from './document-lineage'
import { patchRunEmphasisXml, type RunEmphasis } from './model-property-edits'
import { setOverlayReplacement, parseXmlElements } from './parts/overlay'
import { appendPropertyChange } from './tracked-edit-xml'
import {
  replaceTextRunAtAnchor,
  requiresPreservedXmlSpace,
  wordRunInnerTextXml,
} from './text-run-edit'

export function runPieceXml(
  source: string,
  run: ParagraphAnchor['runs'][number],
  start: InsertionPoint | undefined,
  end: InsertionPoint | undefined,
) {
  if (start && end) {
    return `${openAt(source, run, start)}${textUpTo(source, start.sourceOffset, end)}${closeAt(source, run, end)}`
  }
  if (start) return openedSuffix(source, run, start)
  if (end) return closedPrefix(source, run, end)
  return source.slice(run.runRange.start, run.runRange.end)
}

function closedPrefix(
  source: string,
  run: ParagraphAnchor['runs'][number],
  end: InsertionPoint,
) {
  return `${textUpTo(source, run.runRange.start, end)}${closeAt(source, run, end)}`
}

/**
 * The source up to a cut. A cut can leave the text before it ending in a
 * space, which Word drops unless its element says to keep it.
 */
function textUpTo(source: string, from: number, end: InsertionPoint) {
  const text =
    end.split?.kind === 'run' && end.split.position === 'content'
      ? end.split.textElement
      : undefined
  if (
    !text ||
    text.start < from ||
    !requiresPreservedXmlSpace(source.slice(text.startTagEnd, end.sourceOffset))
  )
    return source.slice(from, end.sourceOffset)
  const opening = source.slice(text.start, text.startTagEnd)
  return `${source.slice(from, text.start)}${preserveTextOpeningTag(opening)}${source.slice(text.startTagEnd, end.sourceOffset)}`
}

function openedSuffix(
  source: string,
  run: ParagraphAnchor['runs'][number],
  start: InsertionPoint,
) {
  return `${openAt(source, run, start)}${source.slice(start.sourceOffset, run.runRange.end)}`
}

function openAt(
  source: string,
  run: ParagraphAnchor['runs'][number],
  point: InsertionPoint,
) {
  const openRun = source.slice(run.runRange.start, run.runRange.startTagEnd)
  const properties = run.runProperties.join('')
  const split = point.split
  if (
    split?.kind === 'run' &&
    split.position === 'content' &&
    split.textElement
  ) {
    return `${openRun}${properties}${preserveTextOpeningTag(
      source.slice(split.textElement.start, split.textElement.startTagEnd),
    )}`
  }
  return `${openRun}${properties}`
}

function closeAt(
  source: string,
  run: ParagraphAnchor['runs'][number],
  point: InsertionPoint,
) {
  const closeRun = source.slice(run.runRange.endTagStart, run.runRange.end)
  const split = point.split
  if (
    split?.kind === 'run' &&
    split.position === 'content' &&
    split.textElement
  ) {
    return `${source.slice(split.textElement.endTagStart, split.textElement.end)}${closeRun}`
  }
  return closeRun
}

export function applyEmphasisXml(xml: string, emphasis: RunEmphasis) {
  const match = xml.match(/<w:rPr\b[^>]*\/>|<w:rPr\b[\s\S]*?<\/w:rPr>/u)
  if (match?.[0] !== undefined) {
    return xml.replace(match[0], patchRunEmphasisXml(match[0], emphasis))
  }
  return xml.replace(/<w:r\b[^>]*>/u, (open) => {
    return `${open}${patchRunEmphasisXml('<w:rPr/>', emphasis)}`
  })
}

export function applyTrackedEmphasisXml(
  xml: string,
  emphasis: RunEmphasis,
  attributes: string,
) {
  const prefix = /^<([^:>\s]+):/u.exec(xml)?.[1] ?? 'w'
  const pattern = new RegExp(
    `<${prefix}:rPr\\b[^>]*/>|<${prefix}:rPr\\b[^>]*>[\\s\\S]*?</${prefix}:rPr>`,
    'u',
  )
  const match = pattern.exec(xml)
  const previous = match?.[0] ?? `<${prefix}:rPr/>`
  const patched = appendPropertyChange(
    patchRunEmphasisXml(previous, emphasis),
    prefix,
    'rPr',
    attributes,
    previous,
  )
  if (match) {
    return `${xml.slice(0, match.index)}${patched}${xml.slice(
      match.index + match[0].length,
    )}`
  }
  const openEnd = xml.indexOf('>')
  if (openEnd === -1) throw new OoxmlError('model-node-not-editable')
  return `${xml.slice(0, openEnd + 1)}${patched}${xml.slice(openEnd + 1)}`
}

export function splitsSurrogate(value: string, offset: number) {
  if (offset <= 0 || offset >= value.length) return false
  const previous = value.charCodeAt(offset - 1)
  const next = value.charCodeAt(offset)
  return (
    previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff
  )
}

export type RunTextReplacement = {
  from: number
  to: number
  text: string
  emphasis?: RunEmphasis
}

export function applyRunTextReplacementRange(
  document: OoxmlDocument,
  paragraph: ParagraphAnchor,
  replacements: readonly RunTextReplacement[],
  lineage?: LineageRecorder,
) {
  const part = requireEditablePart(document, paragraph.partName)
  const source = part.overlay.source
  const text = paragraph.runs.map((run) => run.wire.text).join('')
  const spans: RunTextReplacement[] = []
  for (const replacement of [...replacements].sort(
    (left, right) => left.from - right.from || right.to - left.to,
  )) {
    if (
      replacement.from < 0 ||
      replacement.to > text.length ||
      replacement.from >= replacement.to ||
      splitsSurrogate(text, replacement.from) ||
      splitsSurrogate(text, replacement.to)
    ) {
      throw new OoxmlError('invalid-document-edit')
    }
    const previous = spans.at(-1)
    if (previous && previous.to > replacement.from) continue
    spans.push(replacement)
  }
  if (spans.length === 0) return

  const usedIds = new Set(
    document.model.stories.flatMap((story) =>
      story.paragraphs.flatMap((item) => [
        item.id,
        ...item.runs.map((run) => run.id),
      ]),
    ),
  )
  const nextId = () => {
    let sequence = 1
    let id = `text-edit-${String(sequence).padStart(6, '0')}`
    while (usedIds.has(id)) {
      sequence += 1
      id = `text-edit-${String(sequence).padStart(6, '0')}`
    }
    usedIds.add(id)
    return id
  }

  const pending: Array<{
    runIndex: number
    xml: string
    wires: DocumentTextRunWire[]
    originParts: Array<{ run: DocumentTextRunWire; from: number; to: number }>
  }> = []
  let runStart = 0
  paragraph.runs.forEach((run, runIndex) => {
    const runEnd = runStart + run.wire.text.length
    const hits = spans
      .filter(
        (span) => Math.max(span.from, runStart) < Math.min(span.to, runEnd),
      )
      .map((span) => ({
        localFrom: Math.max(span.from, runStart) - runStart,
        localTo: Math.min(span.to, runEnd) - runStart,
        text: span.text,
        emphasis: span.emphasis,
      }))
    if (hits.length === 1) {
      const hit = hits[0]!
      if (
        hit.localFrom === 0 &&
        hit.localTo === run.wire.text.length &&
        !hit.emphasis &&
        isSplittableRun(source, run)
      ) {
        if (!replaceTextRunAtAnchor(document, run, hit.text)) {
          throw new OoxmlError('model-node-not-editable')
        }
        runStart = runEnd
        return
      }
    }
    if (hits.length > 0) {
      pending.push({
        runIndex,
        ...splitReplacedRun(source, paragraph, run, runStart, hits, nextId),
      })
    }
    runStart = runEnd
  })

  for (const item of pending.reverse()) {
    const run = paragraph.runs[item.runIndex]
    if (!run) throw new OoxmlError('invalid-document-edit')
    if (lineage) recordSplitRun(lineage, run.wire, item.originParts)
    setOverlayReplacement(part.overlay, `${run.wire.id}:redact`, {
      start: run.runRange.start,
      end: run.runRange.end,
      value: item.xml,
    })
    paragraph.wire.runs.splice(item.runIndex, 1, ...item.wires)
    part.dirty = true
  }
}

function splitReplacedRun(
  source: string,
  paragraph: ParagraphAnchor,
  run: ParagraphAnchor['runs'][number],
  runStart: number,
  hits: Array<{
    localFrom: number
    localTo: number
    text: string
    emphasis?: RunEmphasis
  }>,
  nextId: () => string,
) {
  const bounds = new Set<number>([0, run.wire.text.length])
  for (const hit of hits) {
    bounds.add(hit.localFrom)
    bounds.add(hit.localTo)
  }
  const ordered = [...bounds].sort((left, right) => left - right)
  const cuts = new Map<number, InsertionPoint>()
  for (const bound of ordered) {
    if (bound === 0 || bound === run.wire.text.length) continue
    cuts.set(
      bound,
      locateOffset(
        source,
        paragraph,
        runStart + bound,
        hits.some((hit) => hit.localFrom === bound),
      ),
    )
  }
  const openRun = source.slice(run.runRange.start, run.runRange.startTagEnd)
  const prefix = /^<([^:>\s]+):/u.exec(openRun)?.[1] ?? 'w'
  const properties = run.runProperties.join('')
  const closeRun = source.slice(run.runRange.endTagStart, run.runRange.end)
  const fragments = [...run.wire.preservedXmlFragments]
  const runXml = source.slice(run.runRange.start, run.runRange.end)
  const elements = parseWrappedRun(source, runXml)
  const textNodes = editableTextNodes(run).map(({ range }) => ({
    start: range.start - run.runRange.start,
    end: range.end - run.runRange.start,
  }))
  const controls = elements.filter(
    (element) =>
      element.depth === 1 &&
      ['tab', 'cr', 'br'].some((name) => isWord(element, name)) &&
      !textNodes.some(
        (node) => node.start < element.end && element.start < node.end,
      ),
  )
  const parts: Array<{
    xml: string
    text: string
    metadata?: ReturnType<typeof sliceRunRevisionMetadata>
  }> = []
  for (let index = 0; index < ordered.length - 1; index += 1) {
    const start = ordered[index]!
    const end = ordered[index + 1]!
    const startCut = start === 0 ? undefined : cuts.get(start)
    const endCut = end === run.wire.text.length ? undefined : cuts.get(end)
    const hit = hits.find(
      (candidate) => candidate.localFrom <= start && end <= candidate.localTo,
    )
    if (!hit) {
      parts.push({
        xml: runPieceXml(source, run, startCut, endCut),
        text: run.wire.text.slice(start, end),
      })
      continue
    }
    const from =
      (startCut?.sourceOffset ?? run.runRange.startTagEnd) - run.runRange.start
    const to =
      (endCut?.sourceOffset ?? run.runRange.endTagStart) - run.runRange.start
    const textStart = Math.max(
      from,
      textNodes.find((node) => node.end > from)?.start ?? to,
    )
    const kept = controls.filter(
      (control) => control.start >= from && control.end <= to,
    )
    const leading = kept.filter((control) => control.end <= textStart)
    const trailing = kept.slice(leading.length)
    const lines = normaliseEditText(hit.text).split('\n')
    const tokensOf = (items: typeof kept, offset: number, textIndex: number) =>
      elements
        .filter(
          (element) =>
            ['tab', 'cr', 'br'].some((name) => isWord(element, name)) &&
            items.some(
              (item) => item.start <= element.start && element.end <= item.end,
            ),
        )
        .map((element) => ({
          kind: 'retained' as const,
          offset,
          textIndex,
          text: trackedElementText(runXml, element),
        }))
    const xmlOf = (items: typeof kept) =>
      items.map((item) => runXml.slice(item.start, item.end)).join('')
    const propertiesXml = hit.emphasis
      ? patchRunEmphasisXml(properties, hit.emphasis)
      : properties
    let offset = 0
    parts.push({
      xml: `${openRun}${propertiesXml}${xmlOf(leading)}${wordRunInnerTextXml(prefix, hit.text)}${xmlOf(trailing)}${closeRun}`,
      text: hit.text,
      metadata:
        kept.length === 0 &&
        lines.length === 1 &&
        hasSplittableProperties(run.runProperties)
          ? { textRevisionEligible: true }
          : {
              textRevisionEligible: false,
              textRevisionTokens: [
                ...tokensOf(leading, 0, 0),
                ...tokensOf(trailing, hit.text.length, lines.length),
              ],
              textRevisionTextRanges: lines.map((line) => {
                const range = { from: offset, to: offset + line.length }
                offset = range.to + 1
                return range
              }),
            },
    })
  }
  const wires = parts.map((part, index) => ({
    id: index === 0 ? run.wire.id : nextId(),
    ...(run.wire.styleId ? { styleId: run.wire.styleId } : {}),
    ...(run.wire.hyperlinkTarget
      ? { hyperlinkTarget: run.wire.hyperlinkTarget }
      : {}),
    ...(part.metadata ??
      sliceRunRevisionMetadata(
        run.wire,
        ordered[index] ?? 0,
        ordered[index + 1] ?? run.wire.text.length,
        run.wire.preservedXmlFragments,
        'both',
      )),
    text: part.text,
    preservedXmlFragments: [...fragments],
  }))
  return {
    xml: parts.map((part) => part.xml).join(''),
    wires,
    // SAFETY: `wires` is built one per `parts` entry, and `ordered` is the
    originParts: parts.map((part, index) => ({
      run: wires[index] as DocumentTextRunWire,
      from: ordered[index] as number,
      to: ordered[index + 1] as number,
    })),
  }
}

export function parseWrappedRun(partSource: string, runXml: string) {
  const declarationEnd = partSource.startsWith('<?xml')
    ? partSource.indexOf('?>') + 2
    : 0
  const rootStart = partSource.indexOf('<', declarationEnd)
  const head = partSource.slice(rootStart, partSource.indexOf('>', rootStart))
  const declarations =
    head.match(/xmlns(?::[\w.-]+)?="[^"]*"/gu)?.join(' ') ?? ''
  const open = `<obiter-run ${declarations}>`
  const shift = open.length
  return parseXmlElements(`${open}${runXml}</obiter-run>`).map((element) => ({
    ...element,
    depth: element.depth - 1,
    start: element.start - shift,
    startTagEnd: element.startTagEnd - shift,
    endTagStart: element.endTagStart - shift,
    end: element.end - shift,
  }))
}
