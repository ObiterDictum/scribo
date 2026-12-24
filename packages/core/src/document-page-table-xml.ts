import { twipToPx } from './document-page-units'
import type {
  DisplayTable,
  DisplayTableCell,
  TableCellVAlign,
} from './document-page-tables'

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const WORD_2010_NS = 'http://schemas.microsoft.com/office/word/2010/wordml'
const TABLE_WRAP = `xmlns:w="${WORD_NS}" xmlns:w14="${WORD_2010_NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:v="urn:schemas-microsoft-com:vml"`

export function normalisedText(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

const TRACKED = new Set(['ins', 'del', 'moveFrom', 'moveTo'])

export function parseWordTable(xml: string): DisplayTable | undefined {
  if (!xml.includes('<w:tbl')) return undefined
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) return undefined
  const structure = tableStructureXml(xml)
  const document = new DOMParser().parseFromString(
    `<root ${TABLE_WRAP}>${structure}</root>`,
    'application/xml',
  )
  if (document.querySelector('parsererror')) return undefined
  const tbl = local(document.documentElement, 'tbl')[0]
  if (!tbl) return undefined

  const tableFill = shdFill(children(children(tbl, 'tblPr')[0], 'shd')[0])
  const columnPcts = gridColumnPcts(children(tbl, 'tblGrid')[0])
  const rows = tableRows(tbl).map((tr) => {
    let column = 0
    const heightPx = rowHeightPx(tr)
    return {
      ...(heightPx ? { heightPx } : {}),
      ...(children(children(tr, 'trPr')[0], 'tblHeader').some(
        (el) => !['0', 'false', 'off'].includes(attr(el, 'val') ?? 'true'),
      )
        ? { header: true }
        : {}),
      cells: tableCells(tr).map((tc) => {
        const tcPr = children(tc, 'tcPr')[0]
        const spanEl = tcPr ? children(tcPr, 'gridSpan')[0] : undefined
        const span = Number(attr(spanEl, 'val') ?? '1')
        const safeSpan = Number.isFinite(span) && span > 0 ? span : 1
        const vMergeEl = tcPr ? children(tcPr, 'vMerge')[0] : undefined
        const vMerge = vMergeEl
          ? attr(vMergeEl, 'val') === 'restart'
            ? ('restart' as const)
            : ('continue' as const)
          : undefined
        const vAlign = tableCellVAlign(
          tcPr ? children(tcPr, 'vAlign')[0] : undefined,
        )
        const fill =
          shdFill(tcPr ? children(tcPr, 'shd')[0] : undefined) ?? tableFill
        const widthPct = columnPcts
          .slice(column, column + safeSpan)
          .reduce((sum, value) => sum + value, 0)
        column += safeSpan
        const paragraphIds = paragraphIdsInCell(tc)
        const paragraphCount = paragraphCountInCell(tc)
        return {
          span: safeSpan,
          paragraphIds,
          paragraphCount,
          ...(vMerge ? { vMerge } : {}),
          ...(vAlign ? { vAlign } : {}),
          ...(paragraphIds.length < paragraphCount || paragraphCount === 0
            ? {
                paragraphTexts: cellParagraphs(tc).map((paragraph) =>
                  normalisedText(
                    local(paragraph, 't')
                      .filter((text) => !insideChange(text, paragraph))
                      .map((text) => text.textContent ?? '')
                      .join(''),
                  ),
                ),
              }
            : {}),
          ...(fill ? { fill } : {}),
          ...(widthPct > 0 ? { widthPct } : {}),
          ...(heightPx ? { minHeightPx: heightPx } : {}),
        }
      }),
    }
  })
  resolveVerticalMerges(rows)

  const paragraphIds = rows.flatMap((row) =>
    row.cells.flatMap((cell) => cell.paragraphIds),
  )
  if (rows.length === 0) return undefined
  const styleId = attr(
    children(children(tbl, 'tblPr')[0], 'tblStyle')[0],
    'val',
  )
  return {
    bordered:
      structure.includes('<w:tblBorders') || structure.includes('<w:tcBorders'),
    ...(styleId ? { styleId } : {}),
    rows,
    paragraphIds,
  }
}

function resolveVerticalMerges(rows: DisplayTable['rows']): void {
  const open = new Map<number, { cell: DisplayTableCell; span: number }>()
  for (const row of rows) {
    const next = new Map<number, { cell: DisplayTableCell; span: number }>()
    let column = 0
    for (const cell of row.cells) {
      const start = column
      column += cell.span
      if (cell.vMerge === 'restart') {
        next.set(start, { cell, span: cell.span })
        continue
      }
      if (cell.vMerge !== 'continue') continue
      const merge = open.get(start)
      if (!merge || merge.span !== cell.span) continue
      merge.cell.rowSpan = (merge.cell.rowSpan ?? 1) + 1
      cell.mergeFill = merge.cell.fill
      cell.mergeVAlign = merge.cell.vAlign
      next.set(start, merge)
    }
    open.clear()
    for (const [key, value] of next) open.set(key, value)
  }
}

function tableCellVAlign(el: Element | undefined): TableCellVAlign | undefined {
  const value = attr(el, 'val')
  return value === 'top' || value === 'center' || value === 'bottom'
    ? value
    : undefined
}

function tableStructureXml(xml: string) {
  return xml
    .replace(/<w:drawing\b[\s\S]*?<\/w:drawing>/gi, '')
    .replace(/<w:pict\b[\s\S]*?<\/w:pict>/gi, '')
    .replace(
      /<w:(tblPr|tblPrEx|tblGrid|trPr|tcPr)Change\b[\s\S]*?<\/w:\1Change>/g,
      '',
    )
}

function tableRows(tbl: Element): Element[] {
  return local(tbl, 'tr').filter((row) => nearest(row, 'tbl') === tbl)
}

function tableCells(row: Element): Element[] {
  return local(row, 'tc').filter((cell) => nearest(cell, 'tr') === row)
}

function gridColumnPcts(grid: Element | undefined): number[] {
  if (!grid) return []
  const widths = children(grid, 'gridCol').map((column) =>
    Number(attr(column, 'w') ?? '0'),
  )
  const total = widths.reduce((sum, value) => sum + value, 0)
  if (total <= 0) return []
  return widths.map((value) => (value / total) * 100)
}

function rowHeightPx(row: Element): number | undefined {
  const height = children(children(row, 'trPr')[0], 'trHeight')[0]
  const value = Number(attr(height, 'val') ?? '')
  if (!Number.isFinite(value) || value <= 0) return undefined
  return Math.max(1, Math.round(twipToPx(value)))
}

function shdFill(shd: Element | undefined): string | undefined {
  const fill = hexFill(attr(shd, 'fill'))
  if (fill) return fill
  const theme = attr(shd, 'themeFill')?.toLowerCase()
  if (theme === 'dk1' || theme === 'dk2') return '#3A3A3A'
  if (theme === 'bg2' || theme === 'lt2') return '#A6A6A6'
  return undefined
}

function paragraphIdsInCell(cell: Element): string[] {
  return cellParagraphs(cell)
    .map((paragraph) => attr(paragraph, 'paraId'))
    .filter((id): id is string => Boolean(id))
    .map((id) => `para-w14-${id}`)
}

function paragraphCountInCell(cell: Element): number {
  return cellParagraphs(cell).length
}

function cellParagraphs(cell: Element): Element[] {
  return [...cell.getElementsByTagName('*')].filter(
    (element) =>
      element.localName === 'p' &&
      nearest(element, 'tc') === cell &&
      !insideChange(element, cell) &&
      !removedWhole(element),
  )
}

function insideChange(element: Element, within: Element): boolean {
  for (
    let parent = element.parentElement;
    parent && parent !== within;
    parent = parent.parentElement
  ) {
    if (TRACKED.has(parent.localName)) return true
  }
  return false
}

/** An empty paragraph marked as deleted, which the story leaves out. */
function removedWhole(paragraph: Element): boolean {
  const mark = children(children(paragraph, 'pPr')[0], 'rPr')[0]
  return (
    children(mark, 'del').length > 0 &&
    local(paragraph, 'oMath').length === 0 &&
    !local(paragraph, 'r').some((run) =>
      [...run.children].some((child) => child.localName !== 'rPr'),
    )
  )
}

function hexFill(value: string | undefined): string | undefined {
  if (!value || value.toLowerCase() === 'auto' || value.toLowerCase() === 'nil')
    return undefined
  if (!/^[0-9A-Fa-f]{6}$/.test(value)) return undefined
  return `#${value}`
}

function children(parent: Element | undefined, localName: string): Element[] {
  if (!parent) return []
  return [...parent.children].filter((child) => child.localName === localName)
}

function local(parent: Element, localName: string): Element[] {
  return [...parent.getElementsByTagName('*')].filter(
    (element) => element.localName === localName,
  )
}

function nearest(element: Element, localName: string): Element | undefined {
  let current: Element | null = element.parentElement
  while (current) {
    if (current.localName === localName) return current
    current = current.parentElement
  }
  return undefined
}

function attr(
  element: Element | undefined,
  localName: string,
): string | undefined {
  if (!element) return undefined
  for (const attribute of element.attributes) {
    if (attribute.localName === localName) return attribute.value
  }
  return undefined
}
