import { insertRootChild } from '../comments-package-parts'
import { OoxmlError, type OoxmlDocument, type SourcePart } from '../model'
import { decodeXmlReferences } from '../xml-lexemes'
import {
  customPropertiesPart,
  DOC_PROPS_VT_NAMESPACE,
  markingsWriteError,
  storedCustomProperties,
} from './custom-properties'
import { ensureCustomPropertiesPart } from './custom-properties-write'
import {
  createXmlOverlay,
  serialiseOverlay,
  setOverlayReplacement,
} from './overlay'

const FILE_ID_PROPERTY = 'stet.fileId'
const CUSTOM_PROPERTY_FORMAT = '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}'
const FILE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u

function propertiesIn(part: SourcePart) {
  if (part.kind !== 'xml') throw markingsWriteError()
  const source = part.overlay
    ? serialiseOverlay(part.overlay)
    : new TextDecoder('utf-8', { fatal: true }).decode(part.originalPayload)
  return { source, ...storedCustomProperties(source, markingsWriteError) }
}

export function readFileId(document: OoxmlDocument): string | null {
  try {
    const part = customPropertiesPart(
      document.model.relationships,
      document.sourceParts,
    )
    if (!part) return null
    const { source, elements, properties } = propertiesIn(part)
    const found = properties.filter(({ name }) => name === FILE_ID_PROPERTY)
    if (found.length !== 1) return null
    const value = elements.find(
      (element) =>
        element.parent === found[0]!.element &&
        element.namespaceUri === DOC_PROPS_VT_NAMESPACE &&
        element.localName === 'lpwstr',
    )
    if (!value) return null
    const id = decodeXmlReferences(
      source.slice(value.startTagEnd, value.endTagStart),
    ).trim()
    return FILE_ID.test(id) ? id : null
  } catch {
    return null
  }
}

export function writeFileId(document: OoxmlDocument, fileId: string) {
  if (!FILE_ID.test(fileId)) throw new OoxmlError('invalid-document-edit')
  const part = ensureCustomPropertiesPart(document)
  const { source, root, properties } = propertiesIn(part)
  const overlay = createXmlOverlay(source)
  part.overlay = overlay
  let highest = 1
  for (const { name, pid, element } of properties) {
    highest = Math.max(highest, pid)
    if (name !== FILE_ID_PROPERTY) continue
    setOverlayReplacement(overlay, `file-id:drop:${element.start}`, {
      start: element.start,
      end: element.end,
      value: '',
    })
  }
  insertRootChild(
    part,
    overlay,
    'file-id:insert',
    root,
    `<property xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" fmtid="${CUSTOM_PROPERTY_FORMAT}" pid="${highest + 1}" name="${FILE_ID_PROPERTY}"><vt:lpwstr xmlns:vt="${DOC_PROPS_VT_NAMESPACE}">${fileId}</vt:lpwstr></property>`,
  )
}
