const JOURNALS = new Map(
  Object.entries({
    'Cambridge Law Journal': 'CLJ',
    'Child and Family Law Quarterly': 'CFLQ',
    'Common Market Law Review': 'CML Rev',
    'Conveyancer and Property Lawyer': 'Conv',
    'Criminal Law Review': 'Crim LR',
    'Current Legal Problems': 'CLP',
    'European Law Journal': 'ELJ',
    'European Law Review': 'EL Rev',
    'Harvard Law Review': 'Harv L Rev',
    'Industrial Law Journal': 'ILJ',
    'International and Comparative Law Quarterly': 'ICLQ',
    'Journal of Business Law': 'JBL',
    'Journal of Law and Society': 'JLS',
    'Law Quarterly Review': 'LQR',
    'Legal Studies': 'LS',
    "Lloyd's Maritime and Commercial Law Quarterly": 'LMCLQ',
    'Medical Law Review': 'Med L Rev',
    'Modern Law Review': 'MLR',
    'Oxford Journal of Legal Studies': 'OJLS',
    'Public Law': 'PL',
    'Yale Law Journal': 'Yale LJ',
  }).map(([name, short]) => [journalKey(name), short]),
)

function journalKey(name: string) {
  return name
    .toLowerCase()
    .replace(/^the /u, '')
    .replace(/&/gu, 'and')
    .replace(/’/gu, "'")
}

export function journalName(name: string) {
  return JOURNALS.get(journalKey(name)) ?? plainAbbreviations(name)
}

export function publisherName(name: string) {
  if (/^Oxford University Press\b/iu.test(name)) return 'OUP'
  if (/^Cambridge University Press\b/iu.test(name)) return 'CUP'
  return name
}

/** `A.C.` is `AC` and `Ltd.` is `Ltd`; `Lastminute.com` keeps its stop. */
export function plainAbbreviations(text: string) {
  return text
    .replace(/(?<=\p{Lu})\.(?=\p{Lu})/gu, '')
    .replace(/(?<=\p{L})\.(?=[\s,;)\]]|$)/gu, '')
}

export function tidyCaseName(name: string) {
  return plainAbbreviations(name)
    .replace(/ (?:vs?|V) /u, ' v ')
    .replace(/,? (?:and|&) (?:another|anor|others|ors)\b/giu, '')
    .replace(/^(?:Regina|Reg|Rex|The (?:Queen|King)) (?=v |\()/u, 'R ')
    .replace(/^R \(on the application of (.+?)\) v /iu, 'R ($1) v ')
    .replace(/^In re /iu, 'Re ')
    .replace(/\bex parte /iu, 'ex p ')
    .trim()
}

const SMALL = new Set(
  'a an and as at but by for from in into nor of on or over the to v versus with'.split(
    ' ',
  ),
)

/** Reference managers write titles as sentences. */
export function titleCase(title: string) {
  return title.replace(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu, (word, at: number) => {
    const opens = at === 0 || /[:?.–—] ?[‘“]?$/u.test(title.slice(0, at))
    if (!opens && SMALL.has(word)) return word
    return word.charAt(0).toUpperCase() + word.slice(1)
  })
}

const INITIALS = String.raw`(?:\p{Lu}\.? ?-?)+`
const INVERTED_INITIALS = new RegExp(
  String.raw`^(\p{L}[\p{L}’' -]*), (${INITIALS})$`,
  'u',
)

/** Reads names in the order they are said, or with the surname first. */
export function authorNames(text: string): string[] | undefined {
  if (/[\d[\]<>;:]/u.test(text)) return undefined
  const shared = /,? et al\.?$/u.test(text)
  const joined = text
    .replace(/,? et al\.?$/u, '')
    .replace(/,? (?:and|&) /gu, ', ')
    .trim()
  const pieces = joined.split(/, ?/u).filter(Boolean)
  // `Law Commission` and `Goff and Jones` are one name or two, never none.
  if (pieces.length === 0) return undefined
  const names: string[] = []
  const isInitials = (piece = '') =>
    new RegExp(`^${INITIALS}$`, 'u').test(piece)
  if (isInitials(pieces[1])) {
    for (let index = 0; index < pieces.length; index += 2) {
      const [, surname, initials] =
        INVERTED_INITIALS.exec(
          `${pieces[index] ?? ''}, ${pieces[index + 1] ?? ''}`,
        ) ?? []
      if (!surname || !initials) return undefined
      names.push(`${initials.replace(/[. ]/gu, '')} ${surname}`)
    }
  } else if (
    /^\p{Lu}\S*(?: \S+)?, \p{Lu}\S*(?: \p{Lu}\.?)?$/u.test(
      pieces.slice(0, 2).join(', '),
    ) &&
    isSurnameFirst(pieces)
  ) {
    names.push(`${pieces[1] ?? ''} ${pieces[0] ?? ''}`, ...pieces.slice(2))
  } else names.push(...pieces)
  const tidy = names.map((name) =>
    plainAbbreviations(name).replace(/\b(\p{Lu}) (?=\p{Lu}\b)/gu, '$1'),
  )
  if (!tidy.every((name) => /^\p{L}/u.test(name) && name.length <= 120)) {
    return undefined
  }
  if (!shared) return tidy
  // Four names are what makes a list `and others`; the first is all there is.
  return tidy.length === 1 ? [`${tidy[0] ?? ''} and others`] : tidy
}

/** `Herring, Jonathan` rather than two people known by one name each. */
function isSurnameFirst(pieces: readonly string[]) {
  return (
    !/\s/u.test(pieces[0] ?? '') ||
    /^(?:de|van|von|le|la)\s/iu.test(pieces[0] ?? '')
  )
}
