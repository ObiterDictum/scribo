import type { SourcePart } from '../model'
import {
  parseXmlElements,
  setOverlayReplacement,
  type XmlOverlay,
} from '../parts/overlay'
import {
  attributeValue,
  isWord,
  WORD_NAMESPACE,
  type XmlElement,
} from '../parts/xml-elements'

const PAIRS = [
  ['bookmarkStart', 'bookmarkEnd'],
  ['commentRangeStart', 'commentRangeEnd'],
] as const
const REVISIONS = new Set([
  'ins',
  'del',
  'rPrChange',
  'pPrChange',
  'tblPrChange',
  'trPrChange',
  'tcPrChange',
  'sectPrChange',
])

const idOf = (element: XmlElement) =>
  attributeValue(element, WORD_NAMESPACE, 'id')

/** The marks of a part that have lost their other end, by kind and number. */
function loose(elements: readonly XmlElement[]) {
  const found = new Set<XmlElement>()
  for (const [opening, closing] of PAIRS) {
    const starts = new Map<string, XmlElement>()
    const ends = new Map<string, XmlElement>()
    const names = new Set<string>()
    const dropped = new Set<string>()
    for (const element of elements) {
      const id = idOf(element)
      if (id === undefined) continue
      if (isWord(element, opening)) {
        const name = attributeValue(element, WORD_NAMESPACE, 'name')
        const taken = name !== undefined && names.has(name)
        if (starts.has(id) || taken) {
          found.add(element)
          if (!starts.has(id)) dropped.add(id)
          continue
        }
        if (name !== undefined) names.add(name)
        starts.set(id, element)
      } else if (isWord(element, closing)) {
        if (ends.has(id) || dropped.has(id) || !starts.has(id)) {
          found.add(element)
        } else ends.set(id, element)
      }
    }
    for (const [id, element] of starts) if (!ends.has(id)) found.add(element)
  }
  return found
}

/**
 * Puts right what taking text from two places can leave behind: half a comment
 * or bookmark, the same one twice, or one number given to two things. What was
 * already so in the part before is left as it was.
 */
export function tidyPart(
  part: SourcePart & { overlay: XmlOverlay },
  before: string,
) {
  const { overlay } = part
  const elements = parseXmlElements(overlay.source)
  const describe = (element: XmlElement) =>
    `${element.localName}:${String(idOf(element))}`
  const known = new Set([...loose(parseXmlElements(before))].map(describe))
  const put = (element: XmlElement, end: number, value: string) => {
    setOverlayReplacement(overlay, `tidy:${String(element.start)}`, {
      start: element.start,
      end,
      value,
    })
    part.dirty = true
  }
  const gone = loose(elements)
  for (const element of gone) {
    if (!known.has(describe(element))) put(element, element.end, '')
  }

  const references = new Set<string>()
  const revisions = new Set<string>()
  const paragraphs = new Set<string>()
  let highest = 0
  for (const element of elements) {
    if (REVISIONS.has(element.localName)) {
      highest = Math.max(highest, Number(idOf(element)) || 0)
    }
  }
  for (const element of elements) {
    const id = idOf(element)
    if (isWord(element, 'commentReference') && id !== undefined) {
      if (references.has(id)) put(element, element.end, '')
      references.add(id)
    }
    const tag = overlay.source.slice(element.start, element.startTagEnd)
    if (
      element.namespaceUri === WORD_NAMESPACE &&
      REVISIONS.has(element.localName) &&
      id !== undefined
    ) {
      if (revisions.has(id)) {
        highest += 1
        put(
          element,
          element.startTagEnd,
          tag.replace(
            /(\sw:id=")[^"]*"/u,
            (_, start: string) => `${start}${String(highest)}"`,
          ),
        )
      }
      revisions.add(id)
    }
    if (isWord(element, 'p') || isWord(element, 'tr')) {
      const paraId = /\sw14:paraId="([^"]*)"/u.exec(tag)?.[1]?.toUpperCase()
      if (paraId === undefined) continue
      if (paragraphs.has(paraId)) {
        put(
          element,
          element.startTagEnd,
          tag.replace(/\sw14:(?:paraId|textId)="[^"]*"/gu, ''),
        )
      }
      paragraphs.add(paraId)
    }
  }
}
