import type { OoxmlDocument } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { parseXmlElements, setOverlayReplacement } from './parts/overlay'
import {
  attributeValue,
  childrenByParent,
  isWord,
  nearestWordAncestor,
  WORD_NAMESPACE,
  type XmlElement,
} from './parts/xml-elements'

type Range = { start: number; end: number }
type Marks = { start?: XmlElement; end?: XmlElement; reference?: XmlElement }

function commentMarks(elements: readonly XmlElement[]) {
  const marks = new Map<string, Marks>()
  for (const element of elements) {
    const kind = isWord(element, 'commentRangeStart')
      ? 'start'
      : isWord(element, 'commentRangeEnd')
        ? 'end'
        : isWord(element, 'commentReference')
          ? 'reference'
          : undefined
    const id = kind && attributeValue(element, WORD_NAMESPACE, 'id')
    if (!kind || id === undefined) continue
    marks.set(id, { ...marks.get(id), [kind]: element })
  }
  return marks
}

/**
 * Keeps a comment on the words it still has when part of what it was about is
 * about to go. One with nothing left between its ends goes too. Runs after the
 * edits that remove the text, in every part they touch.
 */
export function carryComments(
  document: OoxmlDocument,
  partName: string,
  removed: readonly Range[],
) {
  if (removed.length === 0 || document.model.comments.length === 0) return
  const part = requireEditablePart(document, partName)
  const { overlay } = part
  const elements = parseXmlElements(overlay.source)
  const children = childrenByParent(elements)
  const removal = (element: Range) =>
    removed.find(
      ({ start, end }) => element.start >= start && element.end <= end,
    )
  const gone = (element: Range) => removal(element) !== undefined
  /** Set when only part of the paragraph a mark is in goes, not all of it. */
  const within = (mark: XmlElement) => {
    const paragraph = nearestWordAncestor(mark, 'p')
    return paragraph && !gone(paragraph) ? removal(mark) : undefined
  }
  const kept = elements.filter(
    (element) => isWord(element, 'p') && !element.selfClosing && !gone(element),
  )
  const opening = new Map<number, string>()
  const closing = new Map<number, string>()
  const add = (to: Map<number, string>, at: number, xml: string) =>
    to.set(at, (to.get(at) ?? '') + xml)
  for (const [id, { start, end, reference }] of commentMarks(elements)) {
    if (!start || !end) continue
    const number = `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${id}"/></w:r>`
    const [startGone, endGone] = [gone(start), gone(end)]
    if (!startGone && !endGone) {
      if (reference && gone(reference)) add(closing, end.end, number)
      continue
    }
    const startCut = within(start)
    const endCut = within(end)
    const first =
      startGone && !startCut
        ? kept.find((paragraph) => paragraph.start > start.start)
        : undefined
    const last =
      endGone && !endCut
        ? kept.filter((paragraph) => paragraph.end < end.start).at(-1)
        : undefined
    const from =
      startCut?.end ?? first?.start ?? (startGone ? Infinity : start.start)
    const to = endCut?.start ?? last?.end ?? (endGone ? -Infinity : end.start)
    if (from >= to) continue
    const opened = `<w:commentRangeStart w:id="${id}"/>`
    const closed = `<w:commentRangeEnd w:id="${id}"/>`
    if (startCut) add(opening, startCut.end, opened)
    if (first) {
      const properties = children
        .get(first)
        ?.find((element) => isWord(element, 'pPr'))
      add(opening, properties?.end ?? first.startTagEnd, opened)
    }
    if (endCut) add(closing, endCut.start, closed)
    if (last) add(closing, last.endTagStart, closed)
    if (reference && gone(reference))
      add(closing, endCut?.start ?? last?.endTagStart ?? end.end, number)
  }
  for (const [kind, places] of [
    ['opening', opening],
    ['closing', closing],
  ] as const)
    for (const [at, value] of places)
      setOverlayReplacement(overlay, `comment-carry:${kind}:${at}`, {
        start: at,
        end: at,
        value,
      })
}

const NOT_WORDS = new Set([
  'rPr',
  'commentReference',
  'annotationRef',
  'lastRenderedPageBreak',
])

/** The numbers of the comments marked in the text, and whether any is left. */
export function commentsInText(document: OoxmlDocument) {
  const found = new Map<number, { words: boolean }>()
  for (const { kind, partName } of document.model.stories) {
    if (kind === 'comments') continue
    const elements = parseXmlElements(
      requireEditablePart(document, partName).overlay.source,
    )
    const marks = commentMarks(elements)
    if (marks.size === 0) continue
    const words = elements.filter(
      (element) =>
        !!element.parent &&
        isWord(element.parent, 'r') &&
        !NOT_WORDS.has(element.localName) &&
        !(
          (isWord(element, 't') || isWord(element, 'delText')) &&
          element.startTagEnd >= element.endTagStart
        ) &&
        !!nearestWordAncestor(element, 'p'),
    )
    for (const [id, { start, end }] of marks)
      found.set(Number(id), {
        words:
          !!start &&
          !!end &&
          words.some(
            (word) => word.start >= start.end && word.end <= end.start,
          ),
      })
  }
  return found
}
