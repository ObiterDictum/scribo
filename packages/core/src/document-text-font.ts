import type {
  DocumentParagraphWire,
  DocumentStyleWire,
} from '@scribo/contracts'
import {
  runCss,
  runFace,
  type ParagraphFace,
  type RunFace,
} from './document-page-style'

type FontSpan = {
  from: number
  to: number
  /** Weight and slant, as in a CSS font: "italic 700 ". */
  style: string
  fontSizePx?: number
  fontFamily?: string
}

/** Text set in more than one font, or in one that is bold or italic. */
export type MixedFont = { spans: readonly FontSpan[]; key: string }

/** A font family for plain text, or where in the text each font is used. */
export type TextFont = string | MixedFont

/** How a paragraph's text is really set, so that lines wrap where they end. */
export function paragraphFont(
  paragraph: DocumentParagraphWire,
  face: ParagraphFace,
  styles: DocumentStyleWire[],
): TextFont | undefined {
  const spans: FontSpan[] = []
  let from = 0
  for (const run of paragraph.runs) {
    const to = from + run.text.length
    if (to === from) continue
    const span = fontSpan(runFace(run, face, styles), from, to)
    const last = spans[spans.length - 1]
    if (last && fontKey(last) === fontKey(span)) last.to = to
    else spans.push(span)
    from = to
  }
  const only = spans.length === 1 ? spans[0] : undefined
  if (
    spans.length === 0 ||
    (only &&
      only.style === '' &&
      only.fontFamily === face.run.fontFamily &&
      only.fontSizePx === face.run.fontSizePx)
  )
    return face.run.fontFamily
  return mixedFont(spans)
}

/** The font of one run, wherever its text is. */
export function runFont(face: RunFace): TextFont {
  return mixedFont([fontSpan(face, 0, Number.POSITIVE_INFINITY)])
}

function fontSpan(face: RunFace, from: number, to: number): FontSpan {
  const css = runCss(face)
  return {
    from,
    to,
    style: `${face.italic ? 'italic ' : ''}${face.bold ? '700 ' : ''}`,
    fontSizePx: typeof css.fontSize === 'number' ? css.fontSize : undefined,
    fontFamily: face.fontFamily,
  }
}

function mixedFont(spans: readonly FontSpan[]): MixedFont {
  return {
    spans,
    key: spans
      .map((span) => `${span.from}:${span.to}:${fontKey(span)}`)
      .join('|'),
  }
}

function fontKey(span: FontSpan): string {
  return `${span.style}${span.fontSizePx ?? ''} ${span.fontFamily ?? ''}`
}

/** The same fonts, for the text from `offset` on. */
export function fontFrom(
  font: TextFont | undefined,
  offset: number,
): TextFont | undefined {
  if (font === undefined || typeof font === 'string' || offset === 0)
    return font
  return mixedFont(
    font.spans.flatMap((span) =>
      span.to > offset
        ? [
            {
              ...span,
              from: Math.max(0, span.from - offset),
              to: span.to - offset,
            },
          ]
        : [],
    ),
  )
}
