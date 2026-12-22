import type { ParagraphAnchor } from './model'
import { expandSelfClosingProperties } from './model-properties'
import type { OverlayReplacement } from './parts/overlay'

/** The paragraph's properties, up to a record of what they used to be. */
function activeEnd(properties: string, prefix: string) {
  const change = properties.indexOf(`<${prefix}:pPrChange`)
  return change === -1 ? properties.lastIndexOf(`</${prefix}:pPr`) : change
}

function child(properties: string, prefix: string, localName: string) {
  const match = new RegExp(
    `<${prefix}:${localName}(?=[\\s/>])[^>]*?(?:/>|>[\\s\\S]*?</${prefix}:${localName}\\s*>)`,
    'u',
  ).exec(properties.slice(0, activeEnd(properties, prefix)))
  return match && { start: match.index, xml: match[0] }
}

/**
 * Records that a paragraph's mark was added or deleted. Word reads these
 * before any formatting of the mark, with an addition first.
 */
export function withParagraphMark(
  properties: string,
  prefix: string,
  change: string,
) {
  if (/^<[^>]*\/\s*>$/u.test(properties)) {
    return expandSelfClosingProperties(
      properties,
      prefix,
      'pPr',
      `<${prefix}:rPr>${change}</${prefix}:rPr>`,
    )
  }
  const mark = child(properties, prefix, 'rPr')
  if (!mark) {
    const section = child(properties, prefix, 'sectPr')
    const at = section?.start ?? activeEnd(properties, prefix)
    return `${properties.slice(0, at)}<${prefix}:rPr>${change}</${prefix}:rPr>${properties.slice(at)}`
  }
  const end = mark.start + mark.xml.length
  if (/^<[^>]*\/\s*>$/u.test(mark.xml)) {
    const opening = mark.xml.replace(/\s*\/\s*>$/u, '>')
    return `${properties.slice(0, mark.start)}${opening}${change}</${prefix}:rPr>${properties.slice(end)}`
  }
  const inside = mark.start + mark.xml.indexOf('>') + 1
  const added = change.startsWith(`<${prefix}:ins `)
    ? undefined
    : new RegExp(`^\\s*<${prefix}:ins\\b[^>]*/>`, 'u').exec(
        properties.slice(inside, end),
      )
  const at = inside + (added?.[0].length ?? 0)
  return `${properties.slice(0, at)}${change}${properties.slice(at)}`
}

/** The properties of a paragraph as if its mark had always been there. */
export function stripInsertedMark(properties: string) {
  const mark = child(properties, 'w', 'rPr')
  if (!mark) return properties
  return `${properties.slice(0, mark.start)}${mark.xml.replace(
    /<w:ins\b[^>]*\/>/u,
    '',
  )}${properties.slice(mark.start + mark.xml.length)}`
}

function lookRange(properties: string, prefix: string) {
  const kept = [
    child(properties, prefix, 'rPr'),
    child(properties, prefix, 'sectPr'),
  ].flatMap((item) => (item ? [item.start] : []))
  return {
    start: properties.indexOf('>') + 1,
    end: Math.min(activeEnd(properties, prefix), ...kept),
  }
}

/** What a paragraph looks like, without its mark, section or history. */
export function paragraphLook(properties: string, prefix: string) {
  if (properties === '' || /^<[^>]*\/\s*>$/u.test(properties)) return ''
  const { start, end } = lookRange(properties, prefix)
  return properties.slice(start, end).trim()
}

/** Gives a paragraph another look. Its mark, section and history stay. */
export function withParagraphLook(
  properties: string,
  prefix: string,
  look: string,
) {
  if (/^<[^>]*\/\s*>$/u.test(properties))
    return expandSelfClosingProperties(properties, prefix, 'pPr', look)
  const { start, end } = lookRange(properties, prefix)
  return `${properties.slice(0, start)}${look}${properties.slice(end)}`
}

/** Puts a change to the mark in a paragraph whose properties are `source`. */
export function paragraphMarkReplacement(
  source: string,
  anchor: ParagraphAnchor,
  prefix: string,
  change: string,
): OverlayReplacement {
  const range = anchor.paragraphPropertiesRange
  if (range) {
    return {
      start: range.start,
      end: range.end,
      value: withParagraphMark(
        source.slice(range.start, range.end),
        prefix,
        change,
      ),
    }
  }
  const properties = withParagraphMark(`<${prefix}:pPr/>`, prefix, change)
  const { start, startTagEnd, end } = anchor.paragraphRange
  if (startTagEnd < end)
    return { start: startTagEnd, end: startTagEnd, value: properties }
  const opening = source.slice(start, end).replace(/\s*\/\s*>$/u, '>')
  return { start, end, value: `${opening}${properties}</${prefix}:p>` }
}
