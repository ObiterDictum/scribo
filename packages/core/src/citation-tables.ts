import type {
  CitationRun,
  CitationSource,
  CitationTable,
  DocumentCitationStyle,
  DocumentEditOperation,
  DocumentModelWire,
} from '@scribo/contracts'

import { formatInBibliography, formatInTable } from './citation-oscola'
import {
  citationOccurrences,
  citedSources,
  documentCitationStyle,
  tabledCitations,
  type PlacedCitation,
} from './document-citations'
import { documentStory } from './document-model-text'

export const CITATION_TABLES: ReadonlyArray<{
  value: CitationTable
  label: string
}> = [
  { value: 'cases', label: 'Table of cases' },
  { value: 'legislation', label: 'Table of legislation' },
  { value: 'bibliography', label: 'Bibliography' },
]

type Entry = { source: CitationSource; runs: CitationRun[] }

/** The heading is what marks a table; without it the entries are just text. */
const headingId = (table: CitationTable) => `table-${table}`

export function tablesIn(model: DocumentModelWire): CitationTable[] {
  const ids = new Set(
    tabledCitations(model).map((item) => item.citation.source.id),
  )
  return CITATION_TABLES.map((item) => item.value).filter((table) =>
    ids.has(headingId(table)),
  )
}

/** The words that open a table, kept as a citation so it can be found again. */
export function tableHeading(
  table: CitationTable,
  style: DocumentCitationStyle,
  id: string,
) {
  const title =
    CITATION_TABLES.find((item) => item.value === table)?.label ?? table
  return tabled(
    { source: heading(table, title), runs: [{ text: title }] },
    {
      table,
      style,
      id,
    },
  )
}

const heading = (table: CitationTable, title: string): CitationSource => ({
  id: headingId(table),
  type: 'other',
  title,
})

function tabled(
  { source, runs }: Entry,
  {
    table,
    style,
    id,
  }: { table: CitationTable; style: DocumentCitationStyle; id: string },
) {
  const shown = runs.map((run) => run.text).join('')
  return { citation: { id, style, source, table, shown }, runs }
}

function tableOf(source: CitationSource): CitationTable {
  if (source.type === 'case') return 'cases'
  return source.type === 'legislation' || source.type === 'instrument'
    ? 'legislation'
    : 'bibliography'
}

const collator = new Intl.Collator('en-GB', {
  sensitivity: 'base',
  numeric: true,
  ignorePunctuation: true,
})

/** What a table should say, in the order it should say it. */
export function tableEntries(
  sources: readonly CitationSource[],
  table: CitationTable,
): Entry[] {
  const own = sources.filter((source) => tableOf(source) === table)
  if (table === 'bibliography') return formatInBibliography(own, collator)
  const entries = own.map((source) => {
    const runs = formatInTable(source)
    const text = runs.map((run) => run.text).join('')
    return { source, runs, key: text.replace(/^(?:The|An?) /u, '') }
  })
  const instrument = (source: CitationSource) =>
    source.type === 'instrument' ? 1 : 0
  return entries
    .sort(
      (left, right) =>
        instrument(left.source) - instrument(right.source) ||
        collator.compare(left.key, right.key),
    )
    .map(({ source, runs }) => ({ source, runs }))
}

type Plan = {
  table: CitationTable
  headingParagraph: string
  added: Entry[]
  changed: { placed: PlacedCitation; entry: Entry }[]
}

/**
 * Brings every table in line with what the document cites. New lines are added
 * empty and then filled, because an edit can only name a line that exists.
 */
export async function refreshCitationTables(
  start: DocumentModelWire,
  stage: (
    model: DocumentModelWire,
    operations: readonly DocumentEditOperation[],
  ) => Promise<DocumentModelWire>,
  newId: (table: CitationTable, source: CitationSource) => string = (
    table,
    source,
  ) => `${table}-${source.id}`,
): Promise<{
  model: DocumentModelWire
  batches: DocumentEditOperation[][]
}> {
  const tables = tablesIn(start)
  if (tables.length === 0) return { model: start, batches: [] }
  const style = documentCitationStyle(start) ?? 'oscola-5'
  const sources = citedSources(start)
  const placed = tabledCitations(start)
  const lines: DocumentEditOperation[] = []
  const plans = tables.flatMap((table): Plan[] => {
    const opening = placed.find(
      (item) => item.citation.source.id === headingId(table),
    )
    if (!opening) return []
    const wanted = tableEntries(sources, table)
    const present = placed.filter(
      (item) => item.citation.table === table && item !== opening,
    )
    const order = wanted.map((entry) => entry.source.id)
    const kept = new Map<string, PlacedCitation>()
    let furthest = -1
    for (const item of present) {
      const { id } = item.citation.source
      const at = order.indexOf(id)
      // Something no longer cited, listed twice or out of order goes.
      if (at > furthest) {
        furthest = at
        kept.set(id, item)
      } else if (isWholeLine(start, item)) {
        lines.push({ type: 'delete_paragraph', paragraphId: item.paragraphId })
      }
    }
    const added: Entry[] = []
    const changed: Plan['changed'] = []
    let above = opening.paragraphId
    for (const entry of wanted) {
      const line = kept.get(entry.source.id)
      if (line) {
        above = line.paragraphId
        changed.push({ placed: line, entry })
      } else {
        added.push(entry)
        lines.push({
          type: 'insert_paragraph_after',
          paragraphId: above,
          text: '',
        })
      }
    }
    return [{ table, headingParagraph: opening.paragraphId, added, changed }]
  })

  const batches: DocumentEditOperation[][] = []
  let model = start
  if (lines.length > 0) {
    batches.push(lines)
    model = await stage(model, lines)
  }
  const known = new Set(documentStory(start)?.paragraphs.map((item) => item.id))
  for (const line of lines) {
    // A new line may take the id of one that went.
    if (line.type === 'delete_paragraph') known.delete(line.paragraphId)
  }
  const after = documentStory(model)?.paragraphs ?? []
  const occurrences = citationOccurrences(model, tabledCitations(model))
  const filled = plans.flatMap((plan): DocumentEditOperation[] => {
    const { table, headingParagraph, added, changed } = plan
    const from = after.findIndex((item) => item.id === headingParagraph)
    const empty = after
      .slice(from + 1)
      .filter((item) => !known.has(item.id))
      .slice(0, added.length)
    const details = (source: CitationSource) => ({
      table,
      style,
      id: newId(table, source),
    })
    return [
      ...empty.flatMap((paragraph, index): DocumentEditOperation[] => {
        const entry = added[index]
        return entry
          ? [
              {
                type: 'insert_citation',
                paragraphId: paragraph.id,
                offset: 0,
                placement: 'text',
                ...tabled(entry, details(entry.source)),
              },
            ]
          : []
      }),
      ...changed.flatMap(({ placed: line, entry }): DocumentEditOperation[] => {
        const next = tabled(entry, {
          ...details(entry.source),
          id: line.citation.id,
        })
        const occurrence = [...occurrences].find(
          ([item]) => item.citation.id === line.citation.id,
        )?.[1]
        const { shown } = line.citation
        // Wording changed by hand is left as it is.
        return occurrence === undefined ||
          line.mixed ||
          shown === next.citation.shown ||
          line.text !== shown
          ? []
          : [{ type: 'update_citation', occurrence, ...next }]
      }),
    ]
  })
  if (filled.length > 0) {
    batches.push(filled)
    model = await stage(model, filled)
  }
  return { model, batches }
}

function isWholeLine(model: DocumentModelWire, item: PlacedCitation) {
  const text = documentStory(model)
    ?.paragraphs.find((paragraph) => paragraph.id === item.paragraphId)
    ?.runs.map((run) => run.text)
    .join('')
  return text?.trim() === item.text.trim()
}
