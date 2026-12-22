import type { CitationSource } from '@scribo/contracts'

import {
  authorNames,
  journalName,
  plainAbbreviations,
  publisherName,
  tidyCaseName,
  titleCase,
} from './citation-paste-names'

export type PastedCitation = {
  source: Omit<CitationSource, 'id'>
  pinpoint?: string
  /** The text names it already, so its footnote does not. */
  named?: boolean
}

/** Pasted words, with the citations among them picked out. */
export type PastedPart = string | PastedCitation

const MAX_LENGTH = 4_000

const SIGNAL =
  /^(?:(?:and |but )?(?:see(?:,? (?:also|further|generally|for example|eg|e\.g\.),?)?|cf\.?|compare|contrast|applying|following|citing|quoting|eg,?|e\.g\.,?)|and|also|now) (?=\S)/iu

/**
 * Finds the citations in pasted text. Only text that can be read as a citation
 * from end to end counts, so nothing is dropped without being understood.
 * Prose may name an Act or list references in another style, so those are only
 * read in a footnote.
 */
export function readPastedCitations(
  pasted: string,
  where: 'note' | 'text',
): PastedPart[] | undefined {
  if (pasted.length > MAX_LENGTH) return undefined
  const text = pasted
    .replace(/\u200b|\u200c|\u200d|\ufeff/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  const parts: PastedPart[] = []
  const add = (part: PastedPart) => {
    const last = parts.at(-1)
    if (typeof part === 'string' && typeof last === 'string') {
      parts[parts.length - 1] = last + part
    } else if (part !== '') parts.push(part)
  }
  const whole = readCitation(text, where)
  if (whole) whole.forEach(add)
  else {
    // A semicolon separates citations, except between reports of one case.
    text.split(/(?<=;) (?![[(]\d{4})/u).forEach((piece, index) => {
      if (index > 0) add(' ')
      const closed = piece.endsWith(';')
      const one = readCitation(closed ? piece.slice(0, -1) : piece, where)
      if (one) [...one, closed ? ';' : ''].forEach(add)
      else add(piece)
    })
  }
  return parts.some((part) => typeof part !== 'string') ? parts : undefined
}

/** Reads one citation that is all there is, but for a signal before it. */
export function readCitation(
  text: string,
  where: 'note' | 'text',
): PastedPart[] | undefined {
  const signal = SIGNAL.exec(text)?.[0] ?? ''
  const closed = text.endsWith('.')
  const rest = text.slice(signal.length, closed ? -1 : undefined)
  const read =
    readCase(rest) ??
    readWork(rest) ??
    (where === 'note' ? (readLegislation(rest) ?? readReference(rest)) : null)
  if (!read) return undefined
  const { tail = '', ...citation } = read
  return [signal, citation, tail + (closed ? '.' : '')]
}

type Read = PastedCitation & { tail?: string }

const YEAR = String.raw`(?:\[\d{4}\]|\(\d{4}(?:[–/-]\d{2,4})?\))`
const DIVISION =
  'Ch|QB|KB|Comm|TCC|Admin|Fam|Pat|IPEC|SCCO|Admlty|Mercantile|COP|TC|AAC|LC|IAC|GRC'
const NEUTRAL = new RegExp(
  String.raw`\[\d{4}\] (?:UK|EW|NI|CS|HCJ|SAC|IE|EU|FCA|HCA|SCC|NZ|SG|HK|ZA)[A-Z]*[a-z]*(?: (?:Civ|Crim|Fam|OPS|Priv|B))? \d+(?: \((?:${DIVISION})\))?`,
  'uy',
)
const REPORT = new RegExp(
  String.raw`(?:${YEAR} (?:\d+ )?[A-Z][A-Za-z&’']*(?: (?:[A-Z&][A-Za-z&’']*|\([A-Z][A-Za-z]*\)|\d))*? |\d{4} (?:SC|SLT|JC|SCLR|SCCR)(?: \([A-Z][A-Za-z ]*\))? )[A-Z]*-?\d+\b`,
  'uy',
)
const FIRST_REFERENCE = new RegExp(
  String.raw`,? (?=${YEAR} |\d{4} (?:SC|SLT|JC|SCLR|SCCR) )`,
  'u',
)
const PARAGRAPHS = String.raw`\[\d+\](?: ?(?:[–,-]|and|to) ?\[\d+\])*`
const JUDGE = String.raw`(?: \([^()\d]*[A-Z][^()\d]*\))?`
const CASE_PINPOINT = new RegExp(
  String.raw`^(?:,? at|,)? (?:(${PARAGRAPHS})|para(?:s|graphs?)? (\d+(?: ?[–-] ?\d+)?)|(?:pp? )?(\d+(?:[–-]\d+)?))(${JUDGE})$`,
  'u',
)

/** The end of one sentence and the start of another. */
const RUNS_ON =
  /(?<=\p{Ll}{2})(?<!\b(?:Ltd|Bros|Inc|Corp|Assn|Assoc|Dept|Govt|Intl|Pty|Mrs|Messrs|Reg|others|ors))[.!?] \p{Lu}/u

function readCase(text: string): Read | undefined {
  const start = FIRST_REFERENCE.exec(text)
  if (!start) return undefined
  if (RUNS_ON.test(text.slice(0, start.index))) return undefined
  const title = tidyCaseName(text.slice(0, start.index))
  let rest = plainAbbreviations(text.slice(start.index + start[0].length))
  let neutral: string | undefined
  const reports: string[] = []
  const take = (pattern: RegExp) => {
    pattern.lastIndex = 0
    const found = pattern.exec(rest)?.[0]
    if (found) rest = rest.slice(found.length)
    return found
  }
  for (;;) {
    const found = take(NEUTRAL)
    if (found) neutral ??= found
    else {
      const report = take(REPORT)
      if (!report) return undefined
      reports.push(report)
    }
    const next = /^[,;]? (?=[[(]\d{4})/u.exec(rest)?.[0]
    if (!next) break
    rest = rest.slice(next.length)
  }
  const report = bestReport(reports)
  const [, court] = /^ \(([A-Z][A-Za-z ]*)\)/u.exec(rest) ?? []
  if (court) rest = rest.slice(court.length + 3)
  // BAILII adds the day of the judgment.
  rest = rest.replace(/^ \(\d{1,2} [A-Z][a-z]+ \d{4}\)/u, '')
  if (!isCaseName(title, Boolean(neutral))) return undefined
  const [, bracketed, paragraph, page, judge = ''] =
    CASE_PINPOINT.exec(rest) ?? []
  const source: PastedCitation['source'] = {
    type: 'case',
    title,
    ...(neutral ? { neutral } : {}),
    ...(report ? { report } : {}),
    ...(court ? { court } : {}),
  }
  if (!rest) return { source }
  // Pages of a report are not paragraphs, so they are left as they were put.
  if (page && neutral) return { source, tail: rest }
  const numbers = bracketed ?? paragraph ?? page
  if (!numbers) return undefined
  const pinpoint = neutral
    ? numbers.replace(/[[\]]/gu, '').replace(/ (?:to|-|–) /u, '–')
    : paragraph
      ? `para ${paragraph}`
      : numbers
  return { source, pinpoint: pinpoint + judge }
}

/** The most authoritative report, which is the only one to be cited. */
function bestReport(reports: readonly string[]) {
  const ranks = [
    /\] (?:\d )?(?:AC|QB|KB|Ch|Fam|P) \d/u,
    / WLR /u,
    / All ER (?!\()/u,
  ]
  const rank = (report: string) => {
    const at = ranks.findIndex((pattern) => pattern.test(report))
    return at === -1 ? ranks.length : at
  }
  return [...reports].sort((left, right) => rank(left) - rank(right))[0]
}

const JOINING = new Set(
  'a al an and as aka by de del der des di du en et ex for la le of on or p parte plc re t/a the to v van von'.split(
    ' ',
  ),
)
const SENTENCE_START =
  /^(?:A|After|Also|Although|And|Applying|Approving|As|At|Because|Both|But|By|Cf|Citing|Compare|Considering|Contrast|Despite|Distinguishing|Following|For|From|Given|Here|However|If|In|It|Its|Like|On|Overruling|Per|See|Since|That|Then|This|Thus|Under|Unlike|When|Where|While|With)\s/u

/** Whether words are a name, rather than the start of a sentence. */
function isName(text: string) {
  if (!text || SENTENCE_START.test(text)) return false
  const words = text
    .replace(/\([^()]*\)/gu, ' ')
    .split(/[\s,/-]+/u)
    .filter(Boolean)
  return words.every(
    (word) =>
      JOINING.has(word) || /^['’‘"“]?(?:[\p{Lu}\d&]|[a-z]+[A-Z])/u.test(word),
  )
}

function isCaseName(title: string, reported: boolean) {
  if (/[[\];]/u.test(title) || !isName(title)) return false
  return reported || / v |^Re |^Ex p |^The /u.test(title)
}

const UNITS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:sections|ss|secs)$/iu, 'ss'],
  [/^(?:section|s|sec)$/iu, 's'],
  [/^(?:schedules|schs)$/iu, 'schs'],
  [/^(?:schedule|sched|sch)$/iu, 'sch'],
  [/^(?:paragraphs|paras)$/iu, 'paras'],
  [/^(?:paragraph|para)$/iu, 'para'],
  [/^(?:regulations|regs)$/iu, 'regs'],
  [/^(?:regulation|reg)$/iu, 'reg'],
  [/^(?:articles|arts)$/iu, 'arts'],
  [/^(?:article|art)$/iu, 'art'],
  [/^(?:rules|rr)$/iu, 'rr'],
  [/^(?:rule|r)$/iu, 'r'],
  [/^(?:parts|pts)$/iu, 'pts'],
  [/^(?:part|pt)$/iu, 'pt'],
]
const UNIT =
  '(?:sections?|secs?|ss?|schedules?|sched|schs?|paragraphs?|paras?|regulations?|regs?|articles?|arts?|rules?|rr?|parts?|pts?)'
const PROVISION = String.raw`\d+[A-Z]{0,3}(?:\(\w+\))*`
const PROVISIONS = String.raw`(?:${UNIT})\.? ?${PROVISION}(?:(?:, ?| and | to | ?[–-] ?)(?:${UNIT}\.? ?)?${PROVISION})*`
const ENACTMENT = String.raw`(?:[Tt]he )?([A-Z][^\d[\]‘’“”"<>;]*?\b(?:Act|Measure|Order|Regulations|Rules)(?: \([A-Z][^()]*\))?(?: \(No\.? \d+\))? \d{4})`
const INSTRUMENT_NUMBER = String.raw`(?:,? \(?(?:S\.?I\.?|SSI|S\.S\.I\.|SR|WSI)\.? ?(?:No\.? ?)?(\d{4}[/ ](?:No\.? ?)?\d+)\)?|,? \(?\d{4} No\.? ?(\d+)\)?)`
const ENACTMENT_FIRST = new RegExp(
  String.raw`^${ENACTMENT}(?: \(?c(?:h|hapter)?\.? ?\d+\)?)?${INSTRUMENT_NUMBER}?(?: \([‘'“"]?(?:the )?([A-Z][A-Za-z ]*(?:\d{4})?)[’'”"]?\))?(?:,? (${PROVISIONS}))?\.?$`,
  'u',
)
const PROVISION_FIRST = new RegExp(
  String.raw`^(${PROVISIONS}),? (?:of |in )?${ENACTMENT}\.?$`,
  'iu',
)

function readLegislation(text: string): Read | undefined {
  const first = ENACTMENT_FIRST.exec(text)
  const second = first ? null : PROVISION_FIRST.exec(text)
  const title = first?.[1] ?? second?.[2]
  if (!title || !isName(title.replace(/ (?:in|with|from) /gu, ' ')))
    return undefined
  const [, , joined, serial, short] = first ?? []
  const number = joined
    ? joined.replace(/[/ ](?:No\.? ?)?/u, '/')
    : serial && `${title.slice(-4)}/${serial}`
  const isAct = /\b(?:Act|Measure)\b/u.test(title)
  // An instrument without its number is not a full citation.
  if (isAct === Boolean(number)) return undefined
  const scottish = /\bSSI|S\.S\.I/u.test(text)
  const provision = first?.[5] ?? second?.[1]
  return {
    source: {
      type: isAct ? 'legislation' : 'instrument',
      title,
      ...(number ? { number: scottish ? `SSI ${number}` : number } : {}),
      ...(short ? { short } : {}),
    },
    ...(provision ? { pinpoint: tidyProvision(provision) } : {}),
  }
}

function tidyProvision(provision: string) {
  return provision
    .replace(
      new RegExp(String.raw`\b(${UNIT})\.? ?(?=\d)`, 'giu'),
      (_, unit: string) =>
        `${UNITS.find(([pattern]) => pattern.test(unit))?.[1] ?? unit} `,
    )
    .replace(/ to | ?- ?/gu, '–')
}

const DAY = String.raw`(?:\d{1,2} )?[A-Z][a-z]+ \d{4}`
const LINK = String.raw`<?(https?:\/\/[^\s<>]+?|doi:? ?10\.[^\s<>]+?)>?`
const ACCESSED = String.raw`(?:,? \(?(?:last )?accessed:? (?:on )?(${DAY})\)?)?`
const PAGES = String.raw`(?:(?:pp?|paras?|ch)\.? ?)?\d+(?:\.\d+)*(?:[–-]\d+(?:\.\d+)*)?`
const WORK_PINPOINT = String.raw`(?:(?:, | at | )(${PAGES}(?:, ${PAGES})*))?`
const JOURNAL = String.raw`([A-Z][\p{L}&’'.,: -]*?)`
const TRAILING_LINK = String.raw`(?:,? ${LINK}${ACCESSED})?`

const ARTICLE = new RegExp(
  String.raw`^[[(]?(\d{4})[\])]?,? (?:(\d+)(?: ?\(\d+\))? )?${JOURNAL} (\d+)(?:[–-]\d+)?(?:(?:, | at )(\d+(?:[–-]\d+)?))?${TRAILING_LINK}$`,
  'u',
)
const ISSUE = String.raw`(?:\.\d+(?:[/-]\d+)?| ?\([\d/–-]+\)|, no\. ?[\d/–-]+)?`
const EXPORTED_ARTICLE = new RegExp(
  String.raw`^${JOURNAL},?(?: (?:vol\. )?(\d+)${ISSUE},?)? \((?:[A-Z][a-z]+\.? )?(\d{4})\): (\d+)(?:[–-]\d+)?${TRAILING_LINK}$`,
  'u',
)
const HARVARD_ARTICLE = new RegExp(
  String.raw`^${JOURNAL},(?: (?:vol\. )?(\d+)${ISSUE},)? (?:pp?\. ?)?(\d+)(?:[–-]\d+)?${TRAILING_LINK}$`,
  'u',
)
const CHAPTER = new RegExp(
  String.raw`^in (.+?) \(eds?\.?\),? (.+?) \(([^()]+)\)${WORK_PINPOINT}$`,
  'u',
)
const WEBSITE = new RegExp(
  String.raw`^\((?:(.+?), )?(${DAY}|\d{4})\),? ${LINK}${ACCESSED}$`,
  'u',
)
const NEWSPAPER = new RegExp(
  String.raw`^([A-Z][\p{L}&’' ]*?) \(((?:[A-Z][A-Za-z ]+, )?\d{1,2} [A-Z][a-z]+ \d{4})\)(?: (\d+))?${TRAILING_LINK}$`,
  'u',
)

/** Reads an article, chapter, web page or book. */
function readWork(text: string): Read | undefined {
  const open = /^(?:(.+?)[,.]? )?([‘'“"])(?=\S)/u.exec(text)
  if (!open) return readBook(text)
  const authors = open[1] ? authorNames(open[1]) : []
  if (!authors) return undefined
  // Titles have apostrophes in them, so the last mark that fits closes it.
  const closing = [...text.matchAll(/([,.]?)[’'”"]([,.]?) /gu)]
    .filter((mark) => mark.index >= open[0].length)
    .reverse()
  for (const mark of closing) {
    const title = text.slice(open[0].length, mark.index)
    const read = readQuoted(
      text.slice(mark.index + mark[0].length),
      title.trim(),
    )
    if (read) {
      return {
        ...read,
        source: {
          ...read.source,
          ...(authors.length > 0 ? { authors } : {}),
        },
      }
    }
  }
  return undefined
}

function readQuoted(rest: string, quoted: string): Read | undefined {
  const title = curled(quoted)
  const article = ARTICLE.exec(rest)
  if (article) {
    const [, year, volume, journal, page, pinpoint] = article
    return articleOf({ title, year, volume, journal, page }, pinpoint)
  }
  const exported = EXPORTED_ARTICLE.exec(rest)
  if (exported) {
    const [, journal, volume, year, page] = exported
    return articleOf({ title: titleCase(title), year, volume, journal, page })
  }
  const chapter = CHAPTER.exec(rest)
  if (chapter) {
    const [, names = '', container = '', details = '', pages] = chapter
    const editors = authorNames(names)
    const published = publication(details)
    if (!editors || !published) return undefined
    return withPages(
      { type: 'chapter', title, container, editors, ...published },
      pages,
    )
  }
  const website = WEBSITE.exec(rest)
  if (website) {
    const [, container, date, url, accessed] = website
    return {
      source: {
        type: 'website',
        title,
        ...(container ? { container } : {}),
        ...(date ? { date } : {}),
        ...(url ? { url } : {}),
        ...(accessed ? { accessed } : {}),
      },
    }
  }
  const newspaper = NEWSPAPER.exec(rest)
  if (newspaper) {
    const [, container, date, page, url, accessed] = newspaper
    return {
      source: {
        type: 'newspaper',
        title,
        ...(container ? { container } : {}),
        ...(date ? { date } : {}),
        ...(page ? { page } : {}),
        ...(url ? { url } : {}),
        ...(accessed ? { accessed } : {}),
      },
    }
  }
  return undefined
}

function articleOf(
  parts: {
    title: string
    year?: string
    volume?: string
    journal?: string
    page?: string
  },
  pinpoint?: string,
): Read {
  const { title, year, volume, journal, page } = parts
  return {
    source: {
      type: 'article',
      title,
      ...(journal ? { container: journalName(journal) } : {}),
      ...(year ? { year } : {}),
      ...(volume ? { volume } : {}),
      ...(page ? { page } : {}),
    },
    ...(pinpoint ? { pinpoint } : {}),
  }
}

const BOOK = new RegExp(
  String.raw`^(.+) \(([^()]*\d{4})\)${WORK_PINPOINT}$`,
  'u',
)
const PAPER =
  /^((?:Law Com|Scot Law Com|LCCP|Cmnd|Cmd|Cm|CP|HC|HL)(?: CP)?(?: No\.?)? \d+)[, ]+(\d{4})$/u

function readBook(text: string): Read | undefined {
  const [, opening, details = '', pages] = BOOK.exec(text) ?? []
  if (!opening || /[‘“"[\]]/u.test(opening)) return undefined
  const named = authorsThenTitle(opening)
  if (!named) return undefined
  const { authors, title } = named
  const [, number, year] = PAPER.exec(details) ?? []
  if (number && year) {
    return withPages(
      {
        type: 'report',
        title,
        authors,
        number: number.replace('.', ''),
        year,
      },
      pages,
    )
  }
  const published = publication(details)
  if (!published) return undefined
  return withPages({ type: 'book', title, authors, ...published }, pages)
}

function withPages(source: PastedCitation['source'], pages?: string): Read {
  const pinpoint = pages?.replace(/\bpp?\.? ?(?=\d)/gu, '')
  return { source, ...(pinpoint ? { pinpoint } : {}) }
}

/** Splits `A, B and C, Title`, whose title may have commas of its own. */
function authorsThenTitle(text: string) {
  const pieces = text.split(', ')
  const last = pieces.findIndex((piece) => / (?:and|&) /u.test(piece))
  const listed =
    last > 0 &&
    last < pieces.length - 1 &&
    pieces
      .slice(0, last + 1)
      .every((piece) =>
        piece
          .split(/ (?:and|&) /u)
          .every((name) => /^\p{Lu}\S*(?: \S+){1,3}$/u.test(name)),
      )
  const count = listed ? last + 1 : 1
  const authors = authorNames(pieces.slice(0, count).join(', '))
  const title = pieces.slice(count).join(', ')
  return authors && authors.length > 0 && /^[\p{Lu}\d]/u.test(title)
    ? { authors, title: curled(title) }
    : undefined
}

function publication(details: string) {
  const pieces = details.split(', ')
  const [, publisher, year] = /^(.*\D) (\d{4})$/u.exec(pieces.pop() ?? '') ?? []
  if (!publisher || !year) return undefined
  const [edition, ...others] = pieces
  const [, number] =
    /^(\d+(?:st|nd|rd|th)|rev|revised) (?:edn|ed|edition)\.?$/u.exec(
      edition ?? '',
    ) ?? []
  if (others.length > 0 || (edition && !number)) return undefined
  return {
    publisher: publisherName(publisher),
    year,
    ...(number ? { edition: number.replace(/(\d+)\D+$/u, '$1') } : {}),
  }
}

const REFERENCE = /^(.+?),? \(?(\d{4})[a-z]?\)?[.,]? (.+)$/u
const PUBLISHER =
  /\b(?:Press|Publishing|Publishers|Publications|Books|Hart|Sweet & Maxwell|LexisNexis|Routledge|Palgrave|Macmillan|Springer|Elgar|Bloomsbury|Penguin|Pearson|Wiley|Butterworths|Kluwer)\b/u

/** Reads a reference as Google Scholar and reference managers write it. */
function readReference(text: string): Read | undefined {
  const [, names = '', year, rest = ''] = REFERENCE.exec(text) ?? []
  const authors = /^\p{Lu}[^,]*, \p{Lu}/u.test(names)
    ? authorNames(names)
    : undefined
  if (year && authors) {
    const quoted = /^[‘'“"](.+)[’'”"][,.]? (.+)$/u.exec(rest)
    const [, title, after = ''] =
      quoted ?? /^(.+?[^.\s])\. (.+)$/u.exec(rest) ?? []
    if (!title) return undefined
    const [, journal, volume, page] = HARVARD_ARTICLE.exec(after) ?? []
    if (journal && page) {
      const read = articleOf({
        title: titleCase(curled(title)),
        year,
        volume,
        journal,
        page,
      })
      return { source: { ...read.source, authors } }
    }
    if (quoted) return undefined
    return bookReference(authors, title, after, year)
  }
  // `Herring, Jonathan. Criminal law. Oxford University Press, 2022`
  const book =
    /^(\p{Lu}[^,.]*, [^.]*?(?:\b\p{Lu}\.)*)\.? (\p{Lu}.*?[^.\s])\. (?:[^:]+: )?([^:]+), (\d{4})$/u.exec(
      text,
    )
  const by = book?.[1] && authorNames(book[1])
  return book && by
    ? bookReference(by, book[2] ?? '', book[3] ?? '', book[4] ?? '')
    : undefined
}

function bookReference(
  authors: string[],
  name: string,
  publisher: string,
  year: string,
): Read | undefined {
  const [, title = '', edition] =
    /^(.+?)(?:\.? \(?(\d+)(?:st|nd|rd|th) (?:edn|ed|edition)\.?\)?)?$/u.exec(
      name,
    ) ?? []
  const [, place = '', house = ''] =
    /^(?:([^:]+): )?(.+)$/u.exec(publisher) ?? []
  if (!PUBLISHER.test(house) || /\d/u.test(place + house)) return undefined
  return {
    source: {
      type: 'book',
      title: titleCase(curled(title)),
      authors,
      publisher: publisherName(house),
      year,
      ...(edition ? { edition } : {}),
    },
  }
}

function curled(title: string) {
  return title
    .replace(/(^|[\s([])"([^"]+)"/gu, '$1‘$2’')
    .replace(/(^|[\s([])'([^']+)'(?!\p{L})/gu, '$1‘$2’')
}
