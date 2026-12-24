import { carryComments } from './comment-carry'
import type { OoxmlDocument } from './model'
import { parseXmlElements, setOverlayReplacement } from './parts/overlay'
import {
  childrenByParent,
  elementRange,
  isWord,
  nearestWordAncestor,
  type XmlElement,
} from './parts/xml-elements'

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
 * Accepts the changes in tables and formatting, for a copy only to be read.
 * Deciding on the changes in a document leaves deleted rows and cells in it,
 * and any formatting it can't put back. Says how many cells were recorded as
 * deleted, and how many as merged, since neither is in the model's changes.
 */
export function acceptTablesAndFormatting(document: OoxmlDocument) {
  let changed = false
  let deletedCells = 0
  let mergedCells = 0
  for (const [partName, part] of document.sourceParts) {
    if (part.kind !== 'xml' || !part.overlay) continue
    const elements = parseXmlElements(part.overlay.source)
    const children = childrenByParent(elements)
    const records = (element: XmlElement, properties: string, name: string) =>
      (children.get(element) ?? [])
        .filter((child) => isWord(child, properties))
        .flatMap((child) => children.get(child) ?? [])
        .some((child) => isWord(child, name))
    const cells = elements.filter((element) => isWord(element, 'tc'))
    const rows = elements.filter((element) => isWord(element, 'tr'))
    const cellsGone = cells.filter((cell) => records(cell, 'tcPr', 'cellDel'))
    const gone = new Set([
      ...cellsGone,
      ...rows.filter((row) => records(row, 'trPr', 'del')),
      ...elements.filter(
        (element) =>
          EARLIER_FORMATTING.has(element.localName) &&
          isWord(element, element.localName),
      ),
    ])
    const emptied = (
      holder: 'tr' | 'tbl',
      parts: readonly XmlElement[],
    ): void => {
      const left = new Map<XmlElement, boolean>()
      for (const item of parts) {
        const parent = nearestWordAncestor(item, holder)
        if (parent)
          left.set(parent, (left.get(parent) ?? false) || !gone.has(item))
      }
      for (const [parent, any] of left) if (!any) gone.add(parent)
    }
    emptied('tr', cells)
    emptied('tbl', rows)
    deletedCells += cellsGone.length
    const inside = (element: XmlElement) => {
      let { parent } = element
      while (parent && !gone.has(parent)) parent = parent.parent
      return parent !== undefined
    }
    mergedCells += cells.filter(
      (cell) =>
        records(cell, 'tcPr', 'cellMerge') && !gone.has(cell) && !inside(cell),
    ).length
    const ranges = [...gone]
      .filter((element) => !inside(element))
      .map(elementRange)
    if (ranges.length === 0) continue
    for (const { start, end } of ranges)
      setOverlayReplacement(part.overlay, `accepted:${String(start)}`, {
        start,
        end,
        value: '',
      })
    part.dirty = true
    changed = true
    carryComments(document, partName, ranges)
  }
  return { changed, deletedCells, mergedCells }
}
