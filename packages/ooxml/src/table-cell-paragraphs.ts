import type { OoxmlDocument } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { parseXmlElements } from './parts/overlay'
import { isWord, nearestWordAncestor } from './parts/xml-elements'

/** The ids of the paragraphs that are inside a table, in any story. */
export function tableParagraphIds(document: OoxmlDocument): Set<string> {
  const startsByPart = new Map<string, Set<number>>()
  const startsIn = (partName: string) => {
    let starts = startsByPart.get(partName)
    if (!starts) {
      const { source } = requireEditablePart(document, partName).overlay
      starts = new Set(
        parseXmlElements(source)
          .filter(
            (element) =>
              isWord(element, 'p') && nearestWordAncestor(element, 'tc'),
          )
          .map(({ start }) => start),
      )
      startsByPart.set(partName, starts)
    }
    return starts
  }
  return new Set(
    [...document.paragraphAnchors]
      .filter(([, { partName, paragraphRange }]) =>
        startsIn(partName).has(paragraphRange.start),
      )
      .map(([id]) => id),
  )
}
