import type {
  DocumentParagraphWire,
  DocumentStoryWire,
  DocumentStyleWire,
} from '@scribo/contracts'
import { paragraphPlainText } from './document-model-text'
import { drawingShapeFill } from './document-page-media'
import { bindMarginTable } from './document-page-table-margins'
import { normalisedText, parseWordTable } from './document-page-table-xml'

export type TableCellVAlign = 'top' | 'center' | 'bottom'

export type DisplayTableCell = {
  fill?: string
  span: number
  rowSpan?: number
  vMerge?: 'restart' | 'continue'
  mergeFill?: string
  mergeVAlign?: TableCellVAlign
  vAlign?: TableCellVAlign
  widthPct?: number
  minHeightPx?: number
  paragraphIds: string[]
  paragraphCount?: number
  paragraphTexts?: string[]
}

export type DisplayTable = {
  bordered: boolean
  styleId?: string
  rows: Array<{
    cells: DisplayTableCell[]
    heightPx?: number
    header?: boolean
  }>
  paragraphIds: string[]
}

const TABLE_CELL_PAD_X_PX = 8

export function cellWrapWidthPx(
  cell: DisplayTableCell,
  tableWidthPx: number,
  columnCount = 1,
) {
  const pct = cell.widthPct ?? (columnCount > 0 ? 100 / columnCount : 100)
  const pad = cell.fill ? 0 : TABLE_CELL_PAD_X_PX
  return Math.max(1, Math.round((tableWidthPx * pct) / 100) - pad)
}

export type StoryBlock =
  | { type: 'paragraph'; paragraph: DocumentParagraphWire }
  | { type: 'table'; table: DisplayTable }

export function storyTables(story: DocumentStoryWire): DisplayTable[] {
  return story.preservedXmlFragments
    .map(parseWordTable)
    .filter((table): table is DisplayTable => table !== undefined)
}

export function tableBordered(
  table: DisplayTable,
  styles: readonly DocumentStyleWire[],
): boolean {
  if (table.bordered) return true
  const seen = new Set<string>()
  let styleId = table.styleId
  while (styleId && !seen.has(styleId)) {
    seen.add(styleId)
    const style = styles.find((item) => item.styleId === styleId)
    if (!style) return false
    const borders = style.sourceFragment.match(
      /<w:tblBorders\b[^>]*>([\s\S]*?)<\/w:tblBorders>/u,
    )?.[1]
    if (borders !== undefined)
      return [...borders.matchAll(/\bw:val="([^"]+)"/gu)].some(
        (match) => !['nil', 'none'].includes(match[1] ?? ''),
      )
    styleId = style.basedOnStyleId
  }
  return false
}

export function rowPaintHeight(row: DisplayTable['rows'][number]): number {
  const filled = row.cells.some((cell) => cell.fill)
  const minCell = Math.max(0, ...row.cells.map((cell) => cell.minHeightPx ?? 0))
  const lines = Math.max(
    1,
    ...row.cells.map((cell) => Math.max(1, cell.paragraphIds.length)),
  )
  return Math.max(row.heightPx ?? 0, minCell, lines * 22, filled ? 48 : 28)
}

export function tablePaintHeight(table: DisplayTable): number {
  return table.rows.reduce((sum, row) => sum + rowPaintHeight(row), 0)
}

export type TablePaintCell = {
  cell: DisplayTableCell
  rowSpan: number
}

export type TablePaintRow = {
  row: DisplayTable['rows'][number]
  cells: TablePaintCell[]
}

export function tablePaintRows(table: DisplayTable): TablePaintRow[] {
  const positions = table.rows.map(cellPositions)
  const active: { start: number; end: number; until: number }[] = []
  const out: TablePaintRow[] = []
  for (const [rowIndex, row] of table.rows.entries()) {
    const cells: TablePaintCell[] = []
    for (const { cell, start, end } of positions[rowIndex] ?? []) {
      const covered = active.some(
        (block) =>
          block.until > rowIndex && block.start <= start && end <= block.end,
      )
      if (cell.vMerge === 'continue' && covered) continue
      const rowSpan = paintRowSpan(positions, rowIndex, start, end, cell)
      cells.push({ cell, rowSpan })
      if (rowSpan > 1) active.push({ start, end, until: rowIndex + rowSpan })
    }
    out.push({ row, cells })
  }
  return out
}

function cellPositions(row: DisplayTable['rows'][number]) {
  const positioned: { cell: DisplayTableCell; start: number; end: number }[] =
    []
  let column = 0
  for (const cell of row.cells) {
    positioned.push({ cell, start: column, end: column + cell.span })
    column += cell.span
  }
  return positioned
}

function paintRowSpan(
  positions: ReturnType<typeof cellPositions>[],
  rowIndex: number,
  start: number,
  end: number,
  cell: DisplayTableCell,
): number {
  if (
    cell.vMerge !== 'continue' &&
    (cell.rowSpan === undefined || cell.rowSpan <= 1)
  ) {
    return 1
  }
  const limit =
    cell.vMerge === 'continue' ? Number.POSITIVE_INFINITY : (cell.rowSpan ?? 1)
  let run = 1
  while (
    run < limit &&
    (positions[rowIndex + run] ?? []).some(
      (item) =>
        item.cell.vMerge === 'continue' &&
        item.start === start &&
        item.end === end,
    )
  ) {
    run += 1
  }
  return run
}

export function storyBlocks(story: DocumentStoryWire): StoryBlock[] {
  const tables = storyTables(story).map((table) =>
    story.kind === 'header' || story.kind === 'footer'
      ? bindMarginTable(table, story.paragraphs, story.kind)
      : table,
  )
  const used = new Set<string>()
  const placed = new Set<DisplayTable>()
  const blocks: StoryBlock[] = []

  if (story.kind === 'header' || story.kind === 'footer') {
    for (const table of tables) {
      blocks.push({ type: 'table', table })
      placed.add(table)
      for (const id of table.paragraphIds) used.add(id)
      if (story.kind === 'footer') {
        for (const paragraph of story.paragraphs) {
          if (used.has(paragraph.id)) continue
          if (paragraphPlainText(paragraph).trim()) continue
          const fill = paragraph.runs
            .flatMap((run) => run.preservedXmlFragments)
            .some((xml) => drawingShapeFill(xml))
          if (fill) used.add(paragraph.id)
        }
      }
    }
  }

  for (const paragraph of story.paragraphs) {
    if (used.has(paragraph.id)) continue
    const table = tables.find((item) => {
      if (placed.has(item)) return false
      return bindTableParagraphs(
        item,
        story.paragraphs,
        used,
      ).paragraphIds.includes(paragraph.id)
    })
    if (table) {
      const bound = bindTableParagraphs(table, story.paragraphs, used)
      blocks.push({ type: 'table', table: bound })
      placed.add(table)
      for (const id of bound.paragraphIds) used.add(id)
      continue
    }
    used.add(paragraph.id)
    blocks.push({ type: 'paragraph', paragraph })
  }

  return blocks
}

type CellNeighbours = Map<string, { previous?: string; next?: string }>

const cellNeighboursByStory = new WeakMap<DocumentStoryWire, CellNeighbours>()

export function tableCellNeighbours(
  story: DocumentStoryWire | undefined,
): CellNeighbours {
  const cached = story ? cellNeighboursByStory.get(story) : undefined
  if (cached) return cached
  const neighbours: CellNeighbours = new Map()
  for (const block of story ? storyBlocks(story) : []) {
    if (block.type !== 'table') continue
    const cells = block.table.rows
      .flatMap((row) => row.cells)
      .filter((cell) => cell.paragraphIds.length > 0)
    cells.forEach((cell, index) => {
      const previous = cells[index - 1]?.paragraphIds[0]
      const next = cells[index + 1]?.paragraphIds[0]
      for (const id of cell.paragraphIds) {
        neighbours.set(id, {
          ...(previous ? { previous } : {}),
          ...(next ? { next } : {}),
        })
      }
    })
  }
  if (story) cellNeighboursByStory.set(story, neighbours)
  return neighbours
}

export function storyTableCellIds(
  story: DocumentStoryWire | undefined,
): Set<string> {
  const ids = new Set<string>()
  if (!story) return ids
  for (const block of storyBlocks(story)) {
    if (block.type !== 'table') continue
    for (const id of block.table.paragraphIds) ids.add(id)
  }
  return ids
}

function bindTableParagraphs(
  table: DisplayTable,
  paragraphs: DocumentParagraphWire[],
  used: Set<string>,
): DisplayTable {
  const available = new Set(
    paragraphs
      .filter((paragraph) => !used.has(paragraph.id))
      .map((paragraph) => paragraph.id),
  )
  if (
    table.paragraphIds.length > 0 &&
    table.paragraphIds.every((id) => available.has(id))
  ) {
    return table
  }
  if (table.paragraphIds.some((id) => available.has(id))) return table

  const unused = paragraphs.filter((paragraph) => !used.has(paragraph.id))
  let index = textMatchedStart(table, unused)
  const rows = table.rows.map((row) => ({
    ...row,
    cells: row.cells.map((cell) => {
      const take = Math.max(
        cell.paragraphCount ?? cell.paragraphIds.length,
        cell.paragraphIds.length,
        1,
      )
      const paragraphIds = unused
        .slice(index, index + take)
        .map((item) => item.id)
      index += take
      return { ...cell, paragraphIds }
    }),
  }))
  return {
    ...table,
    rows,
    paragraphIds: rows.flatMap((row) =>
      row.cells.flatMap((cell) => cell.paragraphIds),
    ),
  }
}

function textMatchedStart(
  table: DisplayTable,
  unused: DocumentParagraphWire[],
): number {
  const cells = table.rows.flatMap((row) => row.cells)
  if (cells.some((cell) => cell.paragraphTexts === undefined)) return 0
  const expected = cells.flatMap((cell) => {
    const texts = cell.paragraphTexts ?? []
    return texts.length > 0 ? texts : ['']
  })
  const texts = unused.map((paragraph) =>
    normalisedText(paragraphPlainText(paragraph)),
  )
  for (let start = 0; start + expected.length <= texts.length; start += 1) {
    if (expected.every((text, offset) => texts[start + offset] === text))
      return start
  }
  return 0
}
