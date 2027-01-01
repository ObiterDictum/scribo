import type { TypingPoint } from '@scribo/contracts'

import { OoxmlError, type OoxmlDocument, type SourcePart } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { trackedElementText } from './parts/tracked-change-display'
import { isTrackedChange } from './parts/tracked-change-nodes'
import { isWord, type XmlElement } from './parts/xml-elements'
import {
  preserveTextOpeningTag,
  rawOffsetAtDecodedBoundary,
} from './text-offsets'
import { stripPropertyChange } from './tracked-edit-xml'

export type OpenedPoint = {
  id: string
  partName: string
  paragraphId: string
  beforeRunId: string | null
  position: number
  value: string
  /** The opening tag of a text element cut in two, which has to keep spaces. */
  textOpening?: { start: number; end: number; value: string }
}

const TEXT_NAMES = ['t', 'delText', 'tab', 'br', 'cr']
const DIVISIBLE_NAMES = ['r', 'ins', 'del']

/** The markup that puts an empty run where a typing point is. */
export function openTypingPoint(
  document: OoxmlDocument,
  id: string,
  point: TypingPoint,
  elementsOf: (part: SourcePart) => readonly XmlElement[],
): OpenedPoint {
  const change = document.trackedChanges.get(point.changeId)
  if (!change) throw new OoxmlError('model-node-not-found')
  const { wire, partName, range } = change
  if (
    !wire.inlinePosition ||
    !wire.paragraphId ||
    wire.elementName === 'rPrChange' ||
    wire.elementName === 'pPrChange' ||
    point.offset > wire.text.length ||
    ((wire.elementName === 'del' || wire.elementName === 'moveFrom') &&
      point.offset > 0 &&
      point.offset < wire.text.length)
  )
    throw new OoxmlError('model-node-not-editable')
  const part = requireEditablePart(document, partName)
  const { source } = part.overlay
  const elements = elementsOf(part)
  const root = elements.find(({ start }) => start === range.start)
  if (!root || insideTrackedChange(root))
    throw new OoxmlError('model-node-not-editable')
  const within = elements.filter(
    ({ start, end }) => start > root.start && end <= root.end,
  )
  const texts = within.filter((element) =>
    TEXT_NAMES.some((name) => isWord(element, name)),
  )
  const prefix = root.qualifiedName.slice(0, -root.localName.length)
  const place = { id, partName, paragraphId: wire.paragraphId }
  const beforeRunId = wire.inlinePosition.beforeRunId
  const empty = (beside: XmlElement | undefined) =>
    `<${prefix}r>${typingProperties(source, within, beside, prefix)}<${prefix}t></${prefix}t></${prefix}r>`

  let remaining = point.offset
  for (const [index, element] of texts.entries()) {
    const { length } = trackedElementText(source, element)
    if (remaining > length) {
      remaining -= length
      continue
    }
    const next = texts[index + 1]
    if (remaining === length && next) {
      remaining = 0
      continue
    }
    if (wire.elementName !== 'ins' || (index === 0 && remaining === 0)) break
    if (remaining === length) break
    const cut =
      remaining === 0
        ? cutBefore(texts, element, root)
        : {
            at:
              element.startTagEnd +
              rawOffsetAtDecodedBoundary(
                source.slice(element.startTagEnd, element.endTagStart),
                remaining,
              ),
            open: ancestors(element, root),
          }
    if (
      !cut.open.every((item) =>
        DIVISIBLE_NAMES.some((name) => isWord(item, name)),
      )
    )
      break
    const inText = remaining > 0
    const opening = source.slice(element.start, element.startTagEnd)
    const kept = preserveTextOpeningTag(opening)
    return {
      ...place,
      beforeRunId,
      position: cut.at,
      value: [
        inText ? `</${element.qualifiedName}>` : '',
        ...cut.open.map((item) => `</${item.qualifiedName}>`),
        empty(texts[index - 1] ?? element),
        ...[...cut.open]
          .reverse()
          .map(
            (item) =>
              source.slice(item.start, item.startTagEnd) +
              (isWord(item, 'r') ? propertiesOf(source, within, item) : ''),
          ),
        inText ? kept : '',
      ].join(''),
      ...(inText && kept !== opening
        ? {
            textOpening: {
              start: element.start,
              end: element.startTagEnd,
              value: kept,
            },
          }
        : {}),
    }
  }
  const before = point.offset === 0 && wire.text.length > 0
  return {
    ...place,
    beforeRunId,
    position: before ? root.start : root.end,
    value: empty(before ? texts[0] : texts.at(-1)),
  }
}

function insideTrackedChange(element: XmlElement) {
  for (let parent = element.parent; parent; parent = parent.parent)
    if (isTrackedChange(parent)) return true
  return false
}

function ancestors(element: XmlElement, root: XmlElement) {
  const found: XmlElement[] = []
  for (
    let parent = element.parent;
    parent && parent.start >= root.start;
    parent = parent.parent
  )
    found.push(parent)
  return found
}

/** Cuts outside whatever starts at an element, so no empty half is left. */
function cutBefore(
  texts: readonly XmlElement[],
  element: XmlElement,
  root: XmlElement,
) {
  const open = ancestors(element, root)
  let at = element.start
  while (open.length > 1) {
    const [parent] = open
    if (
      !parent ||
      texts.some(({ start }) => start > parent.start && start < at)
    )
      break
    at = parent.start
    open.shift()
  }
  return { at, open }
}

function propertiesOf(
  source: string,
  within: readonly XmlElement[],
  run: XmlElement,
) {
  const properties = within.find(
    (element) => element.parent === run && isWord(element, 'rPr'),
  )
  return properties ? source.slice(properties.start, properties.end) : ''
}

function typingProperties(
  source: string,
  within: readonly XmlElement[],
  beside: XmlElement | undefined,
  prefix: string,
) {
  return beside?.parent
    ? stripPropertyChange(
        propertiesOf(source, within, beside.parent),
        prefix.slice(0, -1),
        'rPr',
      ).replace(/<w:rStyle\b[^>]*w:val="Hyperlink"[^>]*\/>/u, '')
    : ''
}
