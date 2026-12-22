import { OoxmlError, type OoxmlDocument } from '../model'
import { requireEditablePart } from '../model-edit-overlay'
import { parseXmlElements } from '../parts/overlay'
import {
  attributeValue,
  childrenByParent,
  isWord,
  WORD_NAMESPACE,
  type XmlElement,
} from '../parts/xml-elements'
import { resolveRelationshipTarget } from '../parts/rels'
import { xmlInnerText } from '../xml-lexemes'

const RELATIONSHIP_ATTRIBUTES =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const WORD_2010 = 'http://schemas.microsoft.com/office/word/2010/wordml'

/** One of the three documents being combined, as seen from one of its parts. */
export type PartView = {
  readonly document: OoxmlDocument
  readonly partName: string
  readonly source: string
  readonly elements: readonly XmlElement[]
  readonly children: ReadonlyMap<XmlElement, readonly XmlElement[]>
  readonly names: Names
}

/** What an id in one document stands for, said the same way for all three. */
export type Names = {
  number(id: string): string
  note(kind: NoteKind, id: string): string
  noteText(kind: NoteKind, id: string): string
}

export type NoteKind = 'footnote' | 'endnote'

export type NodeKind = 'paragraph' | 'table' | 'row' | 'opaque'

/** A paragraph, table, table row, or something only taken or left whole. */
export type Node = {
  readonly kind: NodeKind
  readonly view: PartView
  readonly start: number
  readonly end: number
  readonly element: XmlElement
  /** The words with every tracked change accepted. */
  readonly text: string
  /** The words as they were before any tracked change. */
  readonly original: string
  readonly sourceId?: string
  /** Contents and similar lists, which are made from the rest. */
  readonly generated: boolean
}

export function viewPart(
  document: OoxmlDocument,
  partName: string,
  names: Names,
): PartView {
  const { overlay } = requireEditablePart(document, partName)
  const elements = parseXmlElements(overlay.source)
  if (elements[0]?.qualifiedName.startsWith('w:') !== true) {
    throw new OoxmlError('model-node-not-editable')
  }
  return {
    document,
    partName,
    source: overlay.source,
    elements,
    children: childrenByParent(elements),
    names,
  }
}

export function childrenOf(view: PartView, element: XmlElement) {
  return view.children.get(element) ?? []
}

export function childNamed(
  view: PartView,
  element: XmlElement,
  localName: string,
) {
  return childrenOf(view, element).find((child) => isWord(child, localName))
}

const xmlOf = (view: PartView, { start, end }: XmlElement) =>
  view.source.slice(start, end)

const REVISIONS: ReadonlySet<string> = new Set(['ins', 'del'])

function walk(
  view: PartView,
  element: XmlElement,
  visit: (element: XmlElement) => boolean | void,
) {
  if (visit(element) === false) return
  for (const child of childrenOf(view, element)) walk(view, child, visit)
}

/** The words with tracked changes accepted, or as they were before them. */
function readText(
  view: PartView,
  element: XmlElement,
  without: 'del' | 'ins' = 'del',
): string {
  let text = ''
  walk(view, element, (item) => {
    if (isWord(item, without) || isWord(item, 'pPr') || isWord(item, 'rPr')) {
      return false
    }
    if (isWord(item, 'p') && text !== '' && !text.endsWith('\n')) text += '\n'
    if (isWord(item, 't') || isWord(item, 'delText')) {
      text += xmlInnerText(view.source, item.startTagEnd, item.endTagStart)
    } else if (isWord(item, 'tab')) text += '\t'
    else if (isWord(item, 'br') || isWord(item, 'cr')) text += '\n'
    else if (isWord(item, 'noBreakHyphen')) text += '\u2011'
    return true
  })
  return text
}

function fieldDepthChange(view: PartView, element: XmlElement) {
  let change = 0
  walk(view, element, (item) => {
    if (!isWord(item, 'fldChar')) return
    const type = attributeValue(item, WORD_NAMESPACE, 'fldCharType')
    if (type === 'begin') change += 1
    else if (type === 'end') change -= 1
  })
  return change
}

const LIST_FIELD = /^\s*(?:TOC|TOA|INDEX)\b/iu

function isGenerated(view: PartView, elements: readonly XmlElement[]) {
  let generated = false
  for (const element of elements) {
    walk(view, element, (item) => {
      if (
        isWord(item, 'instrText') &&
        LIST_FIELD.test(
          xmlInnerText(view.source, item.startTagEnd, item.endTagStart),
        )
      ) {
        generated = true
      }
    })
  }
  return generated
}

const KINDS = new Map<string, NodeKind>([
  ['p', 'paragraph'],
  ['tbl', 'table'],
  ['tr', 'row'],
  ['sdt', 'opaque'],
  ['customXml', 'opaque'],
  ['altChunk', 'opaque'],
])

/** The paragraphs and tables directly inside something, or a table's rows. */
export function nodesIn(view: PartView, container: XmlElement): Node[] {
  const nodes: Node[] = []
  let open: { elements: XmlElement[]; depth: number } | undefined
  const push = (kind: NodeKind, elements: readonly XmlElement[]) => {
    const first = elements[0]!
    let sourceId: string | undefined
    walk(view, first, (item) => {
      sourceId ??= attributeValue(item, WORD_2010, 'paraId')
      return sourceId === undefined
    })
    nodes.push({
      kind,
      view,
      start: first.start,
      end: elements.at(-1)!.end,
      element: first,
      text: elements.map((element) => readText(view, element)).join('\n'),
      original: elements
        .map((element) => readText(view, element, 'ins'))
        .join('\n'),
      ...(sourceId === undefined ? {} : { sourceId }),
      generated: kind === 'opaque' && isGenerated(view, elements),
    })
  }
  for (const child of childrenOf(view, container)) {
    const kind =
      child.namespaceUri === WORD_NAMESPACE
        ? KINDS.get(child.localName)
        : undefined
    if (kind === undefined) continue
    const change = fieldDepthChange(view, child)
    // A field that runs over several paragraphs only makes sense whole.
    if (open) {
      open.elements.push(child)
      open.depth += change
      if (open.depth <= 0) {
        push('opaque', open.elements)
        open = undefined
      }
    } else if (change > 0) open = { elements: [child], depth: change }
    else push(kind, [child])
  }
  if (open) push('opaque', open.elements)
  return nodes
}

const IGNORED_PROPERTIES = new Set(['lang', 'noProof', 'sectPr'])
const IGNORED_ATTRIBUTES = /^(?:rsid\w*|paraId|textId)$/u

/** Who marked it and when is not a change to what it says, and Word numbers
 * these afresh when it saves. */
const REVISION_DETAILS = new Set(['id', 'author', 'date', 'dateUtc'])
const REVISION_NAMES =
  /^(?:ins|del|moveFrom|moveTo|cellIns|cellDel|cellMerge|\w+Change)$/u

/** The same for two elements Word would show the same way. */
export function meaning(view: PartView, element: XmlElement): string {
  const isRevision =
    isWord(element, element.localName) && REVISION_NAMES.test(element.localName)
  const attributes = element.attributes
    .filter(
      ({ localName }) =>
        !IGNORED_ATTRIBUTES.test(localName) &&
        !(isRevision && REVISION_DETAILS.has(localName)),
    )
    .map(({ namespaceUri, localName, value }) =>
      isWord(element, 'numId') && localName === 'val'
        ? `val=${view.names.number(value)}`
        : `${namespaceUri === WORD_NAMESPACE ? '' : namespaceUri}${localName}=${value}`,
    )
    .sort()
  const children = childrenOf(view, element)
    .filter((child) => !IGNORED_PROPERTIES.has(child.localName))
    .map((child) => meaning(view, child))
  return `<${element.localName} ${attributes.join(' ')}>${children.join('')}`
}

export type Property = {
  readonly xml: string
  readonly meaning: string
  readonly view: PartView
}
/** The children of a `pPr` or `rPr`, by name. */
export type Properties = ReadonlyMap<string, Property>

const NO_PROPERTIES: Properties = new Map()

export function propertiesIn(
  view: PartView,
  element: XmlElement | undefined,
): Properties {
  if (!element) return NO_PROPERTIES
  const found = new Map<string, Property>()
  for (const child of childrenOf(view, element)) {
    // The look of the paragraph mark is merged piece by piece as well.
    if (isWord(element, 'pPr') && isWord(child, 'rPr')) {
      for (const [name, property] of propertiesIn(view, child)) {
        found.set(`rPr/${name}`, property)
      }
      continue
    }
    found.set(child.qualifiedName.replace(/^w:/u, ''), {
      view,
      xml: xmlOf(view, child),
      meaning: IGNORED_PROPERTIES.has(child.localName)
        ? ''
        : meaning(view, child),
    })
  }
  return found
}

export type Wrapper = {
  readonly id: string
  readonly open: string
  readonly close: string
}

/** The smallest piece of a paragraph that is kept or replaced: a word, a gap,
 * a note, a picture, or a field. */
export type Atom = {
  /** The same for two pieces that say the same thing. */
  readonly key: string
  /** What it adds to the text once tracked changes are accepted. */
  readonly text: string
  readonly view: PartView
  readonly wrappers: readonly Wrapper[]
  readonly properties: Properties
  /** `t`, `delText`, or nothing if `xml` is to go in as it is. */
  readonly textElement?: string
  readonly value: string
  /** Not in a run of its own. */
  readonly bare: boolean
  readonly parts?: readonly Atom[]
}

/** Something that takes up no room, before the piece at `at`. */
export type Marker = {
  readonly kind:
    | 'commentRangeStart'
    | 'commentRangeEnd'
    | 'commentReference'
    | 'bookmarkStart'
    | 'bookmarkEnd'
    | 'permStart'
    | 'permEnd'
  readonly id: string
  readonly at: number
  readonly xml: string
  readonly name?: string
}

export type Paragraph = {
  readonly properties: Properties
  readonly atoms: readonly Atom[]
  readonly markers: readonly Marker[]
}

const TOKENS =
  /\p{N}+(?:[.,]\p{N}+)*|[\p{L}\p{N}\p{M}_]+(?:['\u2019][\p{L}\p{M}]+)*|\s+|./gsu
const WRAPPERS = new Set(['ins', 'del', 'hyperlink', 'smartTag'])
const SKIPPED = new Set(['proofErr', 'lastRenderedPageBreak'])
/** Fields Word works out again by itself, so a new result is not an edit. */
const VOLATILE_FIELD =
  /^\s*(?:REF|PAGEREF|NOTEREF|PAGE|NUMPAGES|SECTIONPAGES|SECTION|SEQ|STYLEREF|TOC|TOA|DATE|TIME|SAVEDATE|PRINTDATE|FILENAME)\b/iu

const MARKERS = new Set([
  'commentRangeStart',
  'commentRangeEnd',
  'commentReference',
  'bookmarkStart',
  'bookmarkEnd',
  'permStart',
  'permEnd',
])

function fieldKey(instruction: string, result: string) {
  const code = instruction.replace(/\s+/gu, ' ').trim()
  return `field:${code}${VOLATILE_FIELD.test(code) ? '' : `:${result}`}`
}

/** What a picture or other object shows, whatever Word calls its parts. */
function objectKey(view: PartView, element: XmlElement) {
  const found: string[] = []
  walk(view, element, (item) => {
    if (item.localName === 'Fallback') return false
    if (item.localName === 'extent') {
      found.push(
        `${String(attributeValue(item, '', 'cx'))}x${String(attributeValue(item, '', 'cy'))}`,
      )
    }
    for (const attribute of item.attributes) {
      if (attribute.namespaceUri !== RELATIONSHIP_ATTRIBUTES) continue
      const relationship = view.document.model.relationships.find(
        ({ id, sourcePartName }) =>
          id === attribute.value && sourcePartName === view.partName,
      )
      const target = relationship && resolveRelationshipTarget(relationship)
      const part = target ? view.document.sourceParts.get(target) : undefined
      found.push(
        part
          ? `${String(part.originalPayload.byteLength)}:${String(checksum(part.originalPayload))}`
          : (relationship?.target ?? ''),
      )
    }
    return true
  })
  return `${element.localName}:${found.join()}:${readText(view, element)}`
}

function checksum(bytes: Uint8Array) {
  let sum = 0x811c9dc5
  for (const byte of bytes) sum = Math.imul(sum ^ byte, 0x01000193)
  return sum >>> 0
}

export function readParagraph(node: Node): Paragraph {
  const { view, element: paragraph } = node
  const atoms: Atom[] = []
  const markers: Marker[] = []
  let field: { depth: number; code: string; parts: Atom[] } | undefined

  const add = (atom: Atom) => {
    if (field) field.parts.push(atom)
    else atoms.push(atom)
  }
  const mark = (element: XmlElement) => {
    const id = attributeValue(element, WORD_NAMESPACE, 'id')
    if (id === undefined) return
    const name = attributeValue(element, WORD_NAMESPACE, 'name')
    markers.push({
      kind: element.localName as Marker['kind'],
      id,
      at: atoms.length,
      xml: xmlOf(view, element),
      ...(name === undefined ? {} : { name }),
    })
  }

  const readRun = (
    run: XmlElement,
    wrappers: readonly Wrapper[],
    context: string,
    deleted: boolean,
  ) => {
    const properties = propertiesIn(view, childNamed(view, run, 'rPr'))
    const shared = { view, wrappers, properties, bare: false }
    for (const child of childrenOf(view, run)) {
      if (isWord(child, 'rPr') || SKIPPED.has(child.localName)) continue
      if (MARKERS.has(child.localName)) {
        mark(child)
        continue
      }
      const xml = xmlOf(view, child)
      const other = (key: string, text = '') =>
        add({
          ...shared,
          key: `${context}${key}`,
          text: deleted ? '' : text,
          value: xml,
        })
      if (isWord(child, 'fldChar')) {
        const type = attributeValue(child, WORD_NAMESPACE, 'fldCharType')
        if (type === 'begin') {
          if (field) field.depth += 1
          else field = { depth: 1, code: '', parts: [] }
        }
        other(`fldChar:${String(type)}`)
        if (type === 'end' && field) {
          field.depth -= 1
          if (field.depth === 0) {
            const { code, parts } = field
            field = undefined
            const text = parts.map((part) => part.text).join('')
            add({
              ...shared,
              wrappers: [],
              key: `${context}${fieldKey(code, text)}`,
              text,
              value: '',
              parts,
            })
          }
        }
        continue
      }
      if (isWord(child, 'instrText') || isWord(child, 'delInstrText')) {
        if (field?.depth === 1) {
          field.code += xmlInnerText(
            view.source,
            child.startTagEnd,
            child.endTagStart,
          )
        }
        other('instruction')
      } else if (isWord(child, 't') || isWord(child, 'delText')) {
        const value = xmlInnerText(
          view.source,
          child.startTagEnd,
          child.endTagStart,
        )
        for (const token of value.match(TOKENS) ?? []) {
          add({
            ...shared,
            key: `${context}${token}`,
            text: deleted ? '' : token,
            textElement: child.localName,
            value: token,
          })
        }
      } else if (isWord(child, 'tab')) other('\t', '\t')
      else if (isWord(child, 'cr')) other('break', '\n')
      else if (isWord(child, 'br')) {
        const type = attributeValue(child, WORD_NAMESPACE, 'type')
        other(type === undefined ? 'break' : `break:${type}`, '\n')
      } else if (isWord(child, 'noBreakHyphen')) other('\u2011', '\u2011')
      else if (
        isWord(child, 'footnoteReference') ||
        isWord(child, 'endnoteReference')
      ) {
        const kind = isWord(child, 'footnoteReference') ? 'footnote' : 'endnote'
        const id = attributeValue(child, WORD_NAMESPACE, 'id') ?? ''
        other(
          `${kind}:${view.names.note(kind, id)}`,
          ` [${view.names.noteText(kind, id)}]`,
        )
      } else if (
        ['drawing', 'pict', 'object', 'AlternateContent'].includes(
          child.localName,
        )
      ) {
        other(objectKey(view, child), '[picture]')
      } else other(meaning(view, child))
    }
  }

  const read = (
    container: XmlElement,
    wrappers: readonly Wrapper[],
    context: string,
    deleted: boolean,
  ) => {
    for (const child of childrenOf(view, container)) {
      if (isWord(child, 'pPr') || SKIPPED.has(child.localName)) continue
      if (isWord(child, 'r')) readRun(child, wrappers, context, deleted)
      else if (MARKERS.has(child.localName)) mark(child)
      else if (
        child.namespaceUri === WORD_NAMESPACE &&
        WRAPPERS.has(child.localName)
      ) {
        const wrapper = {
          id: `${view.partName}:${String(child.start)}`,
          open: view.source.slice(child.start, child.startTagEnd),
          close: view.source.slice(child.endTagStart, child.end),
        }
        const inner = REVISIONS.has(child.localName)
          ? `${context}${child.localName}|`
          : isWord(child, 'hyperlink')
            ? `${context}link:${linkTarget(view, child)}|`
            : context
        read(
          child,
          [...wrappers, wrapper],
          inner,
          deleted || isWord(child, 'del'),
        )
      } else {
        const text = readText(view, child)
        const code = isWord(child, 'fldSimple')
          ? attributeValue(child, WORD_NAMESPACE, 'instr')
          : undefined
        add({
          key: `${context}${code === undefined ? `${child.localName}:${text || meaning(view, child)}` : fieldKey(code, text)}`,
          text: deleted ? '' : text,
          view,
          wrappers,
          properties: NO_PROPERTIES,
          value: xmlOf(view, child),
          bare: true,
        })
      }
    }
  }
  read(paragraph, [], '', false)
  if (field) atoms.push(...field.parts)
  return {
    properties: propertiesIn(view, childNamed(view, paragraph, 'pPr')),
    atoms,
    markers,
  }
}

function linkTarget(view: PartView, element: XmlElement) {
  const id = attributeValue(element, RELATIONSHIP_ATTRIBUTES, 'id')
  const anchor = attributeValue(element, WORD_NAMESPACE, 'anchor') ?? ''
  const target = view.document.model.relationships.find(
    (relationship) =>
      relationship.id === id && relationship.sourcePartName === view.partName,
  )?.target
  return `${target ?? ''}#${anchor}`
}

const paragraphs = new WeakMap<Node, Paragraph>()

export function paragraphOf(node: Node): Paragraph {
  let paragraph = paragraphs.get(node)
  if (!paragraph) {
    paragraph = readParagraph(node)
    paragraphs.set(node, paragraph)
  }
  return paragraph
}

export function look(properties: Properties) {
  return [...properties]
    .flatMap(([name, property]) =>
      property.meaning === '' ? [] : [`${name}${property.meaning}`],
    )
    .sort()
    .join()
}

/** The number of columns in each row and the grid, to tell if they changed. */
export function columnsOf(node: Node) {
  const grid = childNamed(node.view, node.element, 'tblGrid')
  return grid ? childrenOf(node.view, grid).length : 0
}

/** What has to match for the cells of two rows to be combined one by one. */
export function rowShape(row: Node) {
  const { view } = row
  const state = childNamed(view, row.element, 'trPr')
  return JSON.stringify([
    ['ins', 'del'].filter((name) => state && childNamed(view, state, name)),
    cellsOf(row).map((cell) => {
      const properties = childNamed(view, cell, 'tcPr')
      return properties
        ? childrenOf(view, properties)
            .filter(({ localName }) =>
              ['gridSpan', 'vMerge', 'hMerge'].includes(localName),
            )
            .map((item) => meaning(view, item))
        : []
    }),
  ])
}

export function cellsOf(row: Node) {
  return childrenOf(row.view, row.element).filter((child) =>
    isWord(child, 'tc'),
  )
}

/** The same for two nodes with the same words, look and contents. */
export function nodeMeaning(node: Node): string {
  const known = meanings.get(node)
  if (known !== undefined) return known
  let value: string
  if (node.generated) value = 'generated'
  else if (node.kind === 'paragraph') {
    const { properties, atoms } = paragraphOf(node)
    value = JSON.stringify([
      look(properties),
      atoms.map((atom) => [atom.key, look(atom.properties)]),
    ])
  } else if (node.kind === 'table') {
    value = JSON.stringify([
      columnsOf(node),
      nodesIn(node.view, node.element).map(nodeMeaning),
    ])
  } else if (node.kind === 'row') {
    value = JSON.stringify([
      rowShape(node),
      cellsOf(node).map((cell) => nodesIn(node.view, cell).map(nodeMeaning)),
    ])
  } else value = node.text
  meanings.set(node, value)
  return value
}

const meanings = new WeakMap<Node, string>()
