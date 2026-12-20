import { decodeXmlReferences } from '../xml-lexemes'

export const WORD_NAMESPACE =
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

export type ExpandedName = { namespaceUri: string; localName: string }
export type QualifiedAttribute = { qualifiedName: string; value: string }
export type XmlAttribute = ExpandedName & QualifiedAttribute
export type XmlElement = ExpandedName & {
  qualifiedName: string
  start: number
  startTagEnd: number
  endTagStart: number
  end: number
  depth: number
  selfClosing: boolean
  parent?: XmlElement
  attributes: XmlAttribute[]
  namespaces?: ReadonlyMap<string, string>
}

export function extendNamespaces(
  inherited: ReadonlyMap<string, string>,
  attributes: Iterable<QualifiedAttribute>,
) {
  let namespaces: Map<string, string> | undefined

  for (const attribute of attributes) {
    if (attribute.qualifiedName === 'xmlns') {
      namespaces ??= new Map(inherited)
      namespaces.set('', decodeXmlReferences(attribute.value))
    } else if (attribute.qualifiedName.startsWith('xmlns:')) {
      namespaces ??= new Map(inherited)
      namespaces.set(
        attribute.qualifiedName.slice('xmlns:'.length),
        decodeXmlReferences(attribute.value),
      )
    }
  }

  return namespaces ?? inherited
}

export function resolveName(
  qualifiedName: string,
  namespaces: ReadonlyMap<string, string>,
  useDefaultNamespace: boolean,
): ExpandedName {
  const parts = qualifiedName.split(':')
  if (parts.length > 2 || parts.some((part) => part.length === 0)) {
    throw new Error('Invalid XML qualified name')
  }

  if (parts.length === 1) {
    return {
      namespaceUri: useDefaultNamespace ? (namespaces.get('') ?? '') : '',
      localName: parts[0],
    }
  }

  const namespaceUri = namespaces.get(parts[0])
  if (namespaceUri === undefined) {
    throw new Error('Unbound XML namespace prefix')
  }
  return { namespaceUri, localName: parts[1] }
}

export function attributeValue(
  element: XmlElement,
  namespaceUri: string,
  localName: string,
) {
  return element.attributes.find(
    (attribute) =>
      attribute.namespaceUri === namespaceUri &&
      attribute.localName === localName,
  )?.value
}

export function isWord(element: XmlElement, localName: string) {
  return (
    element.namespaceUri === WORD_NAMESPACE && element.localName === localName
  )
}

export function isTextWrappingBreak(element: XmlElement) {
  if (isWord(element, 'cr')) return true
  if (!isWord(element, 'br')) return false
  const type = attributeValue(element, WORD_NAMESPACE, 'type')
  return type === undefined || type === 'textWrapping'
}

export function isDescendantOf(element: XmlElement, ancestor: XmlElement) {
  let parent = element.parent
  while (parent) {
    if (parent === ancestor) return true
    parent = parent.parent
  }
  return false
}

export function childrenByParent(elements: readonly XmlElement[]) {
  const index = new Map<XmlElement, XmlElement[]>()
  for (const element of elements) {
    const parent = element.parent
    if (parent === undefined) continue
    const siblings = index.get(parent)
    if (siblings) siblings.push(element)
    else index.set(parent, [element])
  }
  return index
}

export function elementRange(element: XmlElement) {
  return {
    start: element.start,
    startTagEnd: element.startTagEnd,
    endTagStart: element.endTagStart,
    end: element.end,
  }
}

export function nearestWordAncestor(element: XmlElement, localName: string) {
  let parent = element.parent
  while (parent) {
    if (isWord(parent, localName)) return parent
    parent = parent.parent
  }
  return undefined
}

export function childValue(
  elements: readonly XmlElement[],
  parent: XmlElement,
  name: string,
) {
  const child = elements.find(
    (element) => element.parent === parent && isWord(element, name),
  )
  return child ? attributeValue(child, WORD_NAMESPACE, 'val') : undefined
}

export function requiredAttribute(
  element: XmlElement,
  localName: string,
  subject: string,
) {
  const value = attributeValue(element, '', localName)
  if (!value) throw new Error(`${subject} is missing an attribute`)
  return value
}
