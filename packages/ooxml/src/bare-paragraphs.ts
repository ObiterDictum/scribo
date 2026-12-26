import type { OoxmlDocument } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { parseXmlElements } from './parts/overlay'
import { childrenByParent, isWord, type XmlElement } from './parts/xml-elements'

const HOLDS_NOTHING = new Set([
  'pPr',
  'rPr',
  'proofErr',
  'lastRenderedPageBreak',
])
const WRAPPERS = new Set([
  'r',
  'hyperlink',
  'smartTag',
  'ins',
  'del',
  'moveFrom',
  'moveTo',
])

export function isBare(
  children: ReturnType<typeof childrenByParent>,
  parent: XmlElement,
  isTaken: (element: XmlElement) => boolean = () => false,
): boolean {
  return (children.get(parent) ?? []).every(
    (element) =>
      isTaken(element) ||
      (isWord(element, element.localName) &&
        (HOLDS_NOTHING.has(element.localName) ||
          (WRAPPERS.has(element.localName) &&
            isBare(children, element, isTaken)))),
  )
}

export function bareParagraphIds(document: OoxmlDocument): Set<string> {
  const bare = new Set<string>()
  for (const { partName } of document.model.stories) {
    const elements = parseXmlElements(
      requireEditablePart(document, partName).overlay.source,
    )
    const children = childrenByParent(elements)
    const starts = new Set(
      elements
        .filter((element) => isWord(element, 'p') && isBare(children, element))
        .map(({ start }) => start),
    )
    for (const [id, anchor] of document.paragraphAnchors)
      if (
        anchor.partName === partName &&
        starts.has(anchor.paragraphRange.start)
      )
        bare.add(id)
  }
  return bare
}
