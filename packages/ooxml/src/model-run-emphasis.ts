import { sliceRunRevisionMetadata } from './run-revision-slice'
import type { DocumentTextRunWire } from '@scribo/contracts'

import { locateOffset } from './text-offsets'
import {
  OoxmlError,
  type OoxmlDocument,
  type ParagraphAnchor,
  type TextRunAnchor,
} from './model'
import { requireEditablePart } from './model-edit-overlay'
import { recordSplitRun, type LineageRecorder } from './document-lineage'
import {
  applyEmphasisXml,
  applyTrackedEmphasisXml,
  runPieceXml,
  splitsSurrogate,
} from './model-run-range-edits'
import {
  patchRunEmphasisXml,
  setRunEmphasis,
  type RunEmphasis,
} from './model-property-edits'
import { appendPropertyChange } from './tracked-edit-xml'
import { setOverlayReplacement, type XmlOverlay } from './parts/overlay'
import { hasPendingBreakSplice } from './run-break-splices'
import { effectiveRunView, runHasPendingOverlay } from './run-effective'

export type RunEmphasisRange = RunEmphasis & { from: number; to: number }

type RunSplitView = {
  source: string
  run: TextRunAnchor
  paragraph: ParagraphAnchor
  offsetBase: number
  fragments: readonly string[]
  consumedKeys: readonly string[]
}

export function applyRunEmphasisRanges(
  document: OoxmlDocument,
  paragraph: ParagraphAnchor,
  ranges: readonly RunEmphasisRange[],
  lineage?: LineageRecorder,
) {
  const part = requireEditablePart(document, paragraph.partName)
  const text = paragraph.runs.map((run) => run.wire.text).join('')
  for (const range of ranges) {
    if (
      range.from < 0 ||
      range.to > text.length ||
      range.from >= range.to ||
      splitsSurrogate(text, range.from) ||
      splitsSurrogate(text, range.to)
    ) {
      throw new OoxmlError('invalid-document-edit')
    }
  }

  const nextId = textRunIdAllocator(document)
  const pending: Array<{
    runIndex: number
    xml: string
    wires: DocumentTextRunWire[]
    originParts: Array<{ run: DocumentTextRunWire; from: number; to: number }>
    consumedKeys: readonly string[]
  }> = []
  let runStart = 0
  paragraph.runs.forEach((run, runIndex) => {
    const runEnd = runStart + run.wire.text.length
    const local = ranges
      .map((range) => ({
        from: Math.max(range.from, runStart) - runStart,
        to: Math.min(range.to, runEnd) - runStart,
        emphasis: range,
      }))
      .filter((range) => range.from < range.to)
    if (local.length > 0) {
      const length = run.wire.text.length
      if (
        local.every((range) => range.from === 0 && range.to === length) &&
        !hasPendingBreakSplice(part.overlay, run.runRange)
      ) {
        setRunEmphasis(
          document,
          run,
          mergeRunEmphasis(local.map((range) => range.emphasis)),
        )
      } else {
        const materialise = runHasPendingOverlay(part.overlay, run)
        pending.push({
          runIndex,
          ...splitRun(
            part.overlay,
            run,
            paragraph,
            runStart,
            local,
            materialise,
            nextId,
          ),
        })
      }
    }
    runStart = runEnd
  })

  const consumedKeys = pending.flatMap((item) => item.consumedKeys)
  for (const key of consumedKeys) part.overlay.replacements.delete(key)
  for (const item of pending.reverse()) {
    const run = paragraph.runs[item.runIndex]
    if (!run) throw new OoxmlError('invalid-document-edit')
    if (lineage) recordSplitRun(lineage, run.wire, item.originParts)
    setOverlayReplacement(part.overlay, `${run.wire.id}:split`, {
      start: run.runRange.start,
      end: run.runRange.end,
      value: item.xml,
    })
    paragraph.wire.runs.splice(item.runIndex, 1, ...item.wires)
    part.dirty = true
  }
}

export function applyTrackedRunEmphasisRanges(
  document: OoxmlDocument,
  paragraph: ParagraphAnchor,
  ranges: readonly RunEmphasisRange[],
  tracked: {
    setRunEmphasis(anchor: TextRunAnchor, emphasis: RunEmphasis): void
    changeAttributes(prefix: string): string
  },
  lineage?: LineageRecorder,
) {
  const part = requireEditablePart(document, paragraph.partName)
  const text = paragraph.runs.map((run) => run.wire.text).join('')
  for (const range of ranges) {
    if (
      range.from < 0 ||
      range.to > text.length ||
      range.from >= range.to ||
      splitsSurrogate(text, range.from) ||
      splitsSurrogate(text, range.to)
    ) {
      throw new OoxmlError('invalid-document-edit')
    }
  }

  const nextId = textRunIdAllocator(document)
  const pending: Array<{
    runIndex: number
    xml: string
    wires: DocumentTextRunWire[]
    originParts: Array<{ run: DocumentTextRunWire; from: number; to: number }>
  }> = []
  let runStart = 0
  paragraph.runs.forEach((run, runIndex) => {
    const runEnd = runStart + run.wire.text.length
    const local = ranges
      .map((range) => ({
        from: Math.max(range.from, runStart) - runStart,
        to: Math.min(range.to, runEnd) - runStart,
        emphasis: range,
      }))
      .filter((range) => range.from < range.to)
    if (local.length > 0) {
      const length = run.wire.text.length
      if (hasPendingBreakSplice(part.overlay, run.runRange)) {
        throw new OoxmlError('model-node-not-editable')
      }
      if (local.every((range) => range.from === 0 && range.to === length)) {
        tracked.setRunEmphasis(
          run,
          mergeRunEmphasis(local.map((range) => range.emphasis)),
        )
      } else {
        if (runHasPendingOverlay(part.overlay, run)) {
          throw new OoxmlError('model-node-not-editable')
        }
        pending.push({
          runIndex,
          ...splitRun(
            part.overlay,
            run,
            paragraph,
            runStart,
            local,
            false,
            nextId,
            (pieceXml, emphasis, fragments) => {
              const prefix = /^<([^:>\s]+):/u.exec(pieceXml)?.[1] ?? 'w'
              const attributes = tracked.changeAttributes(prefix)
              return {
                xml: applyTrackedEmphasisXml(pieceXml, emphasis, attributes),
                fragments: trackedEmphasisFragments(
                  fragments,
                  emphasis,
                  attributes,
                  prefix,
                ),
              }
            },
          ),
        })
      }
    }
    runStart = runEnd
  })

  for (const item of pending.reverse()) {
    const run = paragraph.runs[item.runIndex]
    if (!run) throw new OoxmlError('invalid-document-edit')
    if (lineage) recordSplitRun(lineage, run.wire, item.originParts)
    setOverlayReplacement(part.overlay, `${run.wire.id}:split`, {
      start: run.runRange.start,
      end: run.runRange.end,
      value: item.xml,
    })
    paragraph.wire.runs.splice(item.runIndex, 1, ...item.wires)
    part.dirty = true
  }
}

type LocalRange = { from: number; to: number; emphasis: RunEmphasis }

interface SplitRunResult {
  xml: string
  wires: DocumentTextRunWire[]
  originParts: Array<{ run: DocumentTextRunWire; from: number; to: number }>
  consumedKeys: readonly string[]
}

type SplitPatch = (
  pieceXml: string,
  emphasis: RunEmphasis,
  fragments: readonly string[],
) => { xml: string; fragments: string[] }

function splitRun(
  overlay: XmlOverlay,
  run: TextRunAnchor,
  paragraph: ParagraphAnchor,
  runStart: number,
  local: readonly LocalRange[],
  materialise: boolean,
  nextId: () => string,
  patch?: SplitPatch,
): SplitRunResult {
  const view = materialise
    ? effectiveView(overlay, run, paragraph)
    : sourceView(overlay.source, run, paragraph, runStart)
  const bounds = new Set<number>([0, run.wire.text.length])
  for (const range of local) {
    bounds.add(range.from)
    bounds.add(range.to)
  }
  const ordered = [...bounds].sort((left, right) => left - right)
  const parts: Array<{
    xml: string
    text: string
    fragments: string[]
  }> = []
  for (let index = 0; index < ordered.length - 1; index += 1) {
    const start = ordered[index]!
    const end = ordered[index + 1]!
    const covering = local.filter(
      (range) => range.from <= start && end <= range.to,
    )
    const emphasis =
      covering.length > 0
        ? mergeRunEmphasis(covering.map((range) => range.emphasis))
        : undefined
    const startCut =
      start === 0
        ? undefined
        : locateOffset(view.source, view.paragraph, view.offsetBase + start)
    const endCut =
      end === run.wire.text.length
        ? undefined
        : locateOffset(view.source, view.paragraph, view.offsetBase + end)
    const pieceXml = runPieceXml(view.source, view.run, startCut, endCut)
    const patched =
      emphasis &&
      (patch?.(pieceXml, emphasis, view.fragments) ?? {
        xml: applyEmphasisXml(pieceXml, emphasis),
        fragments: emphasisFragments(view.fragments, emphasis),
      })
    parts.push({
      xml: patched ? patched.xml : pieceXml,
      text: run.wire.text.slice(start, end),
      fragments: patched ? patched.fragments : [...view.fragments],
    })
  }
  const wires = parts.map((part, index) => ({
    id: index === 0 ? run.wire.id : nextId(),
    ...(run.wire.styleId ? { styleId: run.wire.styleId } : {}),
    ...(run.wire.hyperlinkTarget
      ? { hyperlinkTarget: run.wire.hyperlinkTarget }
      : {}),
    ...sliceRunRevisionMetadata(
      run.wire,
      ordered[index] ?? 0,
      ordered[index + 1] ?? run.wire.text.length,
      part.fragments,
      'tail',
    ),
    text: part.text,
    preservedXmlFragments: part.fragments,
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
    consumedKeys: view.consumedKeys,
  }
}

function sourceView(
  source: string,
  run: TextRunAnchor,
  paragraph: ParagraphAnchor,
  runStart: number,
): RunSplitView {
  return {
    source,
    run,
    paragraph,
    offsetBase: runStart,
    fragments: run.wire.preservedXmlFragments,
    consumedKeys: [],
  }
}

function effectiveView(
  overlay: XmlOverlay,
  run: TextRunAnchor,
  paragraph: ParagraphAnchor,
): RunSplitView {
  return { offsetBase: 0, ...effectiveRunView(overlay, run, paragraph) }
}

function textRunIdAllocator(document: OoxmlDocument) {
  const used = new Set(
    document.model.stories.flatMap((story) =>
      story.paragraphs.flatMap((paragraph) =>
        paragraph.runs.map((run) => run.id),
      ),
    ),
  )
  let sequence = 1
  return () => {
    let id = `text-edit-${String(sequence).padStart(6, '0')}`
    while (used.has(id)) {
      sequence += 1
      id = `text-edit-${String(sequence).padStart(6, '0')}`
    }
    used.add(id)
    sequence += 1
    return id
  }
}

function mergeRunEmphasis(ranges: readonly RunEmphasis[]): RunEmphasis {
  const merged: RunEmphasis = {}
  for (const range of ranges) {
    if (range.bold !== undefined) merged.bold = range.bold
    if (range.italic !== undefined) merged.italic = range.italic
    if (range.underline !== undefined) merged.underline = range.underline
    if (range.fontFamily !== undefined) merged.fontFamily = range.fontFamily
    if (range.fontSize !== undefined) merged.fontSize = range.fontSize
    if (range.colour !== undefined) merged.colour = range.colour
    if (range.highlight !== undefined) merged.highlight = range.highlight
    if (range.strikethrough !== undefined)
      merged.strikethrough = range.strikethrough
    if (range.vertAlign !== undefined) merged.vertAlign = range.vertAlign
    if (range.smallCaps !== undefined) merged.smallCaps = range.smallCaps
  }
  return merged
}

function emphasisFragments(
  fragments: readonly string[],
  emphasis: RunEmphasis,
) {
  const patched = fragments.map((fragment) =>
    /<w:rPr\b/u.test(fragment)
      ? patchRunEmphasisXml(fragment, emphasis)
      : fragment,
  )
  return patched.some((fragment) => /<w:rPr\b/u.test(fragment))
    ? patched
    : [...patched, patchRunEmphasisXml('<w:rPr/>', emphasis)]
}

function trackedEmphasisFragments(
  fragments: readonly string[],
  emphasis: RunEmphasis,
  attributes: string,
  prefix: string,
) {
  const propertiesPattern = new RegExp(`<${prefix}:rPr\\b`, 'u')
  const marked = (current: string) =>
    appendPropertyChange(
      patchRunEmphasisXml(current, emphasis),
      prefix,
      'rPr',
      attributes,
      current,
    )
  let patched = false
  const next = fragments.map((fragment) => {
    if (patched || !propertiesPattern.test(fragment)) return fragment
    patched = true
    return marked(fragment)
  })
  return patched ? next : [...next, marked(`<${prefix}:rPr/>`)]
}
