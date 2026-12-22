import type {
  Atom,
  Marker,
  PartView,
  Paragraph,
  Properties,
  Property,
  Wrapper,
} from './read'
import { escapeXmlText } from '../parts/overlay'

/** A stretch of the base that was replaced, and what is there instead. */
type Hunk = { start: number; end: number; from: number; to: number }

const MAX_CELLS = 9_000_000

/** Where two lists differ, by the longest run they have in common. */
export function differences(
  base: readonly string[],
  other: readonly string[],
): Hunk[] {
  let start = 0
  while (
    start < base.length &&
    start < other.length &&
    base[start] === other[start]
  ) {
    start += 1
  }
  let baseEnd = base.length
  let otherEnd = other.length
  while (
    baseEnd > start &&
    otherEnd > start &&
    base[baseEnd - 1] === other[otherEnd - 1]
  ) {
    baseEnd -= 1
    otherEnd -= 1
  }
  const rows = baseEnd - start
  const columns = otherEnd - start
  if (rows === 0 && columns === 0) return []
  if (rows === 0 || columns === 0 || (rows + 1) * (columns + 1) > MAX_CELLS) {
    return [{ start, end: baseEnd, from: start, to: otherEnd }]
  }
  const width = columns + 1
  const lengths = new Uint32Array((rows + 1) * width)
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      lengths[row * width + column] =
        base[start + row] === other[start + column]
          ? lengths[(row + 1) * width + column + 1]! + 1
          : Math.max(
              lengths[(row + 1) * width + column]!,
              lengths[row * width + column + 1]!,
            )
    }
  }
  const hunks: Hunk[] = []
  let open: Hunk | undefined
  let row = 0
  let column = 0
  while (row < rows || column < columns) {
    if (
      row < rows &&
      column < columns &&
      base[start + row] === other[start + column]
    ) {
      open = undefined
      row += 1
      column += 1
      continue
    }
    if (!open) {
      open = {
        start: start + row,
        end: start + row,
        from: start + column,
        to: start + column,
      }
      hunks.push(open)
    }
    if (
      column >= columns ||
      (row < rows &&
        lengths[(row + 1) * width + column]! >=
          lengths[row * width + column + 1]!)
    ) {
      row += 1
      open.end = start + row
    } else {
      column += 1
      open.to = start + column
    }
  }
  return hunks
}

const isGap = ({ value, textElement }: Atom) =>
  textElement !== undefined && value.trim() === ''

/** Words left alone between two changes this close are not worth trusting. */
const FEW_WORDS = 2
/** One side has written the paragraph afresh if it kept less than this. */
const REWRITTEN = 0.5

/** The stretches of the base each side worked on, small gaps included. */
function workedOn(base: readonly Atom[], hunks: readonly Hunk[]) {
  const ranges: { start: number; end: number }[] = []
  for (const { start, end } of hunks) {
    const previous = ranges.at(-1)
    const between = previous
      ? base.slice(previous.end, start).filter((atom) => !isGap(atom))
      : []
    if (previous && between.length <= FEW_WORDS) previous.end = end
    else ranges.push({ start, end })
  }
  return ranges
}

function isRewritten(base: readonly Atom[], hunks: readonly Hunk[]) {
  const words = base.filter((atom) => !isGap(atom)).length
  const gone = hunks.reduce(
    (sum, { start, end }) =>
      sum + base.slice(start, end).filter((atom) => !isGap(atom)).length,
    0,
  )
  return words > 0 && (words - gone) / words < REWRITTEN
}

/** A piece of the result, and where it was in the two drafts. */
type Placed = {
  atom: Atom
  properties: Properties
  current?: number
  draft?: number
}
export type CombinedText = {
  readonly placed: readonly Placed[]
  /** Both changed the same thing about the look of the same words. */
  readonly lookClash: boolean
}

export function combineProperties(
  base: Properties,
  current: Properties,
  draft: Properties,
): { properties: Properties; clash: boolean } {
  const result = new Map(current)
  let clash = false
  const meaningOf = (property: Property | undefined) => property?.meaning ?? ''
  for (const name of new Set([...base.keys(), ...draft.keys()])) {
    const before = meaningOf(base.get(name))
    const ours = meaningOf(current.get(name))
    const theirs = draft.get(name)
    if (meaningOf(theirs) === before || meaningOf(theirs) === ours) continue
    if (ours !== before) {
      clash = true
      continue
    }
    if (theirs === undefined || theirs.meaning === '') result.delete(name)
    else result.set(name, theirs)
  }
  return { properties: result, clash }
}

const keysOf = (atoms: readonly Atom[]) => atoms.map(({ key }) => key)

/** Both sets of changes together, or nothing if they are to the same words. */
export function combineText(
  base: Paragraph,
  current: Paragraph,
  draft: Paragraph,
): CombinedText | undefined {
  const ours = differences(keysOf(base.atoms), keysOf(current.atoms))
  const theirs = differences(keysOf(base.atoms), keysOf(draft.atoms))
  const same = (left: Hunk, right: Hunk) =>
    left.start === right.start &&
    left.end === right.end &&
    keysOf(current.atoms.slice(left.from, left.to)).join('\u0000') ===
      keysOf(draft.atoms.slice(right.from, right.to)).join('\u0000')
  const agreed = ours.filter((left) =>
    theirs.some((right) => same(left, right)),
  )
  const oursOnly = ours.filter((hunk) => !agreed.includes(hunk))
  const theirsOnly = theirs.filter(
    (right) => !agreed.some((left) => same(left, right)),
  )
  if (oursOnly.length > 0 && theirsOnly.length > 0) {
    if (isRewritten(base.atoms, ours) || isRewritten(base.atoms, theirs)) {
      return undefined
    }
    const left = workedOn(base.atoms, ours)
    const right = workedOn(base.atoms, theirsOnly)
    const apart = (from: number, to: number) =>
      base.atoms.slice(from, to).some((atom) => !isGap(atom))
    if (
      left.some((one) =>
        right.some(
          (other) =>
            !apart(one.end, other.start) && !apart(other.end, one.start),
        ),
      )
    ) {
      return undefined
    }
  }

  const placed: Placed[] = []
  let lookClash = false
  let at = 0
  let ourAt = 0
  let theirAt = 0
  const ourHunks = [...ours]
  const theirHunks = [...theirs]
  for (;;) {
    const mine = ourHunks[0]?.start === at ? ourHunks.shift() : undefined
    const other = theirHunks[0]?.start === at ? theirHunks.shift() : undefined
    if (mine) {
      for (let index = mine.from; index < mine.to; index += 1) {
        const atom = current.atoms[index]!
        placed.push({ atom, properties: atom.properties, current: index })
      }
    } else if (other) {
      for (let index = other.from; index < other.to; index += 1) {
        const atom = draft.atoms[index]!
        placed.push({ atom, properties: atom.properties, draft: index })
      }
    }
    const change = mine ?? other
    if (change) {
      const length = change.end - change.start
      ourAt = mine ? mine.to : ourAt + length
      theirAt = other ? other.to : theirAt + length
      at = change.end
      // An insertion leaves the piece it is in front of still to be placed.
      if (length > 0) continue
    }
    const before = base.atoms[at]
    if (!before) break
    const atom = current.atoms[ourAt]!
    const look = combineProperties(
      before.properties,
      atom.properties,
      draft.atoms[theirAt]!.properties,
    )
    lookClash ||= look.clash
    placed.push({
      atom,
      properties: look.properties,
      current: ourAt,
      draft: theirAt,
    })
    at += 1
    ourAt += 1
    theirAt += 1
  }
  return { placed, lookClash }
}

/** The same words count as the same whether or not they are tracked. */
const wordsOf = (atoms: readonly Atom[]) =>
  atoms.map(({ key }) => key.replace(/^(?:(?:ins|del)\|)+/u, ''))

/** The draft's words, known by where they were in the current version. */
export function draftText(current: Paragraph, draft: Paragraph): CombinedText {
  const hunks = differences(wordsOf(current.atoms), wordsOf(draft.atoms))
  const currentOf = new Map<number, number>()
  let at = 0
  let from = 0
  for (const hunk of [
    ...hunks,
    { start: current.atoms.length, end: 0, from: 0, to: 0 },
  ]) {
    while (at < hunk.start) {
      currentOf.set(from, at)
      at += 1
      from += 1
    }
    at = hunk.end
    from = hunk.to
  }
  return {
    placed: draft.atoms.map((atom, index) => {
      const known = currentOf.get(index)
      return {
        atom,
        properties: atom.properties,
        draft: index,
        ...(known === undefined ? {} : { current: known }),
      }
    }),
    lookClash: false,
  }
}

/** The current words, known by where they are in the draft. */
export function currentText(
  current: Paragraph,
  draft: Paragraph | undefined,
): CombinedText {
  if (!draft) {
    return {
      placed: current.atoms.map((atom, index) => ({
        atom,
        properties: atom.properties,
        current: index,
      })),
      lookClash: false,
    }
  }
  const draftOf = new Map(
    draftText(draft, current).placed.flatMap(
      ({ draft: ours, current: theirs }): [number, number][] =>
        ours === undefined || theirs === undefined ? [] : [[ours, theirs]],
    ),
  )
  return {
    placed: current.atoms.map((atom, index) => {
      const known = draftOf.get(index)
      return {
        atom,
        properties: atom.properties,
        current: index,
        ...(known === undefined ? {} : { draft: known }),
      }
    }),
    lookClash: false,
  }
}

const ORDER = {
  pPr: 'pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange',
  rPr: 'ins del moveFrom moveTo rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath * rPrChange',
} as const

const rankIn = Object.fromEntries(
  Object.entries(ORDER).map(([name, order]) => [
    name,
    new Map(order.split(' ').map((item, index) => [item, index])),
  ]),
) as Record<keyof typeof ORDER, Map<string, number>>

/** Puts XML from another document into the words of this one. */
export type Carry = (view: PartView, xml: string) => string

export function propertiesXml(
  name: 'pPr' | 'rPr',
  properties: Properties,
  carry: Carry,
): string {
  const ranks = rankIn[name]
  const other = ranks.get('*') ?? ranks.size
  const mark = new Map<string, Property>()
  const own: [string, string][] = []
  for (const [key, property] of properties) {
    if (key.startsWith('rPr/')) mark.set(key.slice('rPr/'.length), property)
    else own.push([key, carry(property.view, property.xml)])
  }
  if (mark.size > 0) own.push(['rPr', propertiesXml('rPr', mark, carry)])
  if (own.length === 0) return ''
  own.sort(
    ([left], [right]) =>
      (ranks.get(left) ?? other) - (ranks.get(right) ?? other),
  )
  return `<w:${name}>${own.map(([, xml]) => xml).join('')}</w:${name}>`
}

type Piece = {
  readonly wrappers: readonly Wrapper[]
  readonly view: PartView
  /** A run's properties, or nothing if it is not to go in a run. */
  readonly run?: string
  readonly textElement?: string
  readonly value: string
}

function toPieces(
  { atom, properties }: Pick<Placed, 'atom' | 'properties'>,
  carry: Carry,
): Piece[] {
  if (atom.parts) {
    return atom.parts.flatMap((part) =>
      toPieces({ atom: part, properties: part.properties }, carry),
    )
  }
  return [
    {
      wrappers: atom.wrappers,
      view: atom.view,
      ...(atom.bare ? {} : { run: propertiesXml('rPr', properties, carry) }),
      ...(atom.textElement === undefined
        ? {}
        : { textElement: atom.textElement }),
      value:
        atom.textElement === undefined
          ? carry(atom.view, atom.value)
          : atom.value,
    },
  ]
}

function piecesXml(pieces: readonly Piece[], depth: number, carry: Carry) {
  let xml = ''
  let index = 0
  while (index < pieces.length) {
    const first = pieces[index]!
    const wrapper = first.wrappers[depth]
    let end = index + 1
    if (wrapper) {
      while (pieces[end]?.wrappers[depth]?.id === wrapper.id) end += 1
      xml += `${carry(first.view, wrapper.open)}${piecesXml(pieces.slice(index, end), depth + 1, carry)}${wrapper.close}`
    } else if (first.run === undefined) xml += first.value
    else {
      while (
        pieces[end]?.run === first.run &&
        pieces[end]?.wrappers[depth] === undefined
      ) {
        end += 1
      }
      xml += `<w:r>${first.run}${runContent(pieces.slice(index, end))}</w:r>`
    }
    index = end
  }
  return xml
}

function runContent(pieces: readonly Piece[]) {
  let xml = ''
  let index = 0
  while (index < pieces.length) {
    const { textElement, value } = pieces[index]!
    index += 1
    if (textElement === undefined) {
      xml += value
      continue
    }
    let text = value
    while (pieces[index]?.textElement === textElement) {
      text += pieces[index]!.value
      index += 1
    }
    xml += `<w:${textElement} xml:space="preserve">${escapeXmlText(text)}</w:${textElement}>`
  }
  return xml
}

const REFERENCE_LOOK = '<w:rPr><w:rStyle w:val="CommentReference"/></w:rPr>'

/** The contents of a paragraph, with comments and bookmarks put back. */
export function textXml(
  text: CombinedText,
  markers: {
    readonly current: readonly Marker[]
    readonly draft: readonly Marker[]
  },
  views: { readonly current: PartView; readonly draft?: PartView },
  carry: Carry,
) {
  const at = new Map<number, Piece[]>()
  for (const side of ['current', 'draft'] as const) {
    const view = views[side]
    if (!view) continue
    for (const marker of markers[side]) {
      const next = text.placed.findIndex(
        (item) => (item[side] ?? -1) >= marker.at,
      )
      const index = next < 0 ? text.placed.length : next
      const before = text.placed[index - 1]?.atom.wrappers ?? []
      const after = text.placed[index]?.atom.wrappers ?? []
      const shared = before.filter(({ id }, depth) => after[depth]?.id === id)
      const piece = {
        wrappers: shared,
        view,
        ...(marker.kind === 'commentReference' ? { run: REFERENCE_LOOK } : {}),
        value: carry(view, marker.xml),
      }
      at.set(index, [...(at.get(index) ?? []), piece])
    }
  }
  const pieces = [
    ...text.placed.flatMap((item, index) => [
      ...(at.get(index) ?? []),
      ...toPieces(item, carry),
    ]),
    ...(at.get(text.placed.length) ?? []),
  ]
  return piecesXml(pieces, 0, carry)
}
