import type { DocumentStoryWire, DocumentTextRunWire } from '@scribo/contracts'
import type { OoxmlDocument } from '@scribo/ooxml'

export type RunSummary = {
  readonly id: string
  readonly text: string
  readonly styleId?: string
  readonly emphasis: readonly string[]
  readonly hyperlinkTarget?: string
}

type ParagraphSummary = {
  readonly id: string
  readonly styleId?: string
  readonly text: string
  readonly runs: readonly RunSummary[]
}

type StorySummary = {
  readonly kind: DocumentStoryWire['kind']
  readonly partName: string
  readonly paragraphCount: number
  readonly textLength: number
}

type DocumentCounts = {
  readonly paragraphs: number
  readonly tables: number
  readonly comments: number
  readonly footnotes: number
  readonly endnotes: number
  readonly trackedChanges: number
}

export type DocumentSummary = {
  readonly stories: readonly StorySummary[]
  readonly paragraphs: readonly ParagraphSummary[]
  readonly counts: DocumentCounts
  readonly warnings: readonly string[]
}

const decoder = new TextDecoder('utf-8', { fatal: false })

const emphasisMarkers: readonly (readonly [RegExp, string])[] = [
  [/<w:b(?:\s[^>]*)?\/?>/u, 'bold'],
  [/<w:i(?:\s[^>]*)?\/?>/u, 'italic'],
  [/<w:u(?:\s[^>]*)?\/?>/u, 'underline'],
  [/<w:strike(?:\s[^>]*)?\/?>/u, 'strikethrough'],
  [/<w:color(?:\s[^>]*)?\/?>/u, 'colour'],
  [/<w:sz(?:\s[^>]*)?\/?>/u, 'fontSize'],
  [/<w:highlight(?:\s[^>]*)?\/?>/u, 'highlight'],
  [/<w:vertAlign(?:\s[^>]*)?\/?>/u, 'vertAlign'],
  [/<w:smallCaps(?:\s[^>]*)?\/?>/u, 'smallCaps'],
]

function partXml(document: OoxmlDocument, partName: string): string | null {
  const part = document.sourceParts.get(partName)
  if (!part || part.kind !== 'xml') return null
  return part.overlay?.source ?? decoder.decode(part.originalPayload)
}

function runEmphasis(run: DocumentTextRunWire): string[] {
  const fragments = run.preservedXmlFragments.join('')
  if (!fragments) return []
  const marks: string[] = []
  for (const [pattern, label] of emphasisMarkers) {
    if (pattern.test(fragments)) marks.push(label)
  }
  return marks
}

function summariseRun(run: DocumentTextRunWire): RunSummary {
  return {
    id: run.id,
    text: run.text,
    ...(run.styleId === undefined ? {} : { styleId: run.styleId }),
    emphasis: runEmphasis(run),
    ...(run.hyperlinkTarget === undefined
      ? {}
      : { hyperlinkTarget: run.hyperlinkTarget }),
  }
}

function summariseParagraph(
  paragraph: DocumentStoryWire['paragraphs'][number],
): ParagraphSummary {
  return {
    id: paragraph.id,
    ...(paragraph.styleId === undefined ? {} : { styleId: paragraph.styleId }),
    text: paragraph.runs.map((run) => run.text).join(''),
    runs: paragraph.runs.map(summariseRun),
  }
}

function summariseStory(story: DocumentStoryWire): StorySummary {
  const textLength = story.paragraphs.reduce(
    (total, paragraph) =>
      total + paragraph.runs.reduce((sum, run) => sum + run.text.length, 0),
    0,
  )
  return {
    kind: story.kind,
    partName: story.partName,
    paragraphCount: story.paragraphs.length,
    textLength,
  }
}

function countTables(xml: string | null): number {
  if (!xml) return 0
  return [...xml.matchAll(/<w:tbl(?=[\s/>])/gu)].length
}

function countNoteEntries(
  xml: string | null,
  tag: 'footnote' | 'endnote',
): number {
  if (!xml) return 0
  const pattern = new RegExp(`<w:${tag}\\b[^>]*>`, 'gu')
  let count = 0
  for (const match of xml.matchAll(pattern)) {
    const tagText = match[0]
    const typeMatch = /\bw:type\s*=\s*"([^"]*)"/u.exec(tagText)
    if (typeMatch && typeMatch[1] !== 'normal') continue
    count += 1
  }
  return count
}

function storyByKind(
  document: OoxmlDocument,
  kind: DocumentStoryWire['kind'],
): DocumentStoryWire | undefined {
  return document.model.stories.find((story) => story.kind === kind)
}

export function summariseDocument(document: OoxmlDocument): DocumentSummary {
  const warnings: string[] = []
  const documentStory = storyByKind(document, 'document')
  const footnotesStory = storyByKind(document, 'footnotes')
  const endnotesStory = storyByKind(document, 'endnotes')
  const documentXml = documentStory
    ? partXml(document, documentStory.partName)
    : null
  const footnotesXml = footnotesStory
    ? partXml(document, footnotesStory.partName)
    : null
  const endnotesXml = endnotesStory
    ? partXml(document, endnotesStory.partName)
    : null

  if (!documentStory) warnings.push('No main document story was found.')
  const { changes, undecidableChanges = [] } = document.model
  const undecidable =
    changes.filter((change) => change.undecidable !== undefined).length +
    undecidableChanges.filter(({ changeId }) => changeId === undefined).length
  if (undecidable > 0) {
    warnings.push(
      `${String(undecidable)} tracked change(s) are marked undecidable and were preserved unchanged.`,
    )
  }

  const paragraphs = (documentStory?.paragraphs ?? []).map(summariseParagraph)
  const counts: DocumentCounts = {
    paragraphs: paragraphs.length,
    tables: countTables(documentXml),
    comments: document.model.comments.length,
    footnotes: countNoteEntries(footnotesXml, 'footnote'),
    endnotes: countNoteEntries(endnotesXml, 'endnote'),
    trackedChanges: document.model.changes.length,
  }

  return {
    stories: document.model.stories.map(summariseStory),
    paragraphs,
    counts,
    warnings,
  }
}
