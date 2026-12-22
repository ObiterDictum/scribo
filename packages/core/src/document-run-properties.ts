import {
  DOCUMENT_EDIT_FONT_NAME_MAX_LENGTH,
  DOCUMENT_EDIT_SIZE_HALF_POINTS_MAX,
  DOCUMENT_EDIT_SIZE_HALF_POINTS_MIN,
  documentEditHighlightSchema,
  documentEditVertAlignSchema,
} from '@scribo/contracts'
import {
  decodeXmlReferences,
  withoutTrackedRunProperties,
  xmlMarkupEnd,
} from '@scribo/ooxml'
import type { HighlightValue, VertAlignValue } from './document-format-types'

function xmlPrefix(xml: string): string {
  return xml.match(/<([A-Za-z_][\w.-]*):/u)?.[1] ?? 'w'
}

function wordAttr(attrs: string | undefined, name: string, prefix: string) {
  return attrs?.match(
    new RegExp(`(?:^|\\s)(?:${prefix}:)?${name}="([^"]+)"`, 'i'),
  )?.[1]
}

function tagAttrs(
  xml: string,
  prefix: string,
  localName: string,
): string | undefined {
  const open = new RegExp(`<${prefix}:${localName}(?=[\\s/>])`, 'i').exec(xml)
  if (!open) return undefined
  const end = xmlMarkupEnd(xml, open.index)
  return end === undefined
    ? undefined
    : xml.slice(open.index + open[0].length, end - 1)
}

function lowercaseValue(
  xml: string,
  prefix: string,
  localName: string,
): string | undefined {
  return wordAttr(
    tagAttrs(xml, prefix, localName),
    'val',
    prefix,
  )?.toLowerCase()
}

function optionOf<T extends string>(
  options: readonly T[],
  value: string | undefined,
): T | null {
  if (!value) return null
  const lower = value.toLowerCase()
  return options.find((option) => option.toLowerCase() === lower) ?? null
}

export function runFlag(xml: string, localName: string): boolean | null {
  const current = withoutTrackedRunProperties(xml)
  const prefix = xmlPrefix(current)
  if (tagAttrs(current, prefix, localName) === undefined) return null
  const value = lowercaseValue(current, prefix, localName)
  return value !== '0' && value !== 'false' && value !== 'off'
}

export function runUnderline(xml: string): boolean | null {
  const current = withoutTrackedRunProperties(xml)
  const prefix = xmlPrefix(current)
  if (tagAttrs(current, prefix, 'u') === undefined) return null
  const value = lowercaseValue(current, prefix, 'u')
  return value !== 'none' && value !== '0' && value !== 'false'
}

export function runHighlight(xml: string): HighlightValue | null {
  const current = withoutTrackedRunProperties(xml)
  const prefix = xmlPrefix(current)
  return optionOf(
    documentEditHighlightSchema.options,
    lowercaseValue(current, prefix, 'highlight'),
  )
}

export function runVertAlign(xml: string): VertAlignValue | null {
  const current = withoutTrackedRunProperties(xml)
  const prefix = xmlPrefix(current)
  return optionOf(
    documentEditVertAlignSchema.options,
    lowercaseValue(current, prefix, 'vertAlign'),
  )
}

export function runFontFamily(xml: string): string | null {
  const current = withoutTrackedRunProperties(xml)
  const prefix = xmlPrefix(current)
  const fonts = tagAttrs(current, prefix, 'rFonts')
  const raw =
    wordAttr(fonts, 'ascii', prefix) ?? wordAttr(fonts, 'hAnsi', prefix)
  if (raw === undefined) return null
  const decoded = decodeAttributeReferences(raw)
  return decoded !== null &&
    decoded.length <= DOCUMENT_EDIT_FONT_NAME_MAX_LENGTH
    ? decoded
    : null
}

export function runFontSize(xml: string): number | null {
  const current = withoutTrackedRunProperties(xml)
  const prefix = xmlPrefix(current)
  const value = wordAttr(tagAttrs(current, prefix, 'sz'), 'val', prefix)
  if (value === undefined) return null
  const size = Number(value)
  return Number.isInteger(size) &&
    size >= DOCUMENT_EDIT_SIZE_HALF_POINTS_MIN &&
    size <= DOCUMENT_EDIT_SIZE_HALF_POINTS_MAX
    ? size
    : null
}

function decodeAttributeReferences(value: string): string | null {
  try {
    return decodeXmlReferences(value)
  } catch {
    return null
  }
}

export function runColour(xml: string): string | null {
  const current = withoutTrackedRunProperties(xml)
  const prefix = xmlPrefix(current)
  const value = wordAttr(tagAttrs(current, prefix, 'color'), 'val', prefix)
  if (!value) return null
  if (value.toLowerCase() === 'auto') return 'auto'
  return /^[0-9A-Fa-f]{6}$/u.test(value) ? value.toUpperCase() : null
}
