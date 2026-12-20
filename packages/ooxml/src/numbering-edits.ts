import type { TableCellEdit } from '@scribo/contracts'

import { OoxmlError, type OoxmlDocument, type ParagraphAnchor } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { writePropertyChildren } from './model-properties'
import {
  insertPropertyChild,
  patchPropertyFragments,
  stripPropertyChild,
} from './property-xml'
import { escapeXmlAttribute, setOverlayReplacement } from './parts/overlay'

export type ParagraphNumbering = {
  numId: string | null
  ilvl?: number
  startOverride?: number | null
}

export function setParagraphNumbering(
  document: OoxmlDocument,
  anchor: ParagraphAnchor,
  numbering: ParagraphNumbering,
) {
  const part = requireEditablePart(document, anchor.partName)
  const resolved = resolveParagraphNumbering(document, numbering)
  const instruction = resolved.numId === null ? '' : numPrInstruction(resolved)
  writePropertyChildren(part.overlay, {
    id: anchor.wire.id,
    nodeRange: anchor.paragraphRange,
    propertiesRange: anchor.paragraphPropertiesRange,
    propertiesName: 'pPr',
    children: [{ localName: 'numPr', instruction, apply: true }],
  })
  patchPropertyFragments(
    anchor.wire,
    (xml) => patchParagraphNumberingXml(xml, resolved),
    '<w:pPr/>',
  )
  part.dirty = true
}

export function resolveParagraphNumbering(
  document: OoxmlDocument,
  numbering: ParagraphNumbering,
): ParagraphNumbering {
  const start = numbering.startOverride
  if (numbering.numId === null || start === null || start === undefined) {
    return numbering
  }
  const ilvl = numbering.ilvl ?? 0
  const source = document.model.numbering.find(
    (instance) => instance.numberingId === numbering.numId,
  )
  const abstractId = source?.abstractNumberingId
  if (!source || !abstractId) throw new OoxmlError('invalid-document-edit')
  const existing = document.model.numbering.find(
    (instance) =>
      instance.abstractNumberingId === abstractId &&
      hasPureStartOverride(instance.sourceFragment, ilvl, start),
  )
  if (existing) {
    return { numId: existing.numberingId, ilvl, startOverride: start }
  }
  return {
    numId: createNumberingOverride(document, source, abstractId, ilvl, start),
    ilvl,
    startOverride: start,
  }
}

export function resolveCellEditNumbering(
  document: OoxmlDocument,
  edit: TableCellEdit,
): TableCellEdit {
  const numbering = edit.paragraph?.numbering
  if (!numbering || numbering.startOverride == null) return edit
  const resolved = resolveParagraphNumbering(document, {
    numId: numbering.numId,
    ilvl: numbering.ilvl,
    startOverride: numbering.startOverride,
  })
  if (resolved.numId === null) return edit
  return {
    ...edit,
    paragraph: {
      ...edit.paragraph,
      numbering: {
        numId: resolved.numId,
        ilvl: resolved.ilvl ?? numbering.ilvl,
        ...(resolved.startOverride != null
          ? { startOverride: resolved.startOverride }
          : {}),
      },
    },
  }
}

export function patchParagraphNumberingXml(
  fragment: string,
  numbering: ParagraphNumbering,
) {
  const base =
    fragment.trim() === '' ? '<w:pPr/>' : stripPropertyChild(fragment, 'numPr')
  if (numbering.numId === null) return base
  return insertPropertyChild(base, 'numPr', numPrInstruction(numbering))
}

function numPrInstruction(numbering: ParagraphNumbering) {
  const ilvl = numbering.ilvl ?? 0
  return `<w:numPr><w:ilvl w:val="${String(ilvl)}"/><w:numId w:val="${escapeXmlAttribute(numbering.numId ?? '')}"/></w:numPr>`
}

function createNumberingOverride(
  document: OoxmlDocument,
  source: OoxmlDocument['model']['numbering'][number],
  abstractId: string,
  ilvl: number,
  start: number,
) {
  const part = requireEditablePart(document, numberingPartName(document))
  const prefix = numberingPrefix(part.overlay.source)
  const numberingId = nextNumberingId(document)
  const sourceFragment = buildOverrideFragment(
    source.sourceFragment,
    prefix,
    abstractId,
    numberingId,
    ilvl,
    start,
  )
  const close = `</${qualify(prefix, 'numbering')}>`
  const closeAt = part.overlay.source.lastIndexOf(close)
  if (closeAt === -1) throw new OoxmlError('invalid-document-edit')
  const at = insertionBeforeCleanup(
    part.overlay.source,
    closeAt,
    qualify(prefix, 'numIdMacAtCleanup'),
  )
  setOverlayReplacement(part.overlay, `numbering:num:${numberingId}`, {
    start: at,
    end: at,
    value: sourceFragment,
  })
  part.dirty = true
  document.model.numbering.push({
    numberingId,
    abstractNumberingId: abstractId,
    startOverride: start,
    sourceFragment,
    ...(source.levels
      ? {
          levels: source.levels.map((level) =>
            level.ilvl === ilvl ? { ...level, start } : { ...level },
          ),
        }
      : {}),
  })
  return numberingId
}

export function buildOverrideFragment(
  sourceFragment: string,
  prefix: string,
  abstractId: string,
  numberingId: string,
  ilvl: number,
  start: number,
) {
  const num = qualify(prefix, 'num')
  const numId = qualify(prefix, 'numId')
  const abstractNumId = qualify(prefix, 'abstractNumId')
  const val = qualify(prefix, 'val')
  const lvlOverride = qualify(prefix, 'lvlOverride')
  const startOverride = qualify(prefix, 'startOverride')
  const overrides = levelOverrides(sourceFragment)
  const target = overrides.find((override) => override.ilvl === ilvl)
  const nested = target
    ? restartedLevelXml(target.xml, prefix, start)
    : undefined
  const copied = overrides
    .filter((override) => override.ilvl !== ilvl)
    .map((override) => override.xml)
    .join('')
  return (
    `<${num} ${numId}="${numberingId}">` +
    `<${abstractNumId} ${val}="${escapeXmlAttribute(abstractId)}"/>` +
    `<${lvlOverride} ${qualify(prefix, 'ilvl')}="${String(ilvl)}">` +
    `<${startOverride} ${val}="${String(start)}"/>` +
    (nested ?? '') +
    `</${lvlOverride}>` +
    copied +
    `</${num}>`
  )
}

type LevelOverride = {
  ilvl: number
  body: string
  xml: string
}

function levelOverrides(fragment: string) {
  const result: LevelOverride[] = []
  for (const match of fragment.matchAll(
    /<(?:\w+:)?lvlOverride\b([^>]*?)\/>|<(?:\w+:)?lvlOverride\b([^>]*?)>([\s\S]*?)<\/(?:\w+:)?lvlOverride>/gu,
  )) {
    const selfClosing = match[1] !== undefined
    const attributes = (selfClosing ? match[1] : match[2]) ?? ''
    const body = selfClosing ? '' : (match[3] ?? '')
    const level = Number(attributes.match(/\bilvl\s*=\s*["'](\d+)["']/u)?.[1])
    if (!Number.isInteger(level)) continue
    result.push({ ilvl: level, body, xml: match[0] })
  }
  return result
}

function restartedLevelXml(overrideXml: string, prefix: string, start: number) {
  const match = overrideXml.match(
    /<(\w+:)?lvl\b([^>]*?)\/>|<(\w+:)?lvl\b([^>]*?)>([\s\S]*?)<\/(?:\w+:)?lvl>/u,
  )
  if (!match) return undefined
  const selfClosing = match[2] !== undefined
  const tagPrefix = ((selfClosing ? match[1] : match[3]) ?? '').replace(
    /:$/u,
    '',
  )
  const attributes = (selfClosing ? match[2] : match[4]) ?? ''
  const body = selfClosing ? '' : (match[5] ?? '')
  const startXml = `<${qualify(prefix, 'start')} ${qualify(
    prefix,
    'val',
  )}="${String(start)}"/>`
  const startPattern =
    /<(?:\w+:)?start\b[^>]*\/>|<(?:\w+:)?start\b[^>]*>[\s\S]*?<\/(?:\w+:)?start>/u
  const children = startPattern.test(body)
    ? body.replace(startPattern, startXml)
    : `${startXml}${body}`
  const lvl = qualify(tagPrefix, 'lvl')
  return `<${lvl}${attributes}>${children}</${lvl}>`
}

function insertionBeforeCleanup(
  source: string,
  closeAt: number,
  cleanupName: string,
) {
  const before = source.slice(0, closeAt)
  const trailing = before.match(
    new RegExp(
      `<${cleanupName}\\b[^>]*(?:/>|>[\\s\\S]*?</${cleanupName}>)\\s*$`,
      'u',
    ),
  )
  return trailing ? before.length - trailing[0].length : closeAt
}

function qualify(prefix: string, name: string) {
  return prefix ? `${prefix}:${name}` : name
}

export function hasPureStartOverride(
  fragment: string,
  ilvl: number,
  start: number,
) {
  const overrides = levelOverrides(fragment)
  if (overrides.length !== 1) return false
  const override = overrides[0]
  if (!override || override.ilvl !== ilvl) return false
  if (/<(?:\w+:)?lvl\b/u.test(override.body)) return false
  return new RegExp(
    `<(?:\\w+:)?startOverride\\b[^>]*\\bval\\s*=\\s*["']${String(start)}["']`,
    'u',
  ).test(override.body)
}

export function levelStartOverride(
  fragment: string,
  ilvl: number,
): number | undefined {
  const override = levelOverrides(fragment).find(
    (candidate) => candidate.ilvl === ilvl,
  )
  if (!override) return undefined
  const value = override.body.match(
    /<(?:\w+:)?startOverride\b[^>]*\bval\s*=\s*["'](\d+)["']/u,
  )?.[1]
  if (value === undefined) return undefined
  const start = Number(value)
  return Number.isInteger(start) && start > 0 ? start : undefined
}

function numberingPartName(document: OoxmlDocument) {
  const part = [...document.sourceParts.values()].find(
    (candidate) => candidate.role === 'numbering',
  )
  if (!part) throw new OoxmlError('invalid-document-edit')
  return part.name
}

function numberingPrefix(source: string) {
  return source.match(/<([A-Za-z_][\w.-]*):numbering\b/u)?.[1] ?? ''
}

function nextNumberingId(document: OoxmlDocument) {
  let max = 0
  for (const instance of document.model.numbering) {
    const value = Number(instance.numberingId)
    if (Number.isInteger(value) && value > max) max = value
  }
  return String(max + 1)
}
