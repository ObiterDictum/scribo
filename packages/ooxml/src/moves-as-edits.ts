import type { DocumentChangeWire } from '@scribo/contracts'

import type { OoxmlDocument } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { parseXmlElements, setOverlayReplacement } from './parts/overlay'
import {
  attributeValue,
  isWord,
  WORD_NAMESPACE,
  type XmlElement,
} from './parts/xml-elements'

const MOVE_MARKERS = [
  'moveFromRangeStart',
  'moveFromRangeEnd',
  'moveToRangeStart',
  'moveToRangeEnd',
]
/** Word does not open a file with ordinary text in a deletion. */
const DELETED_NAMES = new Map([
  ['t', 'delText'],
  ['instrText', 'delInstrText'],
])
const PLAIN_NAMES = { moveFrom: 'del', moveTo: 'ins' } as const
/** What may start in moved words and end outside them, or the reverse. */
const RANGE_MARKERS = new Set([
  'bookmarkStart',
  'bookmarkEnd',
  'commentRangeStart',
  'commentRangeEnd',
  'permStart',
  'permEnd',
])

/** Whether two changes are parts of the same move. */
export function movedTogether(
  left: DocumentChangeWire,
  right: DocumentChangeWire,
) {
  return (
    left.id === right.id ||
    (left.moveId !== undefined && left.moveId === right.moveId) ||
    left.pairId === right.id ||
    right.pairId === left.id
  )
}

/**
 * Rewrites moves as the deletion and addition they amount to. Whole paragraphs,
 * and moves with one side missing, can then be decided like any other change.
 * The changes keep their ids. Gives back those to decide on: a move is decided
 * all at once.
 */
export function movesAsEdits(
  document: OoxmlDocument,
  changeIds: readonly string[],
) {
  const { changes } = document.model
  const wanted = new Set(changeIds)
  const chosen = changes.filter(
    (change) =>
      wanted.has(change.id) ||
      (change.kind === 'move' &&
        changes.some(
          (other) =>
            wanted.has(other.id) &&
            other.kind === 'move' &&
            movedTogether(change, other),
        )),
  )
  const starts = new Map<string, Set<number>>()
  for (const { id, kind } of chosen) {
    const node = document.trackedChanges.get(id)
    if (kind !== 'move' || !node) continue
    const part = starts.get(node.partName) ?? new Set()
    part.add(node.range.start)
    starts.set(node.partName, part)
  }
  for (const [partName, moves] of starts) {
    const part = requireEditablePart(document, partName)
    const { overlay } = part
    const elements = parseXmlElements(overlay.source)
    const names = new Set(
      chosen.flatMap(({ moveId }) =>
        moveId?.startsWith(`${partName}:`)
          ? [moveId.slice(partName.length + 1)]
          : [],
      ),
    )
    const put = (start: number, end: number, value: string) =>
      setOverlayReplacement(overlay, `move-as-edit:${start}:${end}`, {
        start,
        end,
        value,
      })
    const renameTags = (element: XmlElement, name: string, before = '') => {
      const rename = (tag: string) =>
        tag.replace(/^(<\/?(?:[^\s:/>]+:)?)[^\s/>]+/u, `$1${name}`)
      put(
        element.start,
        element.startTagEnd,
        before +
          rename(overlay.source.slice(element.start, element.startTagEnd)),
      )
      if (element.startTagEnd < element.end)
        put(
          element.endTagStart,
          element.end,
          rename(overlay.source.slice(element.endTagStart, element.end)),
        )
    }
    /** Not what a text box in the deletion says, which is not itself deleted. */
    const isDeletedText = (element: XmlElement) => {
      let parent = element.parent
      while (parent && !isWord(parent, 'p')) {
        if (moves.has(parent.start)) return isWord(parent, 'moveFrom')
        parent = parent.parent
      }
      return false
    }
    const wrapperOf = (element: XmlElement) => {
      let parent = element.parent
      while (parent && !moves.has(parent.start)) parent = parent.parent
      return parent
    }
    const anyLeft = elements.some(
      (element) =>
        (isWord(element, 'moveFrom') || isWord(element, 'moveTo')) &&
        !moves.has(element.start),
    )
    const markerIds = new Set(
      elements.flatMap((element) => {
        const name = attributeValue(element, WORD_NAMESPACE, 'name')
        return MOVE_MARKERS.includes(element.localName) &&
          name !== undefined &&
          names.has(name)
          ? [attributeValue(element, WORD_NAMESPACE, 'id')]
          : []
      }),
    )
    const kept = new Map<number, string>()
    for (const element of elements) {
      const id = attributeValue(element, WORD_NAMESPACE, 'id')
      if (
        MOVE_MARKERS.some((name) => isWord(element, name)) &&
        (!anyLeft || markerIds.has(id))
      ) {
        put(element.start, element.end, '')
        continue
      }
      const wrapper = wrapperOf(element)
      if (!wrapper || !RANGE_MARKERS.has(element.localName)) continue
      const mate = elements.find(
        (other) =>
          other !== element &&
          other.localName ===
            (element.localName.endsWith('Start')
              ? element.localName.replace(/Start$/u, 'End')
              : element.localName.replace(/End$/u, 'Start')) &&
          attributeValue(other, WORD_NAMESPACE, 'id') === id,
      )
      if (!mate || wrapperOf(mate) === wrapper) continue
      // Only the words go, not half of something that reaches past them.
      kept.set(
        wrapper.start,
        (kept.get(wrapper.start) ?? '') +
          overlay.source.slice(element.start, element.end),
      )
      put(element.start, element.end, '')
    }
    for (const element of elements) {
      const deleted = isWord(element, element.localName)
        ? DELETED_NAMES.get(element.localName)
        : undefined
      if (deleted !== undefined && isDeletedText(element)) {
        renameTags(element, deleted)
      }
      if (!moves.has(element.start)) continue
      renameTags(
        element,
        isWord(element, 'moveFrom') ? PLAIN_NAMES.moveFrom : PLAIN_NAMES.moveTo,
        kept.get(element.start),
      )
    }
    part.dirty = true
  }
  return { changeIds: chosen.map(({ id }) => id) }
}
