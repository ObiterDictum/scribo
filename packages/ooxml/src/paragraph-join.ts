import { OoxmlError, type OoxmlDocument, type ParagraphAnchor } from './model'
import { requireEditablePart } from './model-edit-overlay'
import {
  applyParagraphJoins,
  paragraphShell,
  precedingParagraph,
} from './paragraph-mark-joins'
import { reparseDocument } from './parse'
import { parseXmlElements } from './parts/overlay'
import { childrenByParent, isWord } from './parts/xml-elements'

function neighbours(document: OoxmlDocument, anchor: ParagraphAnchor) {
  const { source } = requireEditablePart(document, anchor.partName).overlay
  const elements = parseXmlElements(source)
  const children = childrenByParent(elements)
  const paragraph = elements.find(
    (element) =>
      isWord(element, 'p') && element.start === anchor.paragraphRange.start,
  )
  const before = paragraph && precedingParagraph(children, paragraph)
  if (!paragraph || !before) throw new OoxmlError('model-node-not-editable')
  return {
    before: paragraphShell(children, before),
    paragraph: paragraphShell(children, paragraph),
  }
}

/** The paragraph that another would be joined onto. */
export function paragraphBefore(
  document: OoxmlDocument,
  anchor: ParagraphAnchor,
) {
  const { source } = requireEditablePart(document, anchor.partName).overlay
  const elements = parseXmlElements(source)
  const children = childrenByParent(elements)
  const listed = new Map(
    [...document.paragraphAnchors.values()]
      .filter(({ partName }) => partName === anchor.partName)
      .map((item) => [item.paragraphRange.start, item]),
  )
  let paragraph = elements.find(
    (element) =>
      isWord(element, 'p') && element.start === anchor.paragraphRange.start,
  )
  // An empty paragraph recorded as deleted is there, but is not listed.
  for (;;) {
    paragraph = paragraph && precedingParagraph(children, paragraph)
    if (
      !paragraph ||
      !isWord(paragraph, 'p') ||
      paragraphShell(children, paragraph).endsSection
    )
      throw new OoxmlError('model-node-not-editable')
    const found = listed.get(paragraph.start)
    if (found) return found
  }
}

/**
 * Joins a paragraph onto the end of the one before it, which keeps its look.
 * Comments, notes, pictures and tracked changes in either stay where they are.
 */
export function joinParagraph(
  document: OoxmlDocument,
  anchor: ParagraphAnchor,
) {
  const { before, paragraph } = neighbours(document, anchor)
  if (before.endsSection) throw new OoxmlError('model-node-not-editable')
  applyParagraphJoins(document, [
    {
      partName: anchor.partName,
      joined: [before],
      survivor: paragraph,
      // A section is described by the paragraph it ends with.
      keeper: paragraph.endsSection ? paragraph : before,
    },
  ])
  reparseDocument(document)
}
