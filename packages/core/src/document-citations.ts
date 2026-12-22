import {
  readCitationInstruction,
  type CitationRun,
  type CitationSource,
  type DocumentCitation,
  type DocumentCitationStyle,
  type DocumentEditOperation,
  type DocumentModelWire,
  type DocumentParagraphWire,
} from '@scribo/contracts'
import { decodeXmlReferences } from '@scribo/ooxml'

import {
  FIRST_CITATION,
  formatOscola,
  type CitationPlace,
} from './citation-oscola'
import { documentStory } from './document-model-text'
import { documentNotes, runNoteRefs } from './document-page-notes'

export const DOCUMENT_CITATION_STYLES: ReadonlyArray<{
  value: DocumentCitationStyle
  label: string
}> = [
  { value: 'oscola-5', label: 'OSCOLA (5th edition)' },
  { value: 'oscola-4', label: 'OSCOLA (4th edition)' },
]

export function formatCitation(
  citation: DocumentCitation,
  place: CitationPlace = FIRST_CITATION,
): CitationRun[] {
  return formatOscola(citation, place)
}

export type PlacedCitation = {
  citation: DocumentCitation
  paragraphId: string
  from: number
  to: number
  text: string
  /** The number of the footnote it is in, or null in the text itself. */
  note: number | null
  /** Holds something other than words, such as a page break. */
  mixed: boolean
}

type Found = { cited: PlacedCitation[]; tabled: PlacedCitation[] }
const citationsByModel = new WeakMap<DocumentModelWire, Found>()

/** Every citation in the document, in the order a reader comes to them. */
export function documentCitations(
  model: DocumentModelWire,
): readonly PlacedCitation[] {
  return findCitations(model).cited
}

/** The lines of any tables of what the document cites, headings included. */
export function tabledCitations(
  model: DocumentModelWire,
): readonly PlacedCitation[] {
  return findCitations(model).tabled
}

function findCitations(model: DocumentModelWire): Found {
  const known = citationsByModel.get(model)
  if (known) return known
  const found: Found = { cited: [], tabled: [] }
  const notes = new Map(
    documentNotes(model)
      .filter((note) => note.kind === 'footnote')
      .map((note) => [note.noteId, note]),
  )
  const visit = (paragraph: DocumentParagraphWire, note: number | null) => {
    for (const item of paragraphFields(paragraph)) {
      if ('citation' in item) {
        // Clearing its words is how a citation is taken out of a sentence.
        if (item.text.trim()) {
          const list = item.citation.table ? found.tabled : found.cited
          list.push({ ...item, paragraphId: paragraph.id, note })
        }
        continue
      }
      const body = notes.get(item.noteId)
      if (!body || note !== null) continue
      notes.delete(item.noteId)
      for (const inside of body.paragraphs) visit(inside, Number(body.mark))
    }
  }
  const story = model.stories.find((item) => item.kind === 'document')
  for (const paragraph of story?.paragraphs ?? []) visit(paragraph, null)
  citationsByModel.set(model, found)
  return found
}

type FieldCitation = Omit<PlacedCitation, 'paragraphId' | 'note'>

const FIELD_TOKEN =
  /<w:fldChar\b[^>]*\bw:fldCharType="(begin|separate|end)"|<w:instrText\b[^>]*>([\s\S]*?)<\/w:instrText>/gu

function paragraphFields(
  paragraph: DocumentParagraphWire,
): (FieldCitation | { noteId: string })[] {
  const items: (FieldCitation | { noteId: string })[] = []
  const open: {
    instruction: string
    from?: number
    text: string
    mixed: boolean
  }[] = []
  let offset = 0
  for (const run of paragraph.runs) {
    const xml = run.preservedXmlFragments.join('')
    if (xml.includes('w:fldChar') || xml.includes('w:instrText')) {
      for (const [, marker, instruction] of xml.matchAll(FIELD_TOKEN)) {
        const top = open.at(-1)
        if (marker === 'begin') {
          for (const outer of open) outer.mixed = true
          open.push({ instruction: '', text: '', mixed: false })
        } else if (marker === 'separate') {
          if (top) top.from = offset
        } else if (marker === 'end') {
          open.pop()
          const citation = top && readCitationInstruction(top.instruction)
          if (citation && top.from !== undefined) {
            items.push({
              citation,
              from: top.from,
              to: offset,
              text: top.text,
              mixed: top.mixed,
            })
          }
        } else if (top && top.from === undefined && instruction) {
          top.instruction += decodeXmlReferences(instruction)
        }
      }
    } else if (
      open.length > 0 &&
      run.preservedXmlFragments.some((item) => !/^<w:rPr\b/u.test(item))
    ) {
      for (const field of open) field.mixed = true
    }
    if (xml.includes('w:footnoteReference')) {
      for (const { noteId, kind } of runNoteRefs(xml, run.id)) {
        if (kind === 'footnote') items.push({ noteId })
      }
    }
    for (const field of open) {
      if (field.from !== undefined) field.text += run.text
    }
    offset += run.text.length
  }
  return items
}

export function documentCitationStyle(
  model: DocumentModelWire,
): DocumentCitationStyle | undefined {
  return documentCitations(model)[0]?.citation.style
}

/** Each source once, in the order they are first cited. */
export function citedSources(model: DocumentModelWire): CitationSource[] {
  const sources = new Map<string, CitationSource>()
  for (const { citation } of documentCitations(model)) {
    if (!sources.has(citation.source.id)) {
      sources.set(citation.source.id, citation.source)
    }
  }
  return [...sources.values()]
}

const sameWords = (left = '', right = '') =>
  left.trim().toLowerCase() === right.trim().toLowerCase()

/** The document's own record of a source, when it is typed in again. */
export function knownSource(
  model: DocumentModelWire,
  source: CitationSource,
): CitationSource | undefined {
  return citedSources(model).find((item) => {
    if (item.type !== source.type) return false
    // A neutral citation is one case, however its name is written.
    if (item.neutral && source.neutral)
      return sameWords(item.neutral, source.neutral)
    return (
      sameWords(item.title, source.title) &&
      (source.type !== 'case' ||
        (item.report || source.report
          ? sameWords(item.report, source.report)
          : sameWords(item.court, source.court) &&
            sameWords(item.date, source.date))) &&
      sameWords(item.authors?.join(), source.authors?.join()) &&
      sameWords(item.edition, source.edition)
    )
  })
}

/** The citation at a position, or the only one in the footnote there. */
export function citationAt(
  model: DocumentModelWire,
  paragraphId: string,
  offset: number,
): PlacedCitation | undefined {
  const placed = documentCitations(model)
  const here = placed.filter((item) => item.paragraphId === paragraphId)
  const at = here.find((item) => item.from <= offset && offset <= item.to)
  if (at) return at
  const note = noteNumberedAt(model, paragraphId, offset)
  const noted = note
    ? placed.filter((item) =>
        note.paragraphs.some((paragraph) => paragraph.id === item.paragraphId),
      )
    : here.filter((item) => item.note !== null)
  return noted.length === 1 ? noted[0] : undefined
}

/** The footnote whose number is at a position in the text. */
function noteNumberedAt(
  model: DocumentModelWire,
  paragraphId: string,
  offset: number,
) {
  const paragraph = documentStory(model)?.paragraphs.find(
    (item) => item.id === paragraphId,
  )
  let end = 0
  for (const run of paragraph?.runs ?? []) {
    end += run.text.length
    if (end > offset) return undefined
    if (end < offset) continue
    const ref = runNoteRefs(run.preservedXmlFragments.join(''), run.id).find(
      (item) => item.kind === 'footnote',
    )
    if (ref) {
      return documentNotes(model).find(
        (item) => item.kind === 'footnote' && item.noteId === ref.noteId,
      )
    }
  }
  return undefined
}

/** A new citation goes beside one that is already there, not inside it. */
export function citationInsertOffset(
  model: DocumentModelWire,
  paragraphId: string,
  offset: number,
) {
  const around = documentCitations(model).find(
    (item) =>
      item.paragraphId === paragraphId &&
      item.from <= offset &&
      offset < item.to,
  )
  return around?.to ?? offset
}

function citationPlaces(placed: readonly PlacedCitation[]): CitationPlace[] {
  const firsts = new Map<string, PlacedCitation>()
  const inNote = new Map<number, Set<string>>()
  for (const item of placed) {
    const { id } = item.citation.source
    if (!firsts.has(id)) firsts.set(id, item)
    if (item.note === null) continue
    const sources = inNote.get(item.note) ?? new Set()
    sources.add(id)
    inNote.set(item.note, sources)
  }
  const shortForm = (item: PlacedCitation) =>
    formatCitation(
      { ...item.citation, pinpoint: undefined, named: undefined },
      {
        ...FIRST_CITATION,
        first: { note: item.note, sameNote: false },
      },
    )
      .map((run) => run.text)
      .join('')
  const alike = new Map<string, Set<string>>()
  for (const [id, item] of firsts) {
    if (item.note === null) continue
    // The short form carries the note number, so only a shared note clashes.
    const form = shortForm(item)
    alike.set(form, (alike.get(form) ?? new Set()).add(id))
  }
  return placed.map((item, index) => {
    const { id } = item.citation.source
    const first = firsts.get(id)
    if (!first || first === item) return FIRST_CITATION
    const before = item.note === null ? undefined : inNote.get(item.note - 1)
    const opensNote = placed[index - 1]?.note !== item.note
    return {
      first: {
        note: first.note,
        sameNote: first.note !== null && first.note === item.note,
      },
      followsItself: opensNote && before?.size === 1 && before.has(id),
      ambiguous:
        first.note !== null && (alike.get(shortForm(first))?.size ?? 0) > 1,
    }
  })
}

/**
 * What has to be rewritten for every citation to be in the right form with the
 * right footnote number. `change` applies an edit to some of them first.
 * Wording changed by hand is left as it is, unless its citation is edited.
 */
export function citationUpdates(
  model: DocumentModelWire,
  change: (placed: PlacedCitation) => DocumentCitation = ({ citation }) =>
    citation,
): DocumentEditOperation[] {
  const current = documentCitations(model)
  if (current.length === 0) return []
  const placed = current.map((item) => ({ ...item, citation: change(item) }))
  const places = citationPlaces(placed)
  const occurrences = citationOccurrences(model, current)
  return placed.flatMap((item, index): DocumentEditOperation[] => {
    const before = current[index]
    const occurrence = before && occurrences.get(before)
    if (!before || occurrence === undefined || before.mixed) return []
    const runs = formatCitation(item.citation, places[index])
    const shown = runs.map((run) => run.text).join('')
    const edited = item.citation !== before.citation
    if (!edited && shown === before.citation.shown) return []
    const at = before.text.indexOf(before.citation.shown)
    if (at === -1 && !edited) return []
    const prefix = before.text.slice(0, Math.max(0, at))
    const suffix =
      at === -1 ? '' : before.text.slice(at + before.citation.shown.length)
    return [
      {
        type: 'update_citation',
        occurrence,
        citation: { ...item.citation, shown },
        runs: [
          ...(prefix ? [{ text: prefix }] : []),
          ...runs,
          ...(suffix ? [{ text: suffix }] : []),
        ],
      },
    ]
  })
}

/** Counts citations with the same id in the order the file stores them. */
export function citationOccurrences(
  model: DocumentModelWire,
  citations: readonly PlacedCitation[],
) {
  const byParagraph = new Map<string, PlacedCitation[]>()
  for (const item of citations) {
    const list = byParagraph.get(item.paragraphId) ?? []
    list.push(item)
    byParagraph.set(item.paragraphId, list)
  }
  const seen = new Map<string, number>()
  const occurrences = new Map<PlacedCitation, number>()
  for (const story of model.stories) {
    if (story.kind !== 'document' && story.kind !== 'footnotes') continue
    for (const paragraph of story.paragraphs) {
      const placed = byParagraph.get(paragraph.id) ?? []
      for (const field of paragraphFields(paragraph)) {
        if (!('citation' in field)) continue
        const { id } = field.citation
        const count = seen.get(id) ?? 0
        seen.set(id, count + 1)
        const match = placed.find((item) => item.from === field.from)
        if (match) occurrences.set(match, count)
      }
    }
  }
  return occurrences
}

/** The next citation's wording, for a source cited already or a new one. */
export function previewCitation(
  model: DocumentModelWire,
  citation: Omit<DocumentCitation, 'shown'>,
): CitationRun[] {
  const first = documentCitations(model).find(
    (item) => item.citation.source.id === citation.source.id,
  )
  return formatCitation(
    { ...citation, shown: '-' },
    first && first.citation.id !== citation.id
      ? { ...FIRST_CITATION, first: { note: first.note, sameNote: false } }
      : FIRST_CITATION,
  )
}
