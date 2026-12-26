import type {
  DocumentChangeSubject,
  DocumentChangeWire,
  DocumentUndecidableChange,
} from '@scribo/contracts'

import type { TrackedChangeNode } from '../model'
import {
  attributeValue,
  elementRange,
  isWord,
  WORD_NAMESPACE,
  type XmlElement,
} from './xml-elements'

const MATH_NAMESPACE =
  'http://schemas.openxmlformats.org/officeDocument/2006/math'

const UNLISTED_CHANGES = new Map<string, DocumentUndecidableChange['reason']>([
  ['cellIns', 'table-cell'],
  ['cellDel', 'table-cell'],
  ['cellMerge', 'table-cell'],
  ['tblPrChange', 'table-formatting'],
  ['tblPrExChange', 'table-formatting'],
  ['tblGridChange', 'table-formatting'],
  ['trPrChange', 'table-formatting'],
  ['tcPrChange', 'table-formatting'],
  ['sectPrChange', 'section-formatting'],
  ['numberingChange', 'paragraph-numbering'],
  ['customXmlInsRangeStart', 'custom-xml'],
  ['customXmlDelRangeStart', 'custom-xml'],
  ['customXmlMoveFromRangeStart', 'custom-xml'],
  ['customXmlMoveToRangeStart', 'custom-xml'],
])

export function isOnParagraphMark(element: XmlElement) {
  return (
    !!element.parent &&
    isWord(element.parent, 'rPr') &&
    !!element.parent.parent &&
    isWord(element.parent.parent, 'pPr')
  )
}

export function changePlace(
  element: XmlElement,
): Pick<TrackedChangeNode, 'subject' | 'rowRange' | 'numberingRange'> {
  const { parent } = element
  const added = isWord(element, 'ins')
  const deleted = isWord(element, 'del')
  if (
    !parent ||
    isOnParagraphMark(element) ||
    !(
      added ||
      deleted ||
      isWord(element, 'moveFrom') ||
      isWord(element, 'moveTo')
    )
  )
    return {}
  if (
    (added || deleted) &&
    isWord(parent, 'trPr') &&
    parent.parent &&
    isWord(parent.parent, 'tr')
  )
    return { subject: 'table-row', rowRange: elementRange(parent.parent) }
  if (
    added &&
    isWord(parent, 'numPr') &&
    parent.parent &&
    isWord(parent.parent, 'pPr')
  )
    return {
      subject: 'paragraph-numbering',
      numberingRange: elementRange(parent),
    }
  if (
    parent.namespaceUri === MATH_NAMESPACE &&
    (parent.localName === 'r' || parent.localName === 'ctrlPr')
  )
    return { subject: 'equation' }
  return parent.localName.endsWith('Pr') ? { subject: 'properties' } : {}
}

export function hasUnsupportedPlace(change: TrackedChangeNode) {
  return change.subject === 'equation' || change.subject === 'properties'
}

export function unlistedChange(
  partName: string,
  element: XmlElement,
): DocumentUndecidableChange | undefined {
  const reason = isWord(element, element.localName)
    ? UNLISTED_CHANGES.get(element.localName)
    : undefined
  if (!reason) return undefined
  const ooxmlId = attributeValue(element, WORD_NAMESPACE, 'id')
  const author = attributeValue(element, WORD_NAMESPACE, 'author')
  const date = attributeValue(element, WORD_NAMESPACE, 'date')
  return {
    storyPartName: partName,
    elementName: element.localName,
    reason,
    ...(ooxmlId === undefined ? {} : { ooxmlId }),
    ...(author === undefined ? {} : { author }),
    ...(date === undefined ? {} : { date }),
  }
}

function details({ storyPartName, ooxmlId, author, date }: DocumentChangeWire) {
  return {
    storyPartName,
    ...(ooxmlId === undefined ? {} : { ooxmlId }),
    ...(author === undefined ? {} : { author }),
    ...(date === undefined ? {} : { date }),
  }
}

export function changeNotes(
  changes: readonly TrackedChangeNode[],
  unlisted: readonly DocumentUndecidableChange[],
) {
  const changeSubjects: DocumentChangeSubject[] = []
  const undecidableChanges: DocumentUndecidableChange[] = [...unlisted]
  for (const change of changes) {
    const { wire, subject, rowText } = change
    if (!subject) continue
    changeSubjects.push({
      changeId: wire.id,
      subject,
      ...(rowText ? { text: rowText } : {}),
    })
    if (hasUnsupportedPlace(change))
      undecidableChanges.push({
        changeId: wire.id,
        elementName: wire.elementName,
        reason: subject === 'equation' ? 'equation' : 'unsupported-place',
        ...details(wire),
      })
  }
  return {
    ...(changeSubjects.length > 0 ? { changeSubjects } : {}),
    ...(undecidableChanges.length > 0 ? { undecidableChanges } : {}),
  }
}
