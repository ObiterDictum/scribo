import { carryComments } from './comment-carry'
import type { OoxmlDocument } from './model'
import { parseXmlElements, setOverlayReplacement } from './parts/overlay'
import { childrenByParent, isWord, type XmlElement } from './parts/xml-elements'
import { planTableRemoval, removedTableRanges } from './table-removal'

/** What each one follows is the formatting there is now. */
const EARLIER_FORMATTING = new Set([
  'rPrChange',
  'pPrChange',
  'sectPrChange',
  'tblPrChange',
  'tblPrExChange',
  'tblGridChange',
  'trPrChange',
  'tcPrChange',
  'numberingChange',
])

/**
 * Accepts deleted cells and formatting, for a copy only to be read. Deciding
 * on the changes in a document leaves deleted cells in it, and any formatting
 * it can't put back. Says how many cells were recorded as deleted.
 */
export function acceptCellsAndFormatting(document: OoxmlDocument) {
  let changed = false
  let deletedCells = 0
  for (const [partName, part] of document.sourceParts) {
    if (part.kind !== 'xml' || !part.overlay) continue
    const elements = parseXmlElements(part.overlay.source)
    const children = childrenByParent(elements)
    const records = (element: XmlElement, properties: string, name: string) =>
      (children.get(element) ?? [])
        .filter((child) => isWord(child, properties))
        .flatMap((child) => children.get(child) ?? [])
        .some((child) => isWord(child, name))
    const cellsGone = elements.filter(
      (element) => isWord(element, 'tc') && records(element, 'tcPr', 'cellDel'),
    )
    const gone = new Set([
      ...cellsGone,
      ...elements.filter(
        (element) =>
          EARLIER_FORMATTING.has(element.localName) &&
          isWord(element, element.localName),
      ),
    ])
    const removed = removedTableRanges(elements, gone)
    deletedCells += cellsGone.length
    if (removed.length === 0) continue
    for (const edit of planTableRemoval(
      part.overlay.source,
      elements,
      gone,
      removed,
    ).edits)
      setOverlayReplacement(
        part.overlay,
        `accepted:${String(edit.start)}:${String(edit.end)}`,
        edit,
      )
    part.dirty = true
    changed = true
    carryComments(document, partName, removed)
  }
  return { changed, deletedCells }
}
