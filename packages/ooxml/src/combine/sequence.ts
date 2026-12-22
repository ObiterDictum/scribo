import { OoxmlError } from '../model'
import type { XmlElement } from '../parts/xml-elements'
import type { Carrier } from './carry'
import {
  cellsOf,
  childNamed,
  columnsOf,
  nodeMeaning,
  nodesIn,
  paragraphOf,
  rowShape,
  type Node,
  type NodeKind,
  type PartView,
} from './read'
import {
  combineProperties,
  combineText,
  currentText,
  draftText,
  propertiesXml,
  textXml,
  type CombinedText,
} from './text'

export type AlignableParagraph = {
  readonly text: string
  readonly sourceId?: string
}
export type AlignedParagraphs = {
  /** Places in the first list with their places in the second. */
  readonly pairs: readonly (readonly [number, number])[]
  /** Places in the second list of those that were moved. */
  readonly moved: ReadonlySet<number>
}
export type AlignParagraphs = (
  from: readonly AlignableParagraph[],
  to: readonly AlignableParagraph[],
) => AlignedParagraphs

/** Leave it as it is, take the draft's, or have both changes. */
export type CombineChoice = 'current' | 'draft' | 'combined'

export type CombineItem = {
  /** Stays the same while the three documents do. */
  readonly id: string
  readonly place: 'document' | 'header' | 'footer' | 'footnote' | 'endnote'
  readonly kind: 'changed' | 'formatting' | 'added' | 'removed' | 'moved'
  /** Moved as well as changed. */
  readonly moved: boolean
  /** Taking the draft's puts it back where it was before the current version
   * moved it. */
  readonly undoesMove: boolean
  /** Taking the draft's loses a comment added in the current version. */
  readonly losesComment: boolean
  /** Changed in both since the version they started from. */
  readonly bothChanged: boolean
  /** Both changed the same formatting, and the current version's is kept. */
  readonly formattingClash: boolean
  /** Nothing where it is not in that document. */
  readonly baseText: string | null
  readonly currentText: string | null
  readonly draftText: string | null
  readonly combinedText: string | null
  readonly options: readonly CombineChoice[]
  /** Nothing if someone has to decide. */
  readonly choice: CombineChoice | null
}

type Container = { readonly view: PartView; readonly element: XmlElement }
type Containers = Record<'base' | 'current' | 'draft', Container>

/** What became of one paragraph, table or row. More than one on a side if it
 * was split or joined there. */
type Cluster = {
  readonly id: string
  readonly base: Node[]
  readonly current: Node[]
  readonly draft: Node[]
  movedInCurrent: boolean
  movedInDraft: boolean
  /** Where a tracked move put it, on the side that moved it. */
  readonly movedTo: { current?: Cluster; draft?: Cluster }
}

type Plan =
  | { readonly does: 'keep' }
  /** The new place of a tracked move. It goes by what is chosen for the old. */
  | { readonly does: 'follow'; readonly from: Cluster }
  | { readonly does: 'combine-inside' }
  | {
      readonly does: 'choose'
      readonly item: CombineItem
      readonly combined?: CombinedText
      /** One side has it twice: deleted where it was, added where it went. */
      readonly trackedMove?: boolean
    }

type Slot =
  | { readonly glue: string }
  | { readonly cluster: Cluster; readonly index: number }

const isBlank = (text: string) => text.trim() === ''
const words = (text: string) =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** How much of one text's words are in another. */
function shareIn(part: string, whole: string) {
  const counts = new Map<string, number>()
  for (const word of words(whole)) counts.set(word, (counts.get(word) ?? 0) + 1)
  const own = words(part)
  let found = 0
  for (const word of own) {
    const left = counts.get(word) ?? 0
    if (left === 0) continue
    counts.set(word, left - 1)
    found += 1
  }
  return own.length === 0 ? 0 : found / own.length
}

const MOSTLY = 0.8
const MIN_SPLIT_WORDS = 2
/** Added by both, this long a text is the same clause wherever it went. */
const SAME_CLAUSE_WORDS = 6

function displayText(node: Node) {
  if (node.kind !== 'paragraph') return node.text
  return paragraphOf(node)
    .atoms.map(({ text }) => text)
    .join('')
}

const textOf = (nodes: readonly Node[]) =>
  nodes.length === 0 ? null : nodes.map(displayText).join('\n').trim()

const xmlOf = ({ view, start, end }: Node) => view.source.slice(start, end)

/** As it was before tracked changes, which is what other versions have. */
const alignable = (node: Node): AlignableParagraph => ({
  text: isBlank(node.original) ? node.text : node.original,
  ...(node.sourceId === undefined ? {} : { sourceId: node.sourceId }),
})

function commentIds(node: Node) {
  return [
    ...xmlOf(node).matchAll(/<w:commentReference\b[^>]*\bw:id="(\d+)"/gu),
  ].flatMap(([, id]) => (id === undefined ? [] : [id]))
}

export function createCombiner(input: {
  readonly align: AlignParagraphs
  readonly choices: Readonly<Record<string, CombineChoice>>
  readonly carrier: Carrier
  /** Whether a comment was added to the current version since the base. */
  isNewInCurrent(id: string): boolean
}) {
  const { choices, carrier } = input
  const items: CombineItem[] = []
  const known = new Set<string>()

  function choose(
    item: Omit<CombineItem, 'choice'>,
    usual: CombineChoice | null,
  ): CombineItem {
    known.add(item.id)
    const chosen = choices[item.id]
    if (chosen !== undefined && !item.options.includes(chosen)) {
      throw new OoxmlError('invalid-document-edit')
    }
    return { ...item, choice: chosen ?? usual }
  }

  function clustersOf(
    path: string,
    base: readonly Node[],
    current: readonly Node[],
    draft: readonly Node[],
  ) {
    const clusters = base.map((node, index): Cluster => ({
      id: `${path}/${String(index)}`,
      base: [node],
      current: [],
      draft: [],
      movedInCurrent: false,
      movedInDraft: false,
      movedTo: {},
    }))
    const owner = new Map<Node, Cluster>()
    base.forEach((node, index) => owner.set(node, clusters[index]!))
    for (const [side, nodes] of [
      ['current', current],
      ['draft', draft],
    ] as const) {
      const { pairs, moved } = input.align(
        base.map(alignable),
        nodes.map(alignable),
      )
      for (const [from, to] of pairs) {
        const node = nodes[to]!
        const cluster = owner.get(base[from]!)!
        if (base[from]!.kind !== node.kind) continue
        cluster[side].push(node)
        owner.set(node, cluster)
        if (moved.has(to)) {
          if (side === 'current') cluster.movedInCurrent = true
          else cluster.movedInDraft = true
        }
      }
      joinPieces(side, base, nodes, owner)
      for (const cluster of clusters) {
        cluster[side].sort((left, right) => left.start - right.start)
      }
    }

    const alone = (nodes: readonly Node[], side: 'current' | 'draft') =>
      nodes.flatMap((node, index) => {
        if (owner.has(node)) return []
        const cluster: Cluster = {
          id: `${path}/${side}-${String(index)}`,
          base: [],
          current: side === 'current' ? [node] : [],
          draft: side === 'draft' ? [node] : [],
          movedInCurrent: false,
          movedInDraft: false,
          movedTo: {},
        }
        owner.set(node, cluster)
        return [cluster]
      })
    const inCurrent = alone(current, 'current')
    const before = (nodes: readonly Node[], node: Node) => {
      for (let at = nodes.indexOf(node) - 1; at >= 0; at -= 1) {
        const cluster = owner.get(nodes[at]!)
        if (cluster && cluster.base.length > 0) return cluster
      }
      return undefined
    }
    const added = alone(draft, 'draft')
    linkTrackedMoves('current', clusters, inCurrent)
    linkTrackedMoves('draft', clusters, added)
    const linked = new Set<Cluster>()
    for (const { movedTo } of clusters) {
      const [ours, theirs] = [movedTo.current, movedTo.draft]
      if (ours && theirs) {
        const [mine, other] = [ours.current[0]!, theirs.draft[0]!]
        if (
          mine.text === other.text &&
          before(current, mine) === before(draft, other)
        ) {
          // Both moved it to the same place, so there is nothing to ask.
          delete movedTo.current
          delete movedTo.draft
          ours.draft.push(other)
          owner.set(other, ours)
        }
      }
      if (movedTo.current) linked.add(movedTo.current)
      if (movedTo.draft) linked.add(movedTo.draft)
    }
    const inDraft = added.filter((cluster) => {
      const node = cluster.draft[0]!
      if (owner.get(node) !== cluster) return false
      if (isBlank(node.text) || linked.has(cluster)) return true
      const twin = inCurrent.find(
        (other) =>
          other.draft.length === 0 &&
          !linked.has(other) &&
          other.current[0]!.kind === node.kind &&
          other.current[0]!.text === node.text &&
          (words(node.text).length >= SAME_CLAUSE_WORDS ||
            before(current, other.current[0]!) === before(draft, node)),
      )
      if (!twin) return true
      twin.draft.push(node)
      owner.set(node, twin)
      return false
    })
    return { owner, clusters: [...clusters, ...inCurrent, ...inDraft], before }
  }

  /**
   * A tracked move is a deletion in one place and an addition in another. Taken
   * apart, a clause could end up in the document twice, or not at all.
   */
  function linkTrackedMoves(
    side: 'current' | 'draft',
    clusters: readonly Cluster[],
    added: readonly Cluster[],
  ) {
    const free = added.filter((cluster) => {
      const [node] = cluster[side]
      return (
        cluster.current.length + cluster.draft.length === 1 &&
        node!.kind === 'paragraph' &&
        isBlank(node!.original) &&
        !isBlank(node!.text)
      )
    })
    for (const cluster of clusters) {
      const [from] = cluster.base
      const [left] = cluster[side]
      if (cluster.base.length !== 1 || cluster[side].length !== 1) continue
      if (from!.kind !== 'paragraph' || isBlank(from!.text)) continue
      if (!isBlank(left!.text) || isBlank(left!.original)) continue
      const isSame = (node: Node) => node.text.trim() === from!.text.trim()
      const isMostly = (node: Node) =>
        words(from!.text).length >= SAME_CLAUSE_WORDS &&
        shareIn(node.text, from!.text) >= MOSTLY &&
        shareIn(from!.text, node.text) >= MOSTLY
      const to =
        free.find((other) => isSame(other[side][0]!)) ??
        free.find((other) => isMostly(other[side][0]!))
      if (!to) continue
      free.splice(free.indexOf(to), 1)
      cluster.movedTo[side] = to
    }
  }

  /**
   * A paragraph that was split leaves a piece that looks added, and one that
   * was joined to the next looks removed. Each goes with the paragraph the
   * words are from, so that one choice covers them all.
   */
  function joinPieces(
    side: 'current' | 'draft',
    base: readonly Node[],
    nodes: readonly Node[],
    owner: Map<Node, Cluster>,
  ) {
    nodes.forEach((node, index) => {
      if (owner.has(node) || node.kind !== 'paragraph') return
      if (words(node.text).length < MIN_SPLIT_WORDS) return
      for (const at of [index + 1, index - 1]) {
        const neighbour = nodes[at]
        const cluster = neighbour && owner.get(neighbour)
        const whole = cluster?.base[0]
        if (!cluster || whole?.kind !== 'paragraph') continue
        if (
          shareIn(node.text, whole.text) >= MOSTLY &&
          shareIn(node.text, neighbour!.text) < MOSTLY
        ) {
          if (at > index) cluster[side].unshift(node)
          else cluster[side].push(node)
          owner.set(node, cluster)
          return
        }
      }
    })
    base.forEach((node, index) => {
      const own = owner.get(node)!
      if (own[side].length > 0 || node.kind !== 'paragraph') return
      if (own.base.length !== 1) return
      if (words(node.text).length < MIN_SPLIT_WORDS) return
      for (const at of [index + 1, index - 1]) {
        const neighbour = base[at]
        const cluster = neighbour && owner.get(neighbour)
        const whole = cluster?.[side][0]
        if (!cluster || cluster === own || whole?.kind !== 'paragraph') continue
        if (
          shareIn(node.text, whole.text) >= MOSTLY &&
          shareIn(node.text, neighbour!.text) < MOSTLY
        ) {
          for (const key of ['base', 'current', 'draft'] as const) {
            if (at > index) cluster[key].unshift(...own[key])
            else cluster[key].push(...own[key])
            for (const moved of own[key]) owner.set(moved, cluster)
            own[key].length = 0
          }
          return
        }
      }
    })
  }

  /** One paragraph on each side, which can be put together from both. */
  const isOneEach = ({ base, current, draft }: Cluster) =>
    current.length === 1 &&
    draft.length === 1 &&
    base.length <= 1 &&
    current[0]!.kind === 'paragraph'

  const meaningOf = (nodes: readonly Node[]) =>
    JSON.stringify(nodes.map(nodeMeaning))

  function canCombineInside({ base, current, draft }: Cluster) {
    const [one, two, three] = [base[0], current[0], draft[0]]
    if (base.length !== 1 || current.length !== 1 || draft.length !== 1) {
      return false
    }
    const same = (value: (node: Node) => string | number) =>
      value(one!) === value(two!) && value(one!) === value(three!)
    if (one!.kind === 'table') return same(columnsOf)
    return one!.kind === 'row' && same(rowShape)
  }

  function planFor(
    cluster: Cluster,
    place: CombineItem['place'],
    otherPlace: boolean,
  ): Plan {
    const { base, current, draft } = cluster
    const texts = {
      baseText: textOf(base),
      currentText: textOf(cluster.movedTo.current?.current ?? current),
      draftText: textOf(cluster.movedTo.draft?.draft ?? draft),
    }
    const { current: ourMove, draft: theirMove } = cluster.movedTo
    const keepsComments =
      isOneEach(cluster) && draft.length > 0 && theirMove === undefined
    const losesComment =
      !keepsComments &&
      (ourMove?.current ?? current).some((node) =>
        commentIds(node).some(input.isNewInCurrent),
      )
    const moved = cluster.movedInDraft && !cluster.movedInCurrent
    const item = {
      id: cluster.id,
      place,
      kind: 'changed' as CombineItem['kind'],
      moved,
      undoesMove: false,
      losesComment,
      bothChanged: false,
      formattingClash: false,
      ...texts,
      combinedText: null,
      options: ['draft', 'current'] as readonly CombineChoice[],
    }
    if (base.length === 0) {
      return draft.length === 0 || current.length > 0
        ? { does: 'keep' }
        : { does: 'choose', item: choose({ ...item, kind: 'added' }, 'draft') }
    }
    const before = meaningOf(base)
    const ours = meaningOf(current)
    const theirs = meaningOf(draft)
    const movedPlan = (usual: CombineChoice | null): Plan => ({
      does: 'choose',
      item: choose(
        {
          ...item,
          kind: 'moved',
          bothChanged: otherPlace,
          losesComment: false,
        },
        usual,
      ),
    })
    const same = (left: string | null, right: string | null) => left === right
    const kind =
      isBlank(texts.draftText ?? '') && !isBlank(texts.baseText ?? '')
        ? 'removed'
        : same(texts.draftText, texts.baseText)
          ? 'formatting'
          : 'changed'
    if (theirMove || (ourMove && (theirs !== before || cluster.movedInDraft))) {
      const movedByDraft = theirMove !== undefined || cluster.movedInDraft
      const bothChanged = ours !== before || cluster.movedInCurrent
      return {
        does: 'choose',
        trackedMove: true,
        item: choose(
          {
            ...item,
            kind:
              movedByDraft && same(texts.draftText, texts.baseText)
                ? 'moved'
                : kind,
            moved: movedByDraft,
            undoesMove: !movedByDraft && !isBlank(texts.draftText ?? ''),
            bothChanged,
          },
          bothChanged || losesComment ? null : 'draft',
        ),
      }
    }
    if (theirs === before || ours === theirs) {
      if (current.length === 0 || draft.length === 0) return { does: 'keep' }
      if (otherPlace) return movedPlan(null)
      return moved ? movedPlan('draft') : { does: 'keep' }
    }
    if (canCombineInside(cluster)) return { does: 'combine-inside' }
    if (ours === before) {
      return {
        does: 'choose',
        item: choose({ ...item, kind }, losesComment ? null : 'draft'),
      }
    }
    const [from, mine, other] = [base[0]!, current[0], draft[0]]
    if (
      base.length === 1 &&
      current.length === 1 &&
      draft.length === 1 &&
      from.kind === 'paragraph'
    ) {
      const combined = combineText(
        paragraphOf(from),
        paragraphOf(mine!),
        paragraphOf(other!),
      )
      if (combined) {
        const look = combineProperties(
          paragraphOf(from).properties,
          paragraphOf(mine!).properties,
          paragraphOf(other!).properties,
        )
        return {
          does: 'choose',
          combined,
          item: choose(
            {
              ...item,
              kind,
              bothChanged: true,
              formattingClash: combined.lookClash || look.clash,
              combinedText: combined.placed
                .map(({ atom }) => atom.text)
                .join('')
                .trim(),
              options: ['combined', 'current', 'draft'],
            },
            'combined',
          ),
        }
      }
    }
    return {
      does: 'choose',
      item: choose({ ...item, kind, bothChanged: true }, null),
    }
  }

  function paragraphXml(
    cluster: Cluster,
    to: string,
    choice: CombineChoice,
    combined?: CombinedText,
  ) {
    const carry = carrier.into(to)
    const node = cluster.current[0]!
    const { current: ourMove, draft: theirMove } = cluster.movedTo
    // The new comments on a clause that was moved go where it is now.
    if (choice === 'current' && ourMove) return xmlOf(node)
    const theirs =
      choice === 'current' && theirMove
        ? theirMove.draft[0]!
        : cluster.draft[0]!
    // Put back where it was, it has what the moved one has gained since.
    const ours = ourMove ? ourMove.current[0]! : node
    const current = paragraphOf(ours)
    const draft = paragraphOf(theirs)
    const base = paragraphOf(cluster.base[0] ?? node)
    const names = new Set(
      [
        ...node.view.source.matchAll(
          /<w:bookmarkStart\b[^>]*w:name="([^"]*)"/gu,
        ),
      ].map(([, name]) => name!),
    )
    const markers = {
      current: current.markers,
      draft: carrier.newMarkers(draft.markers, names),
    }
    if (choice === 'current' && markers.draft.length === 0) return xmlOf(node)

    let { properties } = current
    let text: CombinedText
    if (choice === 'current') text = currentText(current, draft)
    else {
      text =
        combined && choice === 'combined'
          ? combined
          : !theirMove && meaningOf(cluster.base) === meaningOf(cluster.current)
            ? (combineText(base, current, draft) ?? draftText(current, draft))
            : draftText(current, draft)
      const look = combineProperties(
        base.properties,
        current.properties,
        draft.properties,
      )
      properties = look.properties
      if (choice === 'draft' && look.clash) {
        // Only what the draft changed, over whatever is there now.
        properties = combineProperties(
          base.properties,
          base.properties,
          draft.properties,
        ).properties
        const section = current.properties.get('sectPr')
        if (section) properties = new Map([...properties, ['sectPr', section]])
      }
      if (choice === 'draft') {
        // The words are the draft's, so they are as deleted as they are there.
        properties = new Map(
          [...properties].filter(
            ([name]) =>
              !['rPr/ins', 'rPr/del'].includes(name) ||
              draft.properties.has(name),
          ),
        )
      }
    }
    const { view, element } = node
    const opening = view.source
      .slice(element.start, element.startTagEnd)
      .replace(/\s*\/>$/u, '>')
    const own = childNamed(view, element, 'pPr')
    const look =
      properties === current.properties
        ? own
          ? view.source.slice(own.start, own.end)
          : ''
        : propertiesXml('pPr', properties, carry)
    return `${opening}${look}${textXml(text, markers, { current: view, draft: theirs.view }, carry)}</w:p>`
  }

  /** What to put where one of a cluster's nodes is, or is to be. */
  function clusterXml(
    cluster: Cluster,
    plan: Exclude<Plan, { does: 'follow' }>,
    index: number,
    to: string,
  ): string {
    const { current, draft } = cluster
    if (plan.does === 'combine-inside') {
      return insideXml(cluster)
    }
    const choice =
      plan.does === 'keep' || (plan.item.kind === 'moved' && !plan.trackedMove)
        ? 'current'
        : (plan.item.choice ?? 'current')
    if (isOneEach(cluster)) {
      return paragraphXml(
        cluster,
        to,
        choice,
        plan.does === 'choose' ? plan.combined : undefined,
      )
    }
    if (choice === 'current') {
      const node = current[index]
      return node ? xmlOf(node) : ''
    }
    if (index > 0) return ''
    return draft
      .map((node) => carrier.into(to)(node.view, xmlOf(node)))
      .join('')
  }

  /** A table row by row, or a row cell by cell. */
  function insideXml({ id, base, current, draft }: Cluster): string {
    const nodes = { base: base[0]!, current: current[0]!, draft: draft[0]! }
    const containersAt = (index: number): Containers => {
      const at = (node: Node) => ({
        view: node.view,
        element: node.kind === 'row' ? cellsOf(node)[index]! : node.element,
      })
      return {
        base: at(nodes.base),
        current: at(nodes.current),
        draft: at(nodes.draft),
      }
    }
    const count =
      nodes.current.kind === 'row' ? cellsOf(nodes.current).length : 1
    const { view, start, end } = nodes.current
    let xml = ''
    let cursor = start
    for (let index = 0; index < count; index += 1) {
      const change = combine(`${id}/${String(index)}`, containersAt(index))
      const value =
        nodes.current.kind === 'row' && !/<w:p[\s/>]/u.test(change.value)
          ? `${change.value}<w:p/>`
          : change.value
      xml += view.source.slice(cursor, change.start) + value
      cursor = change.end
    }
    return xml + view.source.slice(cursor, end)
  }

  function combine(path: string, containers: Containers) {
    const kinds: readonly NodeKind[] = ['paragraph', 'table', 'row', 'opaque']
    const nodes = ({ view, element }: Container) =>
      nodesIn(view, element).filter(({ kind }) => kinds.includes(kind))
    const base = nodes(containers.base)
    const current = nodes(containers.current)
    const draft = nodes(containers.draft)
    const { owner, clusters, before } = clustersOf(path, base, current, draft)
    const place = path.split(/[:/]/u)[0] as CombineItem['place']
    const to = containers.current.view.partName

    const plans = new Map<Cluster, Plan>()
    for (const cluster of clusters) {
      const bothMoved =
        cluster.movedInCurrent &&
        cluster.movedInDraft &&
        before(current, cluster.current[0]!) !==
          before(draft, cluster.draft[0]!)
      plans.set(cluster, planFor(cluster, place, bothMoved))
    }
    for (const from of clusters) {
      for (const copy of [from.movedTo.current, from.movedTo.draft]) {
        if (copy) plans.set(copy, { does: 'follow', from })
      }
    }
    /** The new place of a tracked move, there only if the move is. */
    const followXml = (copy: Cluster, from: Cluster) => {
      const { current, draft } = copy
      const plan = plans.get(from)!
      const takesDraft = plan.does === 'choose' && plan.item.choice === 'draft'
      const [ours] = current
      if (ours) {
        if (takesDraft) return ''
        const theirs = from.movedTo.draft?.draft ?? from.draft
        const pair = { ...copy, draft: [...theirs] }
        return isOneEach(pair) && theirs[0]!.kind === 'paragraph'
          ? paragraphXml(pair, to, 'current')
          : xmlOf(ours)
      }
      return takesDraft
        ? carrier.into(to)(draft[0]!.view, xmlOf(draft[0]!))
        : ''
    }

    const { source } = containers.current.view
    const { startTagEnd, endTagStart } = containers.current.element
    const slots: Slot[] = []
    let cursor = startTagEnd
    for (const node of current) {
      const cluster = owner.get(node)!
      slots.push({ glue: source.slice(cursor, node.start) })
      slots.push({ cluster, index: cluster.current.indexOf(node) })
      cursor = node.end
    }
    slots.push({ glue: source.slice(cursor, endTagStart) })

    const isOf = (slot: Slot | undefined, cluster: Cluster) =>
      slot !== undefined && 'cluster' in slot && slot.cluster === cluster
    const placeAfterDraftNeighbour = (cluster: Cluster) => {
      const first = cluster.draft[0]!
      let at = 0
      for (let index = draft.indexOf(first) - 1; index >= 0; index -= 1) {
        const previous = owner.get(draft[index]!)!
        const found = slots
          .map((slot) => isOf(slot, previous))
          .lastIndexOf(true)
        if (found < 0) continue
        at = found
        break
      }
      // What was added at the same place in the current version comes first.
      for (;;) {
        const next = slots[at + 1]
        const after = slots[at + 2]
        if (!next || !('glue' in next) || !after || !('cluster' in after)) break
        if (after.cluster.base.length > 0 || at === 0) break
        if (after.cluster.current.length === 0) break
        at += 2
      }
      slots.splice(at + 1, 0, { cluster, index: 0 })
    }
    const placed = new Set<Cluster>()
    for (const node of draft) {
      const cluster = owner.get(node)!
      if (placed.has(cluster)) continue
      placed.add(cluster)
      const plan = plans.get(cluster)!
      if (cluster.current.length === 0) {
        if (plan.does === 'choose' || plan.does === 'follow')
          placeAfterDraftNeighbour(cluster)
        continue
      }
      const moves =
        cluster.movedInDraft &&
        (plan.does === 'choose'
          ? plan.item.kind === 'moved' && !plan.trackedMove
            ? plan.item.choice === 'draft'
            : plan.item.moved && plan.item.choice !== 'current'
          : plan.does === 'combine-inside' && !cluster.movedInCurrent)
      if (!moves || cluster.current.length !== 1) continue
      slots.splice(
        slots.findIndex((slot) => isOf(slot, cluster)),
        1,
      )
      placeAfterDraftNeighbour(cluster)
    }

    let value = ''
    for (const slot of slots) {
      if ('glue' in slot) {
        value += slot.glue
        continue
      }
      const plan = plans.get(slot.cluster)!
      if (plan.does === 'choose' && slot.index === 0) {
        const { baseText, currentText: ours, draftText: theirs } = plan.item
        const silent = [baseText, ours, theirs].every((text) =>
          isBlank(text ?? ''),
        )
        if (silent && plan.item.choice === null) {
          plans.set(slot.cluster, { does: 'keep' })
        } else if (!silent) items.push(plan.item)
      }
      const settled = plans.get(slot.cluster)!
      value +=
        settled.does === 'follow'
          ? followXml(slot.cluster, settled.from)
          : clusterXml(slot.cluster, settled, slot.index, to)
    }
    return { start: startTagEnd, end: endTagStart, value }
  }

  return {
    items: items as readonly CombineItem[],
    combine,
    /** Refuses choices about something that is not there. */
    checkChoices() {
      if (Object.keys(choices).some((id) => !known.has(id))) {
        throw new OoxmlError('invalid-document-edit')
      }
    },
  }
}
