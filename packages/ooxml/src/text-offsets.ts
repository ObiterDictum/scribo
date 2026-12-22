import {
  OoxmlError,
  type ParagraphAnchor,
  type TextRunAnchor,
  type XmlElementRange,
} from './model'
import type { OverlayReplacement, XmlOverlay } from './parts/overlay'
import { decodeXmlReferences } from './xml-lexemes'

type RunSplitPoint = {
  kind: 'run'
  run: TextRunAnchor
  textElement?: XmlElementRange
  position: 'content' | 'before-element' | 'after-element'
}
type EmptyParagraphSplitPoint = {
  kind: 'empty-paragraph'
  paragraph: XmlElementRange
}
export type SplitPoint = RunSplitPoint | EmptyParagraphSplitPoint
export type InsertionPoint = {
  sourceOffset: number
  split?: SplitPoint
}

export function locateOffset(
  source: string,
  paragraph: ParagraphAnchor,
  offset: number,
  afterBoundaryContent = false,
): InsertionPoint {
  const totalLength = paragraph.runs.reduce(
    (length, run) => length + run.wire.text.length,
    0,
  )
  if (offset === totalLength) {
    const { paragraphRange } = paragraph
    if (
      totalLength === 0 &&
      paragraphRange.startTagEnd === paragraphRange.endTagStart &&
      paragraphRange.startTagEnd === paragraphRange.end
    ) {
      return {
        sourceOffset: paragraphRange.start,
        split: { kind: 'empty-paragraph', paragraph: paragraphRange },
      }
    }
    return { sourceOffset: paragraphRange.endTagStart }
  }

  let runStart = 0
  for (const run of paragraph.runs) {
    const runEnd = runStart + run.wire.text.length
    if (run.wire.text.length > 0 && offset === runStart) {
      return { sourceOffset: run.runRange.start }
    }
    if (offset > runStart && offset < runEnd) {
      return locateInsideRun(
        source,
        run,
        offset - runStart,
        afterBoundaryContent,
      )
    }
    runStart = runEnd
  }
  throw new OoxmlError('comment-anchor-unresolved')
}

export type EditableTextNode = {
  range: XmlElementRange
  textBreak: boolean
  tab?: boolean
}

export function editableTextNodes(run: TextRunAnchor): EditableTextNode[] {
  return [
    ...run.textElements.map((range) => ({ range, textBreak: false })),
    ...run.textTabs.map((range) => ({ range, textBreak: false, tab: true })),
    ...run.textBreaks.map((range) => ({ range, textBreak: true })),
  ].sort((left, right) => left.range.start - right.range.start)
}

function locateInsideRun(
  source: string,
  run: TextRunAnchor,
  localOffset: number,
  afterBoundaryContent: boolean,
): InsertionPoint {
  const nodes = editableTextNodes(run).map((node) => ({
    ...node,
    raw:
      node.textBreak || node.tab
        ? ''
        : source.slice(node.range.startTagEnd, node.range.endTagStart),
  }))
  const decoded = nodes.map((node) => ({
    ...node,
    text: node.textBreak
      ? '\n'
      : node.tab
        ? '\t'
        : decodeXmlReferences(node.raw),
  }))
  if (decoded.map((node) => node.text).join('') !== run.wire.text) {
    throw new OoxmlError('comment-anchor-unresolved')
  }

  let textStart = 0
  for (const node of decoded) {
    const textEnd = textStart + node.text.length
    if (localOffset === textStart) {
      return {
        sourceOffset: node.range.start,
        split: {
          kind: 'run',
          run,
          textElement: node.range,
          position: 'before-element',
        },
      }
    }
    if (
      !node.textBreak &&
      !node.tab &&
      localOffset > textStart &&
      localOffset < textEnd
    ) {
      return {
        sourceOffset:
          node.range.startTagEnd +
          rawOffsetAtDecodedBoundary(node.raw, localOffset - textStart),
        split: {
          kind: 'run',
          run,
          textElement: node.range,
          position: 'content',
        },
      }
    }
    if (localOffset === textEnd && !afterBoundaryContent) {
      return {
        sourceOffset: node.range.end,
        split: {
          kind: 'run',
          run,
          textElement: node.range,
          position: 'after-element',
        },
      }
    }
    textStart = textEnd
  }
  throw new OoxmlError('comment-anchor-unresolved')
}

export function rawOffsetAtDecodedBoundary(raw: string, boundary: number) {
  let rawOffset = 0
  let decodedOffset = 0
  while (decodedOffset < boundary) {
    if (raw[rawOffset] === '&') {
      const end = raw.indexOf(';', rawOffset + 1)
      if (end === -1) throw new OoxmlError('comment-anchor-unresolved')
      const decoded = decodeXmlReferences(raw.slice(rawOffset, end + 1))
      if (decodedOffset + decoded.length > boundary) {
        throw new OoxmlError('comment-anchor-unresolved')
      }
      decodedOffset += decoded.length
      rawOffset = end + 1
    } else {
      decodedOffset += 1
      rawOffset += 1
    }
  }
  return rawOffset
}

export function preserveTextOpeningTag(opening: string) {
  const xmlSpace = /\s+xml:space\s*=\s*(["'])[^"']*\1/u
  if (xmlSpace.test(opening)) {
    return opening.replace(xmlSpace, ' xml:space="preserve"')
  }
  return opening.replace(/>$/u, ' xml:space="preserve">')
}

const TEXT_SPACE_KEY = 'text-space:'

export function isTextSpaceKey(key: string) {
  return key.startsWith(TEXT_SPACE_KEY)
}

/**
 * Splitting text can leave a space at the end of its first half, which Word
 * drops unless the element says to keep it. The change to the opening tag.
 */
export function splitTextSpace(
  source: string,
  point: InsertionPoint,
): OverlayReplacement | undefined {
  const text = point.split?.kind === 'run' ? point.split.textElement : undefined
  if (
    !text ||
    point.split?.kind !== 'run' ||
    point.split.position !== 'content'
  )
    return undefined
  const head = source.slice(text.startTagEnd, point.sourceOffset)
  if (!/^\s|\s$/u.test(head)) return undefined
  const opening = source.slice(text.start, text.startTagEnd)
  const value = preserveTextOpeningTag(opening)
  return value === opening
    ? undefined
    : { start: text.start, end: text.startTagEnd, value }
}

export function keepSplitTextSpace(overlay: XmlOverlay, point: InsertionPoint) {
  const kept = splitTextSpace(overlay.source, point)
  if (kept)
    overlay.replacements.set(`${TEXT_SPACE_KEY}${String(kept.start)}`, kept)
}
