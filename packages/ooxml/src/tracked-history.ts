import { findXmlTagEnd } from './xml-lexemes'

const RUN_HISTORY_ELEMENTS = new Set(['rPrChange'])
const PARAGRAPH_HISTORY_ELEMENTS = new Set(['rPrChange', 'pPrChange'])

export function withoutTrackedRunProperties(xml: string): string {
  return withoutTrackedHistory(xml, RUN_HISTORY_ELEMENTS)
}

export function withoutTrackedParagraphProperties(xml: string): string {
  return withoutTrackedHistory(xml, PARAGRAPH_HISTORY_ELEMENTS)
}

type ScannedTag = {
  qualifiedName: string
  localName: string
  close: boolean
  selfClosing: boolean
}

function withoutTrackedHistory(
  xml: string,
  names: ReadonlySet<string>,
): string {
  let result = ''
  let kept = 0
  let scan = 0
  for (;;) {
    const opening = xml.indexOf('<', scan)
    if (opening === -1) return result + xml.slice(kept)
    const end = xmlMarkupEnd(xml, opening)
    if (end === undefined) return result + xml.slice(kept)
    const tag = scanTag(xml, opening, end)
    if (!tag || tag.close || !names.has(tag.localName)) {
      scan = end
      continue
    }
    result += xml.slice(kept, opening)
    kept = scan = tag.selfClosing
      ? end
      : changeElementEnd(xml, end, tag.qualifiedName)
  }
}

function changeElementEnd(
  xml: string,
  openEnd: number,
  qualifiedName: string,
): number {
  let depth = 1
  let cursor = openEnd
  for (;;) {
    const opening = xml.indexOf('<', cursor)
    if (opening === -1) return xml.length
    const end = xmlMarkupEnd(xml, opening)
    if (end === undefined) return xml.length
    const tag = scanTag(xml, opening, end)
    if (tag?.qualifiedName === qualifiedName) {
      if (tag.close) {
        depth -= 1
        if (depth === 0) return end
      } else if (!tag.selfClosing) {
        depth += 1
      }
    }
    cursor = end
  }
}

/** Where the tag, comment or instruction opening at `index` ends. */
export function xmlMarkupEnd(xml: string, index: number): number | undefined {
  if (xml.startsWith('<!--', index)) return markerEnd(xml, '-->', index + 4)
  if (xml.startsWith('<![CDATA[', index))
    return markerEnd(xml, ']]>', index + 9)
  if (xml.startsWith('<?', index)) return markerEnd(xml, '?>', index + 2)
  try {
    return findXmlTagEnd(xml, index + 1)
  } catch {
    return undefined
  }
}

function markerEnd(xml: string, marker: string, from: number) {
  const index = xml.indexOf(marker, from)
  return index === -1 ? undefined : index + marker.length
}

function scanTag(
  xml: string,
  opening: number,
  end: number,
): ScannedTag | undefined {
  const body = xml.slice(opening + 1, end - 1)
  if (body.startsWith('!') || body.startsWith('?')) return undefined
  const close = body.startsWith('/')
  const name = /^[^\s/>]+/u.exec(close ? body.slice(1) : body)?.[0]
  if (!name) return undefined
  return {
    qualifiedName: name,
    localName: name.slice(name.indexOf(':') + 1),
    close,
    selfClosing: !close && /\/\s*$/u.test(body),
  }
}
