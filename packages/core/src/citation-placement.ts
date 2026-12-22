import {
  readCitation,
  readPastedCitations,
  type PastedCitation,
  type PastedPart,
} from './citation-paste'

/** What a citation in the text becomes once it has a footnote. */
export type FootnotedCitation = {
  /** What stays in the text, in place of the citation. */
  words: string
  /** How much of `words` is a title in italics. */
  italic: number
  /** Spaces before the citation that go, so the number follows the words. */
  trimmed: number
  /** Where the number goes, counted from the start of `words`. */
  numberAt: number
  note: PastedPart[]
}

const LEADS_IN =
  /(?:^|[\s(—–])(?:in|see|also|by|from|of|to|under|following|applying|and|or|on|upon|with|per|against|like|unlike|as|that|than|after|before|since|is|was|the|distinguishing|distinguished|overruling|overruled|citing|considering|considered|followed|applied|approved|approving|doubted|both|whether|if|but|for|because|where|when|while|although|e\.?g\.?)\s+$|\($/iu
const SENTENCE_OVER = /[.!?][’”"')\]]*\s+$/u

/** Whether the words so far need a name to follow them, not a footnote. */
function wantsName(before: string, closed: boolean) {
  if (!before.trim()) return true
  return SENTENCE_OVER.test(before) ? !closed : LEADS_IN.test(before)
}

/**
 * Reads what was pasted into the text of a document. An Act or a reference in
 * another style is only taken up where a footnote would go, because elsewhere
 * it is part of the sentence or of a list.
 */
export function readCitationsForText(
  pasted: string,
  before: string,
): PastedPart[] | undefined {
  const closed = pasted.trimEnd().endsWith('.')
  return readPastedCitations(
    pasted,
    wantsName(before, closed) ? 'text' : 'note',
  )
}

/** Works out how a citation in the text is split between text and footnote. */
export function footnoteCitation(
  parts: readonly PastedPart[],
  before: string,
  after: string,
): FootnotedCitation | undefined {
  const cited = parts.filter((part) => part !== '')
  const closed = cited.at(-1) === '.'
  if (closed) cited.pop()
  const [first] = cited
  const alone =
    cited.filter((part) => typeof part !== 'string').length === 1 &&
    typeof first !== 'string'
      ? first
      : undefined
  const named = wantsName(before, closed)
  if (named && (!alone || (!before.trim() && alone.source.type !== 'case'))) {
    return undefined
  }
  const note = cited.map((part, index): PastedPart => {
    if (typeof part === 'string') {
      return index === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part
    }
    return named && part.source.type === 'case'
      ? { ...part, named: true }
      : part
  })
  const last = note.at(-1)
  if (typeof last !== 'string' || !/[.?!]$/u.test(last)) note.push('.')
  const punctuated = /^[.,;:]/u.test(after)
  if (named && alone) {
    const { text, italic } = nameInText(alone)
    const words = closed && !punctuated ? `${text}.` : text
    return {
      words,
      italic: italic ? text.length : 0,
      trimmed: 0,
      numberAt: words.length + (punctuated ? 1 : 0),
      note,
    }
  }
  const bare = before.trimEnd()
  const stop =
    closed && !punctuated && !/[.,;:!?][’”"')\]]*$/u.test(bare) ? '.' : ''
  const space = /^[\p{L}\p{N}(‘“]/u.test(after) ? ' ' : ''
  return {
    words: stop + space,
    italic: 0,
    trimmed: before.length - bare.length,
    numberAt: stop.length + (punctuated ? 1 : 0),
    note,
  }
}

function nameInText({ source }: PastedCitation) {
  const italic = ['case', 'book', 'report'].includes(source.type)
  const plain = source.type === 'other' || italic
  return { text: plain ? source.title : `‘${source.title}’`, italic }
}

export type TypedCitation = {
  from: number
  to: number
  parts: PastedPart[]
}

const LOOK_BACK = 400
const HAS_YEAR = /[[(]?\d{4}/u
/** What may still become part of the citation, so it is too soon to tell. */
const UNFINISHED =
  /^,? ?$|^,? (?:[[(\d]\S*|(?:a|at|and|p|pp|pa|par|paras?|s|ss|sc|sch|re|regs?|art?|arts|rr?|pt|ch|acc?|acce\w*)(?: [[\d]\S*)?)$/u

/**
 * Finds a citation someone has just finished typing. Its end has to be in what
 * was typed, which starts at `typedFrom`, so older words are left alone.
 */
export function typedCitation(
  text: string,
  {
    typedFrom,
    caret,
    finished,
    inNote,
  }: { typedFrom: number; caret: number; finished: boolean; inNote: boolean },
): TypedCitation | undefined {
  const floor = Math.max(0, caret - LOOK_BACK)
  if (!HAS_YEAR.test(text.slice(floor, caret))) return undefined
  for (let end = caret; end > Math.max(typedFrom, floor); end -= 1) {
    if (!/[\d\])>A-Z]/u.test(text.charAt(end - 1))) continue
    const rest = text.slice(end, caret)
    if (/^[\p{L}\p{N}]/u.test(rest)) continue
    if (!finished && UNFINISHED.test(rest)) continue
    const closed = rest.startsWith('.')
    for (const from of starts(text, floor, end, inNote)) {
      const words = text.slice(from, end)
      if (!HAS_YEAR.test(words)) break
      const read = readCitation(words, inNote ? 'note' : 'text')
      const isCase = read?.some(
        (part) => typeof part !== 'string' && part.source.type === 'case',
      )
      if (!read || (!inNote && !isCase)) continue
      const bracketed =
        !inNote && text.charAt(from - 1) === '(' && rest.startsWith(')')
      if (bracketed) return { from: from - 1, to: end + 1, parts: read }
      return {
        from,
        to: closed ? end + 1 : end,
        parts: closed ? [...read, '.'] : read,
      }
    }
  }
  return undefined
}

/** Where a citation ending at `end` could start, the longest first. */
function* starts(text: string, floor: number, end: number, inNote: boolean) {
  if (inNote) {
    const segment = Math.max(0, text.lastIndexOf('; ', end - 1) + 1)
    yield segment + (/^\s*/u.exec(text.slice(segment))?.[0].length ?? 0)
  }
  for (const word of text
    .slice(floor, end)
    .matchAll(/(?<![\p{L}\d’'.])\p{Lu}/gu))
    yield floor + word.index
}
