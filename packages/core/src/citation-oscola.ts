import type {
  CitationRun,
  CitationSource,
  DocumentCitation,
} from '@scribo/contracts'

/** Where a citation stands among the others, which decides its form. */
export type CitationPlace = {
  /** The footnote with the full citation, once there has been one. */
  first?: { note: number | null; sameNote: boolean }
  /** The footnote before this one cites this source and nothing else. */
  followsItself: boolean
  /** Another source first cited in that footnote has the same short form. */
  ambiguous: boolean
}

export const FIRST_CITATION: CitationPlace = {
  followsItself: false,
  ambiguous: false,
}

/**
 * OSCOLA, fifth edition (2026). The fourth edition is the same for what is
 * covered here, except that it uses "ibid" for a source cited in the note before.
 */
export function formatOscola(
  citation: DocumentCitation,
  place: CitationPlace,
): CitationRun[] {
  const { source } = citation
  if (!place.first) return tidyRuns(fullCitation(citation))
  const pinpoint = citationPinpoint(citation)
  if (citation.style === 'oscola-4' && place.followsItself) {
    return tidyRuns([{ text: 'ibid' }, ...after(' ', pinpoint)])
  }
  if (source.type === 'legislation' || source.type === 'instrument') {
    return tidyRuns(
      source.short
        ? [{ text: source.short }, ...after(', ', pinpoint)]
        : fullCitation(citation),
    )
  }
  const { note, sameNote } = place.first
  const reference = note === null || sameNote ? '' : `(n ${String(note)})`
  const name =
    citation.named && source.type === 'case' && reference
      ? []
      : shortCitation(source, place.ambiguous)
  return tidyRuns([
    ...name,
    ...after(name.length > 0 ? ' ' : '', reference),
    ...after(' ', pinpoint),
  ])
}

function fullCitation(citation: DocumentCitation): CitationRun[] {
  const { source } = citation
  const pinpoint = citationPinpoint(citation)
  const authors = nameList(source.authors)
  const by = after('', authors && `${authors}, `)
  switch (source.type) {
    case 'case':
      return [
        ...(citation.named
          ? []
          : [{ text: source.title, italic: true }, { text: ' ' }]),
        { text: caseReference(source) },
        ...definedShort(source, caseShortName(source.title)),
        ...after(' ', pinpoint),
      ]
    case 'legislation':
    case 'instrument':
      return [
        { text: source.title },
        ...after(', ', source.number && instrumentNumber(source.number)),
        ...definedShort(source),
        ...after(source.short ? ' ' : ', ', pinpoint),
      ]
    case 'book': {
      const editors = nameList(source.editors)
      return [
        ...(authors ? by : after('', editors && `${editorLabel(source)}, `)),
        { text: source.title, italic: true },
        ...publication(source, authors && editors ? `${editors} ed` : ''),
        ...after(' vol ', source.volume),
        ...after(source.volume ? ', ' : ' ', pinpoint),
      ]
    }
    case 'chapter':
      return [
        ...by,
        { text: quoted(source.title) },
        { text: ' in ' },
        ...after('', source.editors?.length && `${editorLabel(source)}, `),
        ...italic(source.container),
        ...publication(source),
        ...after(' ', pinpoint),
      ]
    case 'article':
      return [
        ...by,
        { text: quoted(source.title) },
        ...after(' ', articleYear(source)),
        ...after(' ', source.volume),
        ...after(' ', source.container),
        ...after(' ', source.page),
        ...after(', ', pinpoint),
      ]
    case 'newspaper':
      return [
        ...by,
        { text: quoted(source.title) },
        ...(source.container ? [{ text: ' ' }] : []),
        ...italic(source.container),
        ...after(' ', source.date && `(${source.date})`),
        ...after(' ', pinpoint ?? source.page),
        ...webAddress(source),
      ]
    case 'report':
      return [
        ...by,
        { text: source.title, italic: true },
        ...after(' ', bracketed([source.number, source.year])),
        ...after(' ', pinpoint),
      ]
    case 'website':
      return [
        ...by,
        { text: quoted(source.title) },
        ...(source.container || source.date ? [{ text: ' (' }] : []),
        ...italic(source.container),
        ...after(source.container ? ', ' : '', source.date),
        ...(source.container || source.date ? [{ text: ')' }] : []),
        ...after(' ', pinpoint),
        ...webAddress(source),
      ]
    case 'other':
      return [{ text: source.title }, ...after(' ', pinpoint)]
  }
}

/** The form later citations use, without the footnote number. */
export function shortCitation(
  source: CitationSource,
  withTitle = false,
): CitationRun[] {
  if (source.type === 'case') {
    return [{ text: source.short ?? caseShortName(source.title), italic: true }]
  }
  if (source.type === 'legislation' || source.type === 'instrument') {
    return [{ text: source.short ?? source.title }]
  }
  const names = source.authors?.length ? source.authors : source.editors
  const surnames =
    source.short ??
    (source.type === 'chapter' && !source.authors?.length
      ? undefined
      : names && nameList(names.map(surname)))
  const title = {
    text: isItalicTitle(source) ? source.title : quoted(source.title),
    ...(isItalicTitle(source) ? { italic: true } : {}),
  }
  if (source.type === 'other') return [{ text: source.short ?? source.title }]
  if (!surnames) return [title]
  return withTitle ? [{ text: `${surnames}, ` }, title] : [{ text: surnames }]
}

function isItalicTitle(source: CitationSource) {
  return source.type === 'book' || source.type === 'report'
}

const INTRODUCED = /^(?:re|ex p)\s/iu

/** The name a case goes by once it has been cited in full. */
export function caseShortName(name: string) {
  const nickname = /\((The [^()]+)\)\s*$/u.exec(name)?.[1]
  if (nickname) return nickname
  const review = /^R \(([^()]+)\) v /u.exec(name)?.[1]
  if (review) return review
  const exParte = /,? ex p(?:arte)? (.+)$/u.exec(name)?.[1]
  if (exParte) return exParte
  if (name.startsWith('R v ')) return name
  if (INTRODUCED.test(name)) return name.replace(/\s*\([^()]*\)/gu, '')
  return name.split(/ [vc] /u)[0] ?? name
}

const NEUTRAL =
  /^\[\d{4}\] (?:UK|EW|NI|CS|HCJ|SC|IE|EU|FCA|HCA|SCC|NZ|SG|HK|ZA)[A-Za-z]* (?:[A-Z][A-Za-z]* )?\d+(?: \([A-Za-z ]+\))?$/u

/** Reads a case reference pasted in whole, as `Name [2008] UKHL 13, …`. */
export function splitCaseCitation(
  text: string,
): Pick<CitationSource, 'title' | 'neutral' | 'report' | 'court'> | undefined {
  const [, title, references] =
    /^(.+?),?\s+((?:\[\d{4}\]|\(\d{4}(?:[–-]\d{2,4})?\))\s.+?)\.?$/u.exec(
      text.trim(),
    ) ?? []
  if (!title || !references) return undefined
  const parts = references.split(/[,;]\s+(?=[[(]\d{4})/u)
  const neutral = parts.find((part) => NEUTRAL.test(part))
  const [reported] = parts.filter((part) => part !== neutral)
  const [, report, court] =
    /^(.*?)(?:\s+\(([A-Z][A-Za-z ]*)\))?$/u.exec(reported ?? '') ?? []
  return {
    title,
    ...(neutral ? { neutral } : {}),
    ...(report ? { report } : {}),
    ...(court ? { court } : {}),
  }
}

function definedShort(source: CitationSource, usual?: string): CitationRun[] {
  const { short, title } = source
  if (!short || short === usual || (usual && title.includes(short))) return []
  return [{ text: ` (‘${short}’)` }]
}

function caseReference(source: CitationSource) {
  if (!source.neutral && !source.report) {
    return bracketed([source.court, source.date])
  }
  const references = [source.neutral, source.report].filter(Boolean).join(', ')
  // A neutral citation already names the court.
  return source.court && !source.neutral
    ? `${references} (${source.court})`
    : references
}

function citationPinpoint({ pinpoint, source }: DocumentCitation) {
  if (!pinpoint) return undefined
  const dashed = pinpoint.replace(/(\d\]?)\s*[-–]\s*(?=\[?\d)/gu, '$1–')
  if (source.type !== 'case' || !source.neutral) return dashed
  // Judgments with a neutral citation are cited by paragraph.
  const [, numbers = '', rest = ''] = /^([\d\s,–]*)(.*)$/u.exec(dashed) ?? []
  return numbers.replace(/\d+/gu, '[$&]') + rest
}

function instrumentNumber(number: string) {
  return /^\d/u.test(number) ? `SI ${number}` : number
}

function articleYear({ year, volume }: CitationSource) {
  if (!year || /^[[(]/u.test(year)) return year
  return volume ? `(${year})` : `[${year}]`
}

function publication(source: CitationSource, ...before: string[]) {
  return after(
    ' ',
    bracketed([
      ...before,
      source.edition && editionLabel(source.edition),
      [source.publisher, source.year].filter(Boolean).join(' '),
    ]),
  )
}

function editionLabel(edition: string) {
  const value = edition.replace(/\s*(?:edn|ed|edition)\.?$/iu, '').trim()
  if (/^(?:1|1st|first)$/iu.test(value)) return ''
  if (!/^\d+$/u.test(value)) return value ? `${value} edn` : ''
  const number = Number(value)
  const teen = number % 100 >= 11 && number % 100 <= 13
  const suffix = teen ? 'th' : (['th', 'st', 'nd', 'rd'][number % 10] ?? 'th')
  return `${value}${suffix} edn`
}

function editorLabel({ editors = [] }: CitationSource) {
  return `${nameList(editors) ?? ''} (${editors.length > 1 ? 'eds' : 'ed'})`
}

function webAddress({ url, accessed }: CitationSource): CitationRun[] {
  if (!url) return []
  const doi = /^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\S+)$/iu.exec(
    url,
  )?.[1]
  if (doi) return [{ text: ` DOI: ${doi}` }]
  // A permanent link does not need the day it was looked at.
  const lasting = /^https?:\/\/perma\.cc\//iu.test(url)
  return [
    { text: ` <${url}>` },
    ...after(' accessed ', lasting ? undefined : accessed),
  ]
}

function nameList(names: readonly string[] | undefined) {
  if (!names?.length) return undefined
  if (names.length > 3) return `${names[0] ?? ''} and others`
  if (names.length === 1) return names[0]
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
}

const ORGANISATION =
  /\b(?:of|and|the|&|agency|association|authority|bank|board|centre|commission|committee|company|council|court|department|foundation|government|group|institute|ltd|ministry|nations|office|organi[sz]ation|parliament|plc|service|society|union|university)\b/iu

function surname(name: string) {
  if (ORGANISATION.test(name)) return name
  return /(?:(?:^|\s)(?:[a-z]\S*\s+)*)(\S+)$/u.exec(name)?.[0].trim() ?? name
}

function quoted(title: string) {
  return `‘${title.replace(/‘([^‘’]+)’(?!\p{L})/gu, '“$1”')}’`
}

function bracketed(parts: readonly (string | undefined)[]) {
  const text = parts.filter(Boolean).join(', ')
  return text ? `(${text})` : ''
}

function italic(text: string | undefined): CitationRun[] {
  return text ? [{ text, italic: true }] : []
}

function after(
  before: string,
  text: string | number | false | undefined,
): CitationRun[] {
  return text ? [{ text: `${before}${String(text)}` }] : []
}

function tidyRuns(runs: readonly CitationRun[]): CitationRun[] {
  const tidied: CitationRun[] = []
  for (const run of runs) {
    const text = run.text.replace(/(\p{L})'(\p{L})/gu, '$1’$2')
    if (!text) continue
    const last = tidied.at(-1)
    if (last && Boolean(last.italic) === Boolean(run.italic)) last.text += text
    else tidied.push({ text, ...(run.italic ? { italic: true } : {}) })
  }
  const last = tidied.at(-1)
  if (last) last.text = last.text.trimEnd()
  return tidied
}
