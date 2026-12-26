import { OoxmlError, type OoxmlDocument } from './model'
import {
  parseXmlElements,
  serialiseOverlay,
  type XmlOverlay,
} from './parts/overlay'
import {
  childrenByParent,
  isWord,
  nearestWordAncestor,
  type XmlElement,
} from './parts/xml-elements'

const STORIES = ['body', 'hdr', 'ftr', 'footnote', 'endnote', 'comment']

const isBlock = (element: XmlElement) =>
  ['p', 'tbl', 'sdt', 'customXml'].some((name) => isWord(element, name))

function structuralFaults(source: string) {
  const elements = parseXmlElements(source)
  const children = childrenByParent(elements)
  const holds = new Set<XmlElement>()
  for (const element of elements) {
    const holder = isWord(element, 'tr')
      ? nearestWordAncestor(element, 'tbl')
      : isWord(element, 'tc')
        ? nearestWordAncestor(element, 'tr')
        : undefined
    if (holder) holds.add(holder)
    if (!isWord(element, 'p')) continue
    for (let { parent } = element; parent; parent = parent.parent) {
      if (holds.has(parent)) break
      holds.add(parent)
      if (isWord(parent, 'tc')) break
    }
  }
  return elements.filter((element) => {
    if (isWord(element, 'tbl') || isWord(element, 'tr'))
      return !holds.has(element)
    if (isWord(element, 'tc'))
      return (
        !holds.has(element) ||
        (children.get(element) ?? [])
          .slice(-1)
          .some((last) => isWord(last, 'tbl'))
      )
    return (
      STORIES.some((name) => isWord(element, name)) &&
      !(children.get(element) ?? []).some((child) => isBlock(child))
    )
  }).length
}

function breaksStructure(
  overlay: XmlOverlay,
  before: XmlOverlay['replacements'],
) {
  try {
    const faults = structuralFaults(serialiseOverlay(overlay))
    return (
      faults > 0 &&
      faults >
        structuralFaults(serialiseOverlay({ ...overlay, replacements: before }))
    )
  } catch {
    return true
  }
}

export function applyWhole<Result>(
  document: OoxmlDocument,
  apply: () => Result,
): Result {
  const parts = [...document.sourceParts.values()].flatMap((part) =>
    part.overlay
      ? [
          {
            part,
            overlay: part.overlay,
            dirty: part.dirty,
            replacements: new Map(part.overlay.replacements),
          },
        ]
      : [],
  )
  const stories = document.model.stories.map((story) => ({
    story,
    paragraphs: [...story.paragraphs],
  }))
  const changes = [...document.trackedChanges.values()].map((change) => ({
    change,
    absorbed: change.absorbed,
    relocated: change.relocated,
    rowRemoved: change.rowRemoved,
    paragraphMarkRange: change.paragraphMarkRange,
    joinParagraphRange: change.joinParagraphRange,
  }))
  try {
    const result = apply()
    for (const { overlay, replacements } of parts)
      if (
        !sameReplacements(overlay.replacements, replacements) &&
        breaksStructure(overlay, replacements)
      )
        throw new OoxmlError('invalid-tracked-change-decision')
    return result
  } catch (error) {
    for (const { part, overlay, dirty, replacements } of parts) {
      overlay.replacements = replacements
      part.dirty = dirty
    }
    for (const { story, paragraphs } of stories) story.paragraphs = paragraphs
    for (const { change, ...flags } of changes) Object.assign(change, flags)
    throw error
  }
}

function sameReplacements(
  left: ReadonlyMap<string, unknown>,
  right: ReadonlyMap<string, unknown>,
) {
  return (
    left.size === right.size &&
    [...left].every(([key, value]) => right.get(key) === value)
  )
}
