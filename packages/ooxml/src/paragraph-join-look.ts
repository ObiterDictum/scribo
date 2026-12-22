import type { OoxmlDocument, ParagraphAnchor } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { paragraphLook } from './paragraph-mark'
import {
  nextParagraph,
  paragraphShell,
  precedingParagraph,
} from './paragraph-mark-joins'
import { parseXmlElements } from './parts/overlay'
import {
  childrenByParent,
  isWord,
  nearestWordAncestor,
  type XmlElement,
} from './parts/xml-elements'
import { wordPrefix } from './tracked-edit-xml'

/** The paragraphs with something in them that is not recorded as deleted. */
function paragraphsWithContent(elements: readonly XmlElement[]) {
  return new Set(
    elements.flatMap((element) => {
      const content =
        element.localName === 'oMath' ||
        (element.parent &&
          isWord(element.parent, 'r') &&
          !isWord(element, 'rPr') &&
          !isWord(element, 'commentReference'))
      const paragraph = content && nearestWordAncestor(element, 'p')
      return paragraph &&
        !nearestWordAncestor(element, 'del') &&
        !nearestWordAncestor(element, 'moveFrom')
        ? [paragraph.start]
        : []
    }),
  )
}

/**
 * The paragraphs that become one with `anchor` when the deletion of its mark is
 * accepted, and the look they take: that of the first with anything left in it.
 * Accepting keeps the look of the last, so it has to be given the first one's.
 * There are none when only the last has anything left, which keeps its own.
 */
export function paragraphsJoinedTo(
  document: OoxmlDocument,
  anchor: ParagraphAnchor,
): { look: string; paragraphs: ParagraphAnchor[] } | undefined {
  const { source } = requireEditablePart(document, anchor.partName).overlay
  const elements = parseXmlElements(source)
  const children = childrenByParent(elements)
  const start = elements.find(
    (element) =>
      isWord(element, 'p') && element.start === anchor.paragraphRange.start,
  )
  if (!start) return undefined
  const markDeleted = (paragraph: XmlElement) => {
    const { properties } = paragraphShell(children, paragraph)
    const mark = (properties && children.get(properties))?.find((element) =>
      isWord(element, 'rPr'),
    )
    return ((mark && children.get(mark)) ?? []).some(
      (element) => isWord(element, 'del') || isWord(element, 'moveFrom'),
    )
  }

  const joined = [start]
  for (;;) {
    const before = joined[0] && precedingParagraph(children, joined[0])
    if (!before || !isWord(before, 'p') || !markDeleted(before)) break
    joined.unshift(before)
  }
  for (;;) {
    const last = joined.at(-1)
    const next = last && nextParagraph(children, last, new Set())
    if (!next) break
    joined.push(next)
    if (!markDeleted(next)) break
  }

  const filled = paragraphsWithContent(elements)
  const first = joined.findIndex(({ start: at }) => filled.has(at))
  const model = joined[first]
  if (!model || first === joined.length - 1) return undefined
  const prefix = wordPrefix(source, model, 'p')
  const { properties } = paragraphShell(children, model)
  const anchors = new Map(
    [...document.paragraphAnchors.values()]
      .filter(({ partName }) => partName === anchor.partName)
      .map((item) => [item.paragraphRange.start, item]),
  )
  return {
    look: paragraphLook(
      properties ? source.slice(properties.start, properties.end) : '',
      prefix,
    ),
    paragraphs: joined.slice(first + 1).flatMap((paragraph) => {
      const found = anchors.get(paragraph.start)
      // A paragraph that is going altogether, or ends a section, keeps its look.
      return found &&
        wordPrefix(source, paragraph, 'p') === prefix &&
        (filled.has(paragraph.start) || paragraph === joined.at(-1)) &&
        !paragraphShell(children, paragraph).endsSection
        ? [found]
        : []
    }),
  }
}
