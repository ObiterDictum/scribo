import {
  EDITABLE_STORY_KINDS,
  type DocumentModelWire,
  type DocumentNumberingLevelWire,
  type DocumentParagraphWire,
  type DocumentStyleWire,
} from '@scribo/contracts'

import { withoutTrackedParagraphProperties } from './tracked-history'

type NumberedModel = Pick<DocumentModelWire, 'numbering' | 'styles'>

/** The automatic number or bullet of every listed paragraph, by its id. */
export function listNumbers(model: DocumentModelWire): Map<string, string> {
  const numbers = new Map<string, string>()
  for (const story of model.stories) {
    if (!EDITABLE_STORY_KINDS.has(story.kind)) continue
    const counters = new Map<string, number[]>()
    for (const paragraph of story.paragraphs) {
      const number = nextListNumber(paragraph, model, counters)
      if (number !== undefined) numbers.set(paragraph.id, number)
    }
  }
  return numbers
}

/** The list a paragraph is in, and its level there. */
export function paragraphListLevel(
  paragraph: DocumentParagraphWire,
  model: NumberedModel,
) {
  const numPr = paragraphNumPr(paragraph, model.styles)
  if (!numPr) return undefined
  const list = model.numbering.find((item) => item.numberingId === numPr.numId)
  const level = list?.levels?.find((item) => item.ilvl === numPr.ilvl)
  return list && level ? { list, level } : undefined
}

/** Counts a paragraph on from those before it, which `counters` remembers. */
export function nextListNumber(
  paragraph: DocumentParagraphWire,
  model: NumberedModel,
  counters: Map<string, number[]>,
): string | undefined {
  const found = paragraphListLevel(paragraph, model)
  if (!found) return undefined
  const { list, level } = found
  const values = nextCounters(counters, list.numberingId, level.ilvl, level)
  return formatMarker(level, values, list.levels ?? [])
}

export function paragraphNumPr(
  paragraph: DocumentParagraphWire,
  styles: DocumentStyleWire[],
): { numId: string; ilvl: number } | undefined {
  const fromParagraph = numPrFromXml(paragraph.preservedXmlFragments.join(''))
  if (fromParagraph) return fromParagraph
  return numPrFromXml(styleXml(styles, paragraph.styleId))
}

function numPrFromXml(
  xml: string,
): { numId: string; ilvl: number } | undefined {
  const block = withoutTrackedParagraphProperties(xml).match(
    /<w:numPr\b[\s\S]*?<\/w:numPr>/i,
  )?.[0]
  if (!block) return undefined
  const numId = wordValue(block, 'numId')
  if (!numId || numId === '0') return undefined
  const ilvl = Number(wordValue(block, 'ilvl') ?? '0')
  if (!Number.isInteger(ilvl) || ilvl < 0 || ilvl > 8) return undefined
  return { numId, ilvl }
}

function wordValue(xml: string, localName: string): string | undefined {
  const attributes = xml.match(
    new RegExp(`<w:${localName}\\b([^>]*)\\/?>`, 'i'),
  )?.[1]
  return attributes?.match(/(?:w:)?val="([^"]+)"/i)?.[1]
}

function styleXml(styles: DocumentStyleWire[], styleId: string | undefined) {
  const seen = new Set<string>()
  const parts: string[] = []
  let current = styleId
  while (current && !seen.has(current)) {
    seen.add(current)
    const style = styles.find((item) => item.styleId === current)
    if (!style) break
    parts.push(style.sourceFragment)
    current = style.basedOnStyleId
  }
  return parts.join('')
}

function nextCounters(
  counters: Map<string, number[]>,
  numberingId: string,
  ilvl: number,
  level: DocumentNumberingLevelWire,
): number[] {
  const values = [...(counters.get(numberingId) ?? [])]
  while (values.length <= ilvl) values.push(0)
  const start = level.start ?? 1
  values[ilvl] = (values[ilvl] || start - 1) + 1
  values.length = ilvl + 1
  counters.set(numberingId, values)
  return values
}

function formatMarker(
  level: DocumentNumberingLevelWire,
  values: number[],
  levels: DocumentNumberingLevelWire[],
): string {
  const template = level.lvlText
  if (template && /%\d/.test(template)) {
    return template.replace(/%(\d)/g, (_match, digit: string) => {
      const index = Number(digit) - 1
      const value = values[index]
      if (value === undefined) return ''
      const format =
        levels.find((item) => item.ilvl === index)?.numFmt ?? 'decimal'
      return formatValue(value, format)
    })
  }
  const value = values[level.ilvl] ?? 1
  if (level.numFmt === 'bullet') return '•'
  const formatted = formatValue(value, level.numFmt)
  if (level.numFmt === 'none') return ''
  return `${formatted}.`
}

function formatValue(value: number, numFmt: string): string {
  if (numFmt === 'bullet' || numFmt === 'none') return ''
  if (numFmt === 'lowerLetter') return letters(value)
  if (numFmt === 'upperLetter') return letters(value).toUpperCase()
  if (numFmt === 'lowerRoman') return roman(value)
  if (numFmt === 'upperRoman') return roman(value).toUpperCase()
  if (numFmt === 'decimalZero') return String(value).padStart(2, '0')
  return String(value)
}

function letters(value: number): string {
  let remaining = value
  let result = ''
  while (remaining > 0) {
    remaining -= 1
    result = String.fromCharCode(97 + (remaining % 26)) + result
    remaining = Math.floor(remaining / 26)
  }
  return result
}

function roman(value: number): string {
  const glyphs: Array<[number, string]> = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ]
  let remaining = value
  let result = ''
  for (const [amount, glyph] of glyphs) {
    while (remaining >= amount) {
      result += glyph
      remaining -= amount
    }
  }
  return result
}
