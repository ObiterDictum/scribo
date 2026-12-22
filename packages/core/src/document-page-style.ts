export type StyleProperties = Record<string, string | number | undefined>
import { withoutTrackedParagraphProperties } from '@scribo/ooxml'
import type {
  DocumentParagraphWire,
  DocumentStyleWire,
  DocumentTextRunWire,
} from '@scribo/contracts'
import {
  halfPointToPx,
  twipToPx,
  xmlAttr,
  xmlInner,
  xmlNumber,
  xmlTagAttrs,
} from './document-page-units'
import { DEFAULT_TAB_STOP_TWIPS } from './document-page-tabs'
import type { HighlightValue } from './document-format-types'
import {
  runFlag,
  runHighlight,
  runUnderline,
  runVertAlign,
} from './document-run-properties'

export type RunFace = {
  fontFamily?: string
  fontSizePx?: number
  color?: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  highlight?: string
  vertAlign?: 'superscript' | 'subscript' | 'baseline'
}

export type ParagraphFace = {
  align?: 'left' | 'center' | 'right' | 'justify'
  marginTopPx?: number
  marginBottomPx?: number
  lineHeight?: string
  indentLeftPx?: number
  indentRightPx?: number
  indentFirstPx?: number
  indentHangingPx?: number
  keepNext?: boolean
  keepLines?: boolean
  widowControl?: boolean
  tabStopsPx?: number[]
  tabStopPx?: number
  run: RunFace
}

const DEFAULT_FONT = 'Calibri, "Segoe UI", "Liberation Sans", sans-serif'
const DEFAULT_SIZE_PX = halfPointToPx(22)
interface ThemeFont {
  [key: string]: string
}
const THEME_FONT: ThemeFont = {
  minorhansi: 'Calibri',
  minorascii: 'Calibri',
  majorhansi: 'Cambria',
  majorascii: 'Cambria',
}

const HIGHLIGHT_COLOUR: ThemeFont = {
  yellow: '#FFFF00',
  green: '#00FF00',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  blue: '#0000FF',
  red: '#FF0000',
  darkblue: '#000080',
  darkcyan: '#008080',
  darkgreen: '#008000',
  darkmagenta: '#800080',
  darkred: '#800000',
  darkyellow: '#808000',
  darkgray: '#808080',
  lightgray: '#C0C0C0',
  black: '#000000',
}

export function documentDefaultFace(styles: DocumentStyleWire[]): RunFace {
  return paragraphFace(
    { id: 'normal', runs: [], preservedXmlFragments: [], styleId: 'Normal' },
    styles,
  ).run
}

export function paragraphFace(
  paragraph: DocumentParagraphWire,
  styles: DocumentStyleWire[],
  defaultTabStopTwips = DEFAULT_TAB_STOP_TWIPS,
  note = false,
): ParagraphFace {
  const chain = styleChain(styles, paragraph.styleId)
  const merged = mergeParagraph(
    ...chain.map((style) => faceFromXml(style.sourceFragment)),
    faceFromXml(paragraph.preservedXmlFragments.join('')),
  )
  return {
    ...merged,
    lineHeight: merged.lineHeight ?? (note ? '1' : undefined),
    marginTopPx: merged.marginTopPx ?? 0,
    marginBottomPx: merged.marginBottomPx ?? 0,
    keepNext: merged.keepNext ?? false,
    keepLines: merged.keepLines ?? false,
    widowControl: merged.widowControl ?? true,
    tabStopPx: twipToPx(
      defaultTabStopTwips > 0 ? defaultTabStopTwips : DEFAULT_TAB_STOP_TWIPS,
    ),
    run: {
      fontFamily: merged.run.fontFamily ?? DEFAULT_FONT,
      fontSizePx:
        merged.run.fontSizePx ?? (note ? halfPointToPx(20) : DEFAULT_SIZE_PX),
      ...omitUndefined(merged.run),
    },
  }
}

export function runFace(
  run: DocumentTextRunWire,
  paragraph: ParagraphFace,
  styles: DocumentStyleWire[],
): RunFace {
  // The paragraph already carries Normal; repeating it would undo its style.
  const chain = basedOnChain(styles, run.styleId)
  const merged = mergeRun(
    paragraph.run,
    ...chain.map((style) => faceFromXml(style.sourceFragment).run),
    faceFromXml(run.preservedXmlFragments.join('')).run,
  )
  return {
    fontFamily: merged.fontFamily ?? DEFAULT_FONT,
    fontSizePx: merged.fontSizePx ?? DEFAULT_SIZE_PX,
    ...omitUndefined(merged),
  }
}

export function paragraphLineHeightPx(face: ParagraphFace): number {
  const size = face.run.fontSizePx ?? DEFAULT_SIZE_PX
  const line = face.lineHeight
  if (!line) return size * 1.15
  if (line.endsWith('px')) {
    const value = Number.parseFloat(line)
    return Number.isFinite(value) ? value : size * 1.15
  }
  const ratio = Number(line)
  return Number.isFinite(ratio) ? size * ratio : size * 1.15
}

export function paragraphTextIndentPx(face: ParagraphFace): number {
  if (face.indentFirstPx) return face.indentFirstPx
  if (face.indentHangingPx) return -face.indentHangingPx
  return 0
}

export function paragraphCss(face: ParagraphFace): StyleProperties {
  return omitUndefined({
    fontFamily: face.run.fontFamily,
    fontSize: face.run.fontSizePx,
    lineHeight: `${paragraphLineHeightPx(face)}px`,
    marginTop: face.marginTopPx,
    marginBottom: face.marginBottomPx,
    textAlign: face.align,
    paddingLeft: face.indentLeftPx ?? 0,
    paddingRight: face.indentRightPx ?? 0,
    textIndent: paragraphTextIndentPx(face) || undefined,
    fontWeight:
      face.run.bold === undefined ? undefined : face.run.bold ? 700 : 400,
    fontStyle:
      face.run.italic === undefined
        ? undefined
        : face.run.italic
          ? 'italic'
          : 'normal',
  })
}

export function runCss(face: RunFace): StyleProperties {
  const superscript = face.vertAlign === 'superscript'
  const subscript = face.vertAlign === 'subscript'
  return omitUndefined({
    fontFamily: face.fontFamily,
    fontSize:
      (superscript || subscript) && face.fontSizePx !== undefined
        ? face.fontSizePx * 0.65
        : face.fontSizePx,
    color: face.color,
    backgroundColor: face.highlight,
    fontWeight: face.bold === undefined ? undefined : face.bold ? 700 : 400,
    fontStyle:
      face.italic === undefined ? undefined : face.italic ? 'italic' : 'normal',
    textDecoration: runTextDecoration(face),
    verticalAlign: superscript ? 'super' : subscript ? 'sub' : undefined,
  })
}

function runTextDecoration(face: RunFace): StyleProperties['textDecoration'] {
  const lines: string[] = []
  if (face.underline === true) lines.push('underline')
  if (face.strike === true) lines.push('line-through')
  if (lines.length > 0) return lines.join(' ')
  if (face.underline === false || face.strike === false) return 'none'
  return undefined
}

function styleChain(
  styles: DocumentStyleWire[],
  styleId: string | undefined,
): DocumentStyleWire[] {
  const chain = basedOnChain(styles, styleId)
  const normal = styles.find((item) => item.styleId === 'Normal')
  if (normal && !chain.includes(normal)) chain.unshift(normal)
  return chain
}

function basedOnChain(
  styles: DocumentStyleWire[],
  styleId: string | undefined,
): DocumentStyleWire[] {
  const chain: DocumentStyleWire[] = []
  const seen = new Set<string>()
  let current = styleId
  while (current && !seen.has(current)) {
    seen.add(current)
    const style = styles.find((item) => item.styleId === current)
    if (!style) break
    chain.unshift(style)
    current = style.basedOnStyleId
  }
  return chain
}

const MAX_FACES = 2000
const faces = new Map<string, Readonly<ParagraphFace>>()

/** A document repeats few distinct properties, so each is only read once. */
function faceFromXml(xml: string): Readonly<ParagraphFace> {
  const cached = faces.get(xml)
  if (cached) return cached
  const face = readFace(xml)
  if (faces.size >= MAX_FACES) faces.clear()
  faces.set(xml, face)
  return face
}

function readFace(xml: string): ParagraphFace {
  const current = withoutTrackedParagraphProperties(xml)
  const pPrBlock = current.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/i)?.[0] ?? ''
  const rest = current.replace(/<w:pPr\b[\s\S]*?<\/w:pPr>/i, '')
  const pPr = pPrBlock || rest
  const rPr = xmlInner(rest, 'rPr') ?? xmlInner(pPrBlock, 'rPr') ?? rest
  const jc = xmlAttr(xmlTagAttrs(pPr, 'jc'), 'val')?.toLowerCase()
  const spacing = xmlTagAttrs(pPr, 'spacing')
  const ind = xmlTagAttrs(pPr, 'ind')
  const line = xmlNumber(spacing, 'line')
  const lineRule = xmlAttr(spacing, 'lineRule')?.toLowerCase()
  return {
    align: paragraphAlign(jc),
    marginTopPx: twipPx(xmlNumber(spacing, 'before')),
    marginBottomPx: twipPx(xmlNumber(spacing, 'after')),
    lineHeight: lineHeight(line, lineRule),
    indentLeftPx: twipPx(xmlNumber(ind, 'left')),
    indentRightPx: twipPx(xmlNumber(ind, 'right')),
    indentFirstPx: twipPx(xmlNumber(ind, 'firstLine')),
    indentHangingPx: twipPx(xmlNumber(ind, 'hanging')),
    keepNext: wordFlag(pPr, 'keepNext'),
    keepLines: wordFlag(pPr, 'keepLines'),
    widowControl: wordFlag(pPr, 'widowControl'),
    tabStopsPx: tabStopsPx(pPr),
    tabStopPx: 0,
    run: runFromXml(rPr),
  }
}

function tabStopsPx(pPr: string) {
  const stops = [...pPr.matchAll(/<w:tab\b([^>]*)\/?>/giu)]
    .map((match) => xmlNumber(match[1], 'pos'))
    .filter((pos): pos is number => pos !== undefined)
    .map((pos) => Math.round(twipToPx(pos)))
    .filter((pos) => pos > 0)
  return stops.length > 0
    ? [...new Set(stops)].sort((a, b) => a - b)
    : undefined
}

function runFromXml(xml: string): RunFace {
  const fonts = xmlTagAttrs(xml, 'rFonts')
  const named = xmlAttr(fonts, 'ascii') ?? xmlAttr(fonts, 'hAnsi')
  const theme = (
    xmlAttr(fonts, 'asciiTheme') ?? xmlAttr(fonts, 'hAnsiTheme')
  )?.toLowerCase()
  const size = xmlNumber(xmlTagAttrs(xml, 'sz'), 'val')
  const color = xmlAttr(xmlTagAttrs(xml, 'color'), 'val')
  return omitUndefined({
    fontFamily: named
      ? `"${named}", ${DEFAULT_FONT}`
      : theme && THEME_FONT[theme]
        ? `${THEME_FONT[theme]}, ${DEFAULT_FONT}`
        : undefined,
    fontSizePx: size !== undefined ? halfPointToPx(size) : undefined,
    color:
      color && /^[0-9A-Fa-f]{6}$/.test(color) && color.toLowerCase() !== 'auto'
        ? `#${color}`
        : undefined,
    bold: runFlag(xml, 'b') ?? undefined,
    italic: runFlag(xml, 'i') ?? undefined,
    underline: runUnderline(xml) ?? undefined,
    strike: runFlag(xml, 'strike') ?? undefined,
    highlight: highlightColour(runHighlight(xml)),
    vertAlign: runVertAlign(xml) ?? undefined,
  })
}

function paragraphAlign(jc: string | undefined): ParagraphFace['align'] {
  if (jc === 'center') return 'center'
  if (jc === 'right' || jc === 'end') return 'right'
  if (jc === 'left' || jc === 'start') return 'left'
  if (jc === 'both' || jc === 'justify' || jc === 'distribute') return 'justify'
  return undefined
}

function mergeParagraph(...faces: ParagraphFace[]): ParagraphFace {
  return faces.reduce<ParagraphFace>(
    (current, next) => ({
      align: next.align ?? current.align,
      marginTopPx: next.marginTopPx ?? current.marginTopPx,
      marginBottomPx: next.marginBottomPx ?? current.marginBottomPx,
      lineHeight: next.lineHeight ?? current.lineHeight,
      indentLeftPx: next.indentLeftPx ?? current.indentLeftPx,
      indentRightPx: next.indentRightPx ?? current.indentRightPx,
      indentFirstPx:
        next.indentFirstPx ??
        (next.indentHangingPx === undefined
          ? current.indentFirstPx
          : undefined),
      indentHangingPx:
        next.indentHangingPx ??
        (next.indentFirstPx === undefined
          ? current.indentHangingPx
          : undefined),
      keepNext: next.keepNext ?? current.keepNext,
      keepLines: next.keepLines ?? current.keepLines,
      widowControl: next.widowControl ?? current.widowControl,
      tabStopsPx: next.tabStopsPx ?? current.tabStopsPx,
      tabStopPx: next.tabStopPx || current.tabStopPx,
      run: mergeRun(current.run, next.run),
    }),
    {
      keepNext: false,
      keepLines: false,
      widowControl: true,
      tabStopPx: 0,
      run: {},
    },
  )
}

function mergeRun(...faces: RunFace[]): RunFace {
  return faces.reduce<RunFace>(
    (current, next) => ({ ...current, ...omitUndefined(next) }),
    {},
  )
}

function lineHeight(
  line: number | undefined,
  rule: string | undefined,
): string | undefined {
  if (line === undefined) return undefined
  if (rule === 'exact' || rule === 'atleast') return `${twipToPx(line)}px`
  return String(line / 240)
}

function twipPx(value: number | undefined): number | undefined {
  return value === undefined ? undefined : twipToPx(value)
}

function wordFlag(xml: string, name: string): boolean | undefined {
  const attrs = xmlTagAttrs(xml, name)
  if (attrs === undefined && !new RegExp(`<w:${name}\\b`, 'i').test(xml)) {
    return undefined
  }
  const value = xmlAttr(attrs, 'val')?.toLowerCase()
  if (value === '0' || value === 'false' || value === 'off') return false
  return true
}

function highlightColour(value: HighlightValue | null): string | undefined {
  if (!value || value === 'none') return undefined
  return HIGHLIGHT_COLOUR[value.toLowerCase()]
}

function omitUndefined<T extends object>(value: T): T {
  // SAFETY: Object.entries yields T's own keys and the filter only drops undefined-valued entries, so the rebuilt object still matches T.
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  ) as T
}
