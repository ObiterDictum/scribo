import { canonicaliseParagraphIdentities } from '../document-identity'
import { fillMissingIds } from '../missing-ids'
import { OoxmlError, type OoxmlDocument } from '../model'
import { requireEditablePart } from '../model-edit-overlay'
import { movesAsEdits } from '../moves-as-edits'
import { parseDocx, reparseDocument } from '../parse'
import { isWord, attributeValue, WORD_NAMESPACE } from '../parts/xml-elements'
import { parseXmlElements } from '../parts/overlay'
import { serialiseDocx } from '../serialise'
import { commentKey, createCarrier, numberingKey, partNamed } from './carry'
import {
  nodesIn,
  viewPart,
  type Names,
  type Node,
  type NoteKind,
  type PartView,
} from './read'
import {
  createCombiner,
  type AlignParagraphs,
  type CombineChoice,
  type CombineItem,
} from './sequence'
import { tidyPart } from './tidy'

export type {
  AlignedParagraphs,
  AlignParagraphs,
  AlignableParagraph,
  CombineChoice,
  CombineItem,
} from './sequence'

export type CombineDocxOptions = {
  /** Pairs up the paragraphs of two versions. */
  readonly align: AlignParagraphs
  /** What was decided for the items of an earlier call, by their id. */
  readonly choices?: Readonly<Record<string, CombineChoice>>
}

export type CombinedDocx = {
  readonly items: readonly CombineItem[]
  /** Nothing while an item still needs a choice. */
  readonly bytes: Uint8Array | null
  /** New comments that came over from the draft. */
  readonly commentsAdded: number
  /** Section breaks in the draft's new text, which are not brought over. */
  readonly sectionsLeftOut: number
}

const MAIN = 'word/document.xml'
const NOTE_KINDS: readonly NoteKind[] = ['footnote', 'endnote']

/** Moves have two ends in two places, so they are read as edits instead. */
async function readForCombining(bytes: Uint8Array) {
  const document = await parseDocx(bytes)
  const moves = document.model.changes.filter(({ kind }) => kind === 'move')
  if (moves.length === 0) return document
  movesAsEdits(
    document,
    moves.map(({ id }) => id),
  )
  return parseDocx(await serialiseDocx(document))
}

const isAllAdded = ({ text, original }: Node) =>
  original.trim() === '' && text.trim() !== ''
const isAllDeleted = ({ text, original }: Node) =>
  text.trim() === '' && original.trim() !== ''
const asBefore = (node: Node) =>
  isAllDeleted(node) ? { ...node, text: node.original } : node

type NoteEntry = { readonly id: string; readonly node: Node }

function notesOf(document: OoxmlDocument, kind: NoteKind, names: Names) {
  const partName = partNamed(document, `${kind}s`)
  if (!partName || !document.sourceParts.has(partName)) return []
  const view = viewPart(document, partName, names)
  return view.elements.flatMap((element): NoteEntry[] => {
    const id = attributeValue(element, WORD_NAMESPACE, 'id')
    if (
      !isWord(element, kind) ||
      id === undefined ||
      attributeValue(element, WORD_NAMESPACE, 'type') !== undefined
    ) {
      return []
    }
    const paragraphs = nodesIn(view, element)
    return [
      {
        id,
        node: {
          kind: 'opaque',
          view,
          start: element.start,
          end: element.end,
          element,
          text: paragraphs.map(({ text }) => text.trim()).join('\n'),
          original: paragraphs
            .map(({ original }) => original.trim())
            .join('\n'),
          ...(paragraphs[0]?.sourceId === undefined
            ? {}
            : { sourceId: paragraphs[0].sourceId }),
          generated: false,
        },
      },
    ]
  })
}

/** The notes whose place in the text is in a tracked deletion. */
function deletedReferences(view: PartView, kind: NoteKind) {
  const found = new Set<string>()
  for (const element of view.elements) {
    if (!isWord(element, `${kind}Reference`)) continue
    let parent = element.parent
    while (parent && !isWord(parent, 'del')) parent = parent.parent
    const id = attributeValue(element, WORD_NAMESPACE, 'id')
    if (parent && id !== undefined) found.add(id)
  }
  return found
}

/** Which header or footer of one document is which in another. */
function matchStories(base: OoxmlDocument, other: OoxmlDocument, kind: string) {
  const storiesOf = (document: OoxmlDocument) =>
    document.model.stories
      .filter((story) => story.kind === kind)
      .map((story) => ({
        name: story.partName,
        text: story.paragraphs
          .map(({ runs }) => runs.map(({ text }) => text).join(''))
          .join('\n'),
      }))
  const left = storiesOf(base)
  const pairs = new Map<string, string>()
  const passes: ((
    one: { name: string; text: string },
    two: { name: string; text: string },
  ) => boolean)[] = [
    (one, two) => one.name === two.name && one.text === two.text,
    (one, two) => one.text === two.text && one.text.trim() !== '',
    (one, two) => one.name === two.name,
  ]
  const free = storiesOf(other)
  for (const matches of passes) {
    for (const story of left) {
      if (pairs.has(story.name)) continue
      const index = free.findIndex((candidate) => matches(story, candidate))
      if (index < 0) continue
      pairs.set(story.name, free[index]!.name)
      free.splice(index, 1)
    }
  }
  return pairs
}

/**
 * Puts what was changed in a draft into the current version. Both started from
 * `base`. Where only one side changed something that change is kept, and where
 * both did, words in different places are combined and the rest is left to be
 * decided. The files given are not changed.
 */
export async function combineDocx(
  input: {
    readonly base: Uint8Array
    readonly current: Uint8Array
    readonly draft: Uint8Array
  },
  options: CombineDocxOptions,
): Promise<CombinedDocx> {
  const [base, current, draft] = await Promise.all([
    readForCombining(input.base),
    readForCombining(input.current),
    readForCombining(input.draft),
  ])
  const documents = { base, current, draft }
  type Side = keyof typeof documents

  // A note is called after the one it was in the base.
  const noteNames: Record<Side, Map<string, string>> = {
    base: new Map(),
    current: new Map(),
    draft: new Map(),
  }
  const noteTexts: Record<Side, Map<string, string>> = {
    base: new Map(),
    current: new Map(),
    draft: new Map(),
  }
  const namesFor = (side: Side): Names => ({
    number(id) {
      const key = numberingKey(documents[side], id)
      if (key === undefined || key === numberingKey(base, id)) return id
      // Word may give a list another number when it saves.
      return (
        base.model.numbering.find(
          ({ numberingId }) => numberingKey(base, numberingId) === key,
        )?.numberingId ?? key
      )
    },
    note: (kind, id) =>
      noteNames[side].get(`${kind}:${id}`) ?? `${side} ${kind}:${id}`,
    noteText: (kind, id) => noteTexts[side].get(`${kind}:${id}`) ?? '',
  })
  const names = {
    base: namesFor('base'),
    current: namesFor('current'),
    draft: namesFor('draft'),
  }
  const notes = NOTE_KINDS.map((kind) => {
    const entries: Record<Side, NoteEntry[]> = {
      base: notesOf(base, kind, names.base),
      current: notesOf(current, kind, names.current),
      draft: notesOf(draft, kind, names.draft),
    }
    for (const side of ['base', 'current', 'draft'] as const) {
      for (const { id, node } of entries[side]) {
        noteTexts[side].set(`${kind}:${id}`, node.text)
      }
    }
    for (const { id } of entries.base) {
      noteNames.base.set(`${kind}:${id}`, `base ${kind}:${id}`)
    }
    for (const side of ['current', 'draft'] as const) {
      // Word keeps a moved note twice. The added one is not the one it was.
      const known = entries[side].filter(({ node }) => !isAllAdded(node))
      const { pairs } = options.align(
        entries.base.map(({ node }) => asBefore(node)),
        known.map(({ node }) => asBefore(node)),
      )
      for (const [from, to] of pairs) {
        noteNames[side].set(
          `${kind}:${known[to]!.id}`,
          `base ${kind}:${entries.base[from]!.id}`,
        )
      }
    }
    // The same note may have been added on both sides.
    for (const { id, node } of entries.draft) {
      if (noteNames.draft.has(`${kind}:${id}`)) continue
      const twin = entries.current.find(
        (entry) =>
          !noteNames.current.has(`${kind}:${entry.id}`) &&
          entry.node.text === node.text,
      )
      if (!twin) continue
      const name = `current ${kind}:${twin.id}`
      noteNames.current.set(`${kind}:${twin.id}`, name)
      noteNames.draft.set(`${kind}:${id}`, name)
    }
    return { kind, entries }
  })

  const noteInCurrent = (kind: NoteKind, draftId: string) => {
    const name = noteNames.draft.get(`${kind}:${draftId}`)
    if (name === undefined) return undefined
    const id = [...noteNames.current]
      .find(([key, value]) => value === name && key.startsWith(`${kind}:`))?.[0]
      .slice(kind.length + 1)
    const entry = notes
      .find((item) => item.kind === kind)
      ?.entries.current.find((item) => item.id === id)
    // One that is all deleted there would not do for text that is not.
    return entry && isAllDeleted(entry.node) ? undefined : id
  }
  const commentsBefore = new Map(
    current.model.comments.map((comment) => [comment.ooxmlId, comment]),
  )
  const baseComments = new Set(base.model.comments.map(commentKey))
  const carrier = createCarrier({ base, current, draft, noteInCurrent })
  const combiner = createCombiner({
    align: options.align,
    choices: options.choices ?? {},
    carrier,
    isNewInCurrent(id) {
      const comment = commentsBefore.get(Number(id))
      return comment !== undefined && !baseComments.has(commentKey(comment))
    },
  })

  const views = (partNames: Record<Side, string>) => ({
    base: viewPart(base, partNames.base, names.base),
    current: viewPart(current, partNames.current, names.current),
    draft: viewPart(draft, partNames.draft, names.draft),
  })
  const results = new Map<
    string,
    { start: number; end: number; value: string }[]
  >()
  const bodyOf = (view: PartView) => {
    const body = view.elements.find((element) => isWord(element, 'body'))
    if (!body) throw new OoxmlError('invalid-package')
    return body
  }
  const main = views({ base: MAIN, current: MAIN, draft: MAIN })
  results.set(MAIN, [
    combiner.combine('document', {
      base: { view: main.base, element: bodyOf(main.base) },
      current: { view: main.current, element: bodyOf(main.current) },
      draft: { view: main.draft, element: bodyOf(main.draft) },
    }),
  ])

  for (const kind of ['header', 'footer'] as const) {
    const ours = matchStories(base, current, kind)
    const theirs = matchStories(base, draft, kind)
    for (const [name, currentName] of ours) {
      const draftName = theirs.get(name)
      if (!draftName) continue
      const view = views({ base: name, current: currentName, draft: draftName })
      results.set(currentName, [
        combiner.combine(`${kind}:${name}`, {
          base: { view: view.base, element: view.base.elements[0]! },
          current: { view: view.current, element: view.current.elements[0]! },
          draft: { view: view.draft, element: view.draft.elements[0]! },
        }),
      ])
    }
  }

  for (const { kind, entries } of notes) {
    const changes: { start: number; end: number; value: string }[] = []
    for (const { id, node } of entries.base) {
      const name = `base ${kind}:${id}`
      const find = (side: 'current' | 'draft') =>
        entries[side].find(
          (entry) => noteNames[side].get(`${kind}:${entry.id}`) === name,
        )?.node
      const ours = find('current')
      const theirs = find('draft')
      if (!ours || !theirs) continue
      // Deleted along with the words it is on, which is asked about there.
      if (isAllDeleted(ours) || isAllDeleted(theirs)) {
        const side = isAllDeleted(theirs) ? 'draft' : 'current'
        const own = entries[side].find(({ node: item }) =>
          side === 'draft' ? item === theirs : item === ours,
        )!
        if (deletedReferences(main[side], kind).has(own.id)) continue
      }
      changes.push(
        combiner.combine(`${kind}:${id}`, {
          base: node,
          current: ours,
          draft: theirs,
        }),
      )
      if (ours) results.set(ours.view.partName, changes)
    }
  }

  const { items } = combiner
  combiner.checkChoices()
  if (items.some(({ choice }) => choice === null)) {
    return { items, bytes: null, commentsAdded: 0, sectionsLeftOut: 0 }
  }
  for (const [partName, replacements] of results) {
    const part = requireEditablePart(current, partName)
    replacements.forEach((replacement, index) => {
      const { start, end, value } = replacement
      if (part.overlay.source.slice(start, end) === value) return
      part.overlay.replacements.set(
        `combine:text:${String(index)}`,
        replacement,
      )
      part.dirty = true
    })
  }
  const { comments, sectionsLeftOut } = carrier.finish()
  const before = new Map(
    [...results.keys()].map((name) => [
      name,
      requireEditablePart(current, name).overlay.source,
    ]),
  )
  reparseDocument(current)
  for (const [name, source] of before) {
    tidyPart(requireEditablePart(current, name), source)
  }
  reparseDocument(current)
  canonicaliseParagraphIdentities(current)
  fillMissingIds(current)
  const bytes = await serialiseDocx(current)
  // Read once more, so that a file that would not open is never given out.
  const check = await parseDocx(bytes)
  for (const name of results.keys()) {
    parseXmlElements(requireEditablePart(check, name).overlay.source)
  }
  return { items, bytes, commentsAdded: comments, sectionsLeftOut }
}
