import type { DocumentImportedComment } from '@scribo/contracts'

import { highestForeignCommentId } from '../comments-package-emit'
import {
  COMMENTS_EXTENDED_PART,
  ensureCommentsContentType,
  ensureCommentsExtendedPart,
  ensureCommentsPart,
  ensureCommentsRelationship,
  ensureContentTypeOverride,
  ensureDocumentRelationship,
  resolveCommentsPartName,
  resolveTypedPartName,
} from '../comments-package-parts'
import { extendedEntryXml } from '../comments-package-emit'
import { OoxmlError, type OoxmlDocument } from '../model'
import { requireEditablePart } from '../model-edit-overlay'
import { paragraphIdFrom } from '../paragraph-ids'
import { parseContentTypes } from '../parts/content-types'
import { createOpaquePart } from '../parts/opaque'
import {
  createXmlOverlay,
  escapeXmlAttribute,
  parseXmlElements,
  serialiseOverlay,
} from '../parts/overlay'
import { relationshipKind, resolveRelationshipTarget } from '../parts/rels'
import { attributeValue, isWord, WORD_NAMESPACE } from '../parts/xml-elements'
import { serialisePart } from '../serialise'
import {
  appendRelationship,
  ensureMediaContentType,
  insertRootChildXml,
  paragraphIdsInUse,
  relationshipsPartName,
} from '../structure-package'
import type { Marker, NoteKind, PartView } from './read'

const COMMENTS_EXTENDED_RELATIONSHIP =
  'http://schemas.microsoft.com/office/2011/relationships/commentsExtended'
const COMMENTS_EXTENDED_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml'
const CONTENT_TYPES_PART = '[Content_Types].xml'
const decoder = new TextDecoder()
const encoder = new TextEncoder()

/** The same comment in two documents, whatever number it has there. */
export function commentKey(comment: DocumentImportedComment) {
  return JSON.stringify([
    comment.author,
    comment.createdAt?.slice(0, 16) ?? null,
    comment.body,
  ])
}

export function numberingKey(document: OoxmlDocument, id: string) {
  const found = document.model.numbering.find(
    ({ numberingId }) => numberingId === id,
  )
  return found && JSON.stringify([found.levels, found.startOverride ?? null])
}

export function partNamed(document: OoxmlDocument, kind: string) {
  const relationship = document.model.relationships.find(
    ({ sourcePartName, type }) =>
      sourcePartName === 'word/document.xml' && relationshipKind(type) === kind,
  )
  return relationship && resolveRelationshipTarget(relationship)
}

const NOTE_KINDS: Record<string, NoteKind> = {
  footnoteReference: 'footnote',
  endnoteReference: 'endnote',
}
const STYLE_NAMES = new Set(['pStyle', 'rStyle', 'tblStyle'])
const START_TAG = /<w:(\w+)(?=[\s/>])[^>]*>/gu
const SECTION = /<w:sectPr\b(?:[^>]*\/>|[\s\S]*?<\/w:sectPr>)/gu

export type CarrierInput = {
  readonly base: OoxmlDocument
  readonly current: OoxmlDocument
  readonly draft: OoxmlDocument
  /** The note of the current version a note of the draft became, if any. */
  noteInCurrent(kind: NoteKind, draftId: string): string | undefined
}

/** Comments on words in a tracked addition come after the others. */
function commentsInOrder(document: OoxmlDocument) {
  const inAddition = new Set<string>()
  for (const { overlay } of document.sourceParts.values()) {
    if (!overlay?.source.includes('commentReference')) continue
    for (const element of parseXmlElements(overlay.source)) {
      if (!isWord(element, 'commentReference')) continue
      let parent = element.parent
      while (parent && !isWord(parent, 'ins')) parent = parent.parent
      const id = attributeValue(element, WORD_NAMESPACE, 'id')
      if (parent && id !== undefined) inAddition.add(id)
    }
  }
  const all = document.model.comments.flatMap((comment) =>
    comment.ooxmlId === null
      ? []
      : [
          {
            id: String(comment.ooxmlId),
            key: commentKey(comment),
            comment,
          },
        ],
  )
  return [
    ...all.filter(({ id }) => !inAddition.has(id)),
    ...all.filter(({ id }) => inAddition.has(id)),
  ]
}

/**
 * Brings XML from the draft into the current version. Notes, comments, lists,
 * styles, links and pictures are known by numbers that mean something else in
 * another document, so each is looked up, or copied over if it is new.
 */
export function createCarrier({
  base,
  current,
  draft,
  noteInCurrent,
}: CarrierInput) {
  const numbers = new Map<string, string>()
  const notes = new Map<string, string>()
  const relationships = new Map<string, string>()
  const copiedParts = new Map<string, string>()
  const bookmarks = new Map<string, string>()
  const seenPrefixes = new Map<string, Set<string>>()
  let sectionsLeftOut = 0

  const byKey = (document: OoxmlDocument) =>
    new Map(document.model.comments.map((item) => [commentKey(item), item]))
  const currentComments = byKey(current)
  const baseComments = byKey(base)
  const comments = new Map<string, string | null>()
  const added = new Map<string, DocumentImportedComment>()
  let nextComment = Math.max(
    -1,
    ...current.model.comments.map(({ ooxmlId }) => ooxmlId ?? -1),
  )
  // Word keeps the comments of a moved clause twice, once where it was and once
  // where it went. Those are paired first with first, and any left over is new.
  const copies = new Set<string>()
  const free = new Map<string, string[]>()
  for (const { id, key } of commentsInOrder(current)) {
    free.set(key, [...(free.get(key) ?? []), id])
  }
  for (const { id, key, comment } of commentsInOrder(draft)) {
    const known = free.get(key)?.shift()
    if (known !== undefined) comments.set(id, known)
    // It was taken out of the current version, so it stays out.
    else if (baseComments.has(key) && !currentComments.has(key)) {
      comments.set(id, null)
    } else {
      nextComment += 1
      comments.set(id, String(nextComment))
      added.set(id, comment)
      if (currentComments.has(key)) copies.add(id)
    }
  }
  let nextBookmark = 0
  for (const part of current.sourceParts.values()) {
    for (const [, id] of part.overlay?.source.matchAll(
      /<w:bookmarkStart\b[^>]*\bw:id="(\d+)"/gu,
    ) ?? []) {
      nextBookmark = Math.max(nextBookmark, Number(id))
    }
  }

  const usedComments = new Set<string>()
  const partFor = (name: string) => requireEditablePart(current, name)

  /** Declares the namespaces that XML from a part of the draft relies on. */
  function declareNamespaces(from: string, to: string) {
    if (seenPrefixes.get(to)?.has(from)) return
    seenPrefixes.set(to, (seenPrefixes.get(to) ?? new Set()).add(from))
    const rootTag = (source: string) => {
      const root = parseXmlElements(source)[0]!
      return source.slice(root.start, root.startTagEnd)
    }
    const theirs = rootTag(requireEditablePart(draft, from).overlay.source)
    const part = partFor(to)
    const root = parseXmlElements(part.overlay.source)[0]!
    const pending = part.overlay.replacements.get('combine:root')
    const ours =
      pending?.value ?? part.overlay.source.slice(root.start, root.startTagEnd)
    const declared = (tag: string) =>
      new Map(
        [...tag.matchAll(/\sxmlns:([\w.-]+)="([^"]*)"/gu)].map(
          ([, prefix, uri]) => [prefix!, uri!],
        ),
      )
    const known = declared(ours)
    let addition = ''
    for (const [prefix, uri] of declared(theirs)) {
      if (!known.has(prefix)) addition += ` xmlns:${prefix}="${uri}"`
      else if (known.get(prefix) !== uri) {
        throw new OoxmlError('model-node-not-editable')
      }
    }
    if (addition === '') return
    const ignorable = (tag: string) =>
      (/\smc:Ignorable="([^"]*)"/u.exec(tag)?.[1] ?? '')
        .split(/\s+/u)
        .filter(Boolean)
    const ignored = [...new Set([...ignorable(ours), ...ignorable(theirs)])]
    const value = `${ours.replace(/\smc:Ignorable="[^"]*"/u, '').replace(/\s*(\/?)>$/u, `${addition}${ignored.length > 0 ? ` mc:Ignorable="${ignored.join(' ')}"` : ''}$1>`)}`
    part.overlay.replacements.set('combine:root', {
      start: root.start,
      end: root.startTagEnd,
      value,
    })
    part.dirty = true
  }

  function carryNumber(id: string): string {
    const known = numbers.get(id)
    if (known !== undefined) return known
    const key = numberingKey(draft, id)
    if (key === undefined || numberingKey(current, id) === key) return id
    const same = current.model.numbering.find(
      ({ numberingId }) => numberingKey(current, numberingId) === key,
    )?.numberingId
    const result = same ?? copyNumbering(id)
    numbers.set(id, result)
    return result
  }

  function ensurePart(kind: string, empty: (root: string) => string) {
    const existing = partNamed(current, kind)
    if (existing) return existing
    const theirs = partNamed(draft, kind)
    if (!theirs) throw new OoxmlError('invalid-package')
    const source = decoder.decode(serialisePart(draft.sourceParts.get(theirs)!))
    const root = parseXmlElements(source)[0]!
    const xml = empty(source.slice(0, root.startTagEnd).replace(/\/>$/u, '>'))
    const part = createOpaquePart(
      theirs,
      'xml',
      encoder.encode(`${xml}</${root.qualifiedName}>`),
    )
    part.overlay = createXmlOverlay(`${xml}</${root.qualifiedName}>`)
    current.sourceParts.set(theirs, part)
    const relationship = draft.model.relationships.find(
      (item) =>
        item.sourcePartName === 'word/document.xml' &&
        relationshipKind(item.type) === kind,
    )!
    appendRelationship(current, 'word/document.xml', {
      type: relationship.type,
      target: relationship.target,
    })
    const type = contentType(draft, theirs)
    if (type) ensureContentTypeOverride(current, theirs, type)
    return theirs
  }

  function copyNumbering(id: string) {
    const theirs = partNamed(draft, 'numbering')
    if (!theirs) return id
    const { source } = requireEditablePart(draft, theirs).overlay
    const elements = parseXmlElements(source)
    const instance = elements.find(
      (element) =>
        isWord(element, 'num') &&
        attributeValue(element, WORD_NAMESPACE, 'numId') === id,
    )
    const abstractId = draft.model.numbering.find(
      ({ numberingId }) => numberingId === id,
    )?.abstractNumberingId
    const abstract = elements.find(
      (element) =>
        isWord(element, 'abstractNum') &&
        attributeValue(element, WORD_NAMESPACE, 'abstractNumId') === abstractId,
    )
    if (!instance || !abstract) return id
    const name = ensurePart('numbering', (root) => root)
    const part = partFor(name)
    declareNamespaces(theirs, name)
    const ours = serialiseOverlay(part.overlay)
    const highest = (pattern: RegExp) =>
      Math.max(
        0,
        ...[...ours.matchAll(pattern)].map(([, value]) => Number(value)),
      )
    const newAbstract = String(
      highest(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"/gu) + 1,
    )
    const newId = String(highest(/<w:num\b[^>]*w:numId="(\d+)"/gu) + 1)
    const abstractXml = carryIds(
      source
        .slice(abstract.start, abstract.end)
        .replace(/<w:nsid\b[^>]*\/>/u, ''),
      theirs,
      name,
    ).replace(/w:abstractNumId="\d+"/u, `w:abstractNumId="${newAbstract}"`)
    const instanceXml = source
      .slice(instance.start, instance.end)
      .replace(/w:numId="\d+"/u, `w:numId="${newId}"`)
      .replace(
        /(<w:abstractNumId\b[^>]*w:val=")\d+"/u,
        (_, before: string) => `${before}${newAbstract}"`,
      )
    // Word wants every abstract list before the lists made from them.
    const ourElements = parseXmlElements(part.overlay.source)
    const root = ourElements[0]!
    if (root.selfClosing) throw new OoxmlError('model-node-not-editable')
    const firstOf = (names: readonly string[]) =>
      ourElements.find(
        (element) =>
          element.parent === root &&
          names.some((item) => isWord(element, item)),
      )?.start ?? root.endTagStart
    for (const [key, start, value] of [
      [
        `combine:1:${newAbstract}`,
        firstOf(['num', 'numIdMacAtCleanup']),
        abstractXml,
      ],
      [`combine:2:${newId}`, firstOf(['numIdMacAtCleanup']), instanceXml],
    ] as const) {
      const inPlace = [...part.overlay.replacements].find(
        ([other, at]) =>
          other.startsWith(key.slice(0, 'combine:1'.length)) &&
          at.start === start,
      )
      part.overlay.replacements.set(inPlace?.[0] ?? key, {
        start,
        end: start,
        value: `${inPlace?.[1].value ?? ''}${value}`,
      })
    }
    part.dirty = true
    return newId
  }

  const copiedStyles = new Set<string>()
  function carryStyle(id: string) {
    if (copiedStyles.has(id)) return
    if (current.model.styles.some(({ styleId }) => styleId === id)) return
    const style = draft.model.styles.find(({ styleId }) => styleId === id)
    const theirs = partNamed(draft, 'styles')
    if (!style || !theirs) return
    copiedStyles.add(id)
    const name = ensurePart('styles', (root) => root)
    declareNamespaces(theirs, name)
    for (const [, other] of style.sourceFragment.matchAll(
      /<w:(?:basedOn|link|next)\b[^>]*w:val="([^"]*)"/gu,
    )) {
      if (other) carryStyle(other)
    }
    const part = partFor(name)
    insertRootChildXml(
      part.overlay,
      'styles',
      carryIds(style.sourceFragment, theirs, name).replace(
        /(<w:style\b[^>]*?)\sw:default="[^"]*"/u,
        '$1',
      ),
      `combine:style:${id}`,
    )
    part.dirty = true
  }

  function contentType(document: OoxmlDocument, partName: string) {
    const types = parseContentTypes(
      serialiseOverlay(
        requireEditablePart(document, CONTENT_TYPES_PART).overlay,
      ),
    )
    return (
      types.overrides.get(partName) ??
      types.defaults.get(
        partName.slice(partName.lastIndexOf('.') + 1).toLowerCase(),
      )
    )
  }

  /** Copies a part and those it refers to, unless there is one just like it. */
  function copyPart(theirs: string): string {
    const known = copiedParts.get(theirs)
    if (known !== undefined) return known
    const part = draft.sourceParts.get(theirs)
    if (!part) throw new OoxmlError('invalid-package')
    const payload = serialisePart(part)
    const own = draft.model.relationships.filter(
      ({ sourcePartName }) => sourcePartName === theirs,
    )
    if (own.length === 0) {
      for (const [name, other] of current.sourceParts) {
        const bytes = other.originalPayload
        if (
          !other.dirty &&
          bytes.byteLength === payload.byteLength &&
          bytes.every((byte, index) => byte === payload[index]) &&
          contentType(current, name) === contentType(draft, theirs)
        ) {
          copiedParts.set(theirs, name)
          return name
        }
      }
    }
    const [, stem, extension] = /^(.*?)\d*(\.[^./]+)$/u.exec(theirs) ?? [
      '',
      theirs,
      '',
    ]
    let name = theirs
    for (let count = 1; current.sourceParts.has(name); count += 1) {
      name = `${stem!}${String(count)}${extension!}`
    }
    copiedParts.set(theirs, name)
    current.sourceParts.set(
      name,
      createOpaquePart(name, part.kind, new Uint8Array(payload)),
    )
    const type = contentType(draft, theirs)
    if (type) {
      if (part.kind === 'xml') ensureContentTypeOverride(current, name, type)
      else ensureMediaContentType(current, name, extension!.slice(1), type)
    }
    if (own.length > 0) {
      const entries = own.map((item) => {
        const target = resolveRelationshipTarget(item)
        const mode = item.targetMode ? ` TargetMode="${item.targetMode}"` : ''
        return `<Relationship Id="${escapeXmlAttribute(item.id)}" Type="${escapeXmlAttribute(item.type)}" Target="${escapeXmlAttribute(target ? `/${copyPart(target)}` : item.target)}"${mode}/>`
      })
      const file = relationshipsPartName(name)
      current.sourceParts.set(
        file,
        createOpaquePart(
          file,
          'xml',
          encoder.encode(
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.join('')}</Relationships>`,
          ),
        ),
      )
    }
    return name
  }

  function carryRelationship(id: string, from: string, to: string) {
    const key = `${from}\n${to}\n${id}`
    const known = relationships.get(key)
    if (known !== undefined) return known
    const theirs = draft.model.relationships.find(
      (item) => item.id === id && item.sourcePartName === from,
    )
    if (!theirs) return id
    const target = resolveRelationshipTarget(theirs)
    const name = target === undefined ? undefined : copyPart(target)
    const same = current.model.relationships.find(
      (item) =>
        item.sourcePartName === to &&
        item.type === theirs.type &&
        (name === undefined
          ? item.targetMode === theirs.targetMode &&
            item.target === theirs.target
          : resolveRelationshipTarget(item) === name),
    )
    const result =
      same?.id ??
      appendRelationship(current, to, {
        type: theirs.type,
        target: name === undefined ? theirs.target : `/${name}`,
        ...(name === undefined ? { targetMode: 'External' as const } : {}),
      }).id
    relationships.set(key, result)
    return result
  }

  function carryNote(kind: NoteKind, id: string): string {
    const known = noteInCurrent(kind, id) ?? notes.get(`${kind}:${id}`)
    if (known !== undefined) return known
    const theirs = partNamed(draft, `${kind}s`)
    if (!theirs) throw new OoxmlError('invalid-package')
    const { source } = requireEditablePart(draft, theirs).overlay
    const entries = parseXmlElements(source).filter((element) =>
      isWord(element, kind),
    )
    const note = entries.find(
      (element) => attributeValue(element, WORD_NAMESPACE, 'id') === id,
    )
    if (!note) throw new OoxmlError('invalid-package')
    const name = ensurePart(`${kind}s`, (root) =>
      entries
        .filter(
          (entry) =>
            attributeValue(entry, WORD_NAMESPACE, 'type') !== undefined,
        )
        .reduce((xml, { start, end }) => xml + source.slice(start, end), root),
    )
    const part = partFor(name)
    const newId = String(
      Math.max(
        0,
        ...[
          ...serialiseOverlay(part.overlay).matchAll(
            new RegExp(`<w:${kind}\\b[^>]*\\bw:id="(-?\\d+)"`, 'gu'),
          ),
        ].map(([, value]) => Number(value)),
      ) + 1,
    )
    notes.set(`${kind}:${id}`, newId)
    declareNamespaces(theirs, name)
    const xml = carryIds(source.slice(note.start, note.end), theirs, name)
    insertRootChildXml(
      part.overlay,
      `${kind}s`,
      xml.replace(/\bw:id="-?\d+"/u, `w:id="${newId}"`),
      `combine:note:${newId}`,
    )
    part.dirty = true
    return newId
  }

  /** What the draft says of its comments, by the id of a paragraph in each. */
  function draftThreads() {
    const found = new Map<string, { parent?: string; done: boolean }>()
    const name = resolveTypedPartName(
      draft,
      'commentsExtended',
      COMMENTS_EXTENDED_PART,
    )
    const part = draft.sourceParts.get(name)
    if (!part) return found
    for (const [tag] of decoder
      .decode(serialisePart(part))
      .matchAll(/<w15:commentEx\b[^>]*>/gu)) {
      const value = (attribute: string) =>
        new RegExp(`\\sw15:${attribute}="([^"]*)"`, 'u').exec(tag)?.[1]
      const id = value('paraId')
      const parent = value('paraIdParent')
      if (id === undefined) continue
      found.set(id, {
        ...(parent === undefined ? {} : { parent }),
        done: value('done') === '1' || value('done') === 'true',
      })
    }
    return found
  }

  /** The comment in the draft that has this paragraph. */
  function ownerOf(paraId: string) {
    const theirs = partNamed(draft, 'comments')
    if (!theirs) return undefined
    const { source } = requireEditablePart(draft, theirs).overlay
    const xml = source.slice(0, source.indexOf(`"${paraId}"`))
    const id = [...xml.matchAll(/<w:comment\b[^>]*\bw:id="(\d+)"/gu)].at(
      -1,
    )?.[1]
    return id === undefined ? undefined : `ooxml-${id}`
  }

  function carryIds(xml: string, from: string, to: string): string {
    const withoutSections = xml.replace(SECTION, () => {
      sectionsLeftOut += 1
      return ''
    })
    const renamed = withoutSections.replace(
      START_TAG,
      (tag: string, name: string) => {
        const value = /\sw:val="([^"]*)"/u.exec(tag)?.[1]
        const id = /\sw:id="([^"]*)"/u.exec(tag)?.[1]
        const withId = (next: string) =>
          tag.replace(
            /(\sw:id=")[^"]*"/u,
            (_, before: string) => `${before}${next}"`,
          )
        if (name === 'numId' && value !== undefined && value !== '0') {
          return tag.replace(
            /(\sw:val=")[^"]*"/u,
            (_, before: string) => `${before}${carryNumber(value)}"`,
          )
        }
        if (STYLE_NAMES.has(name) && value !== undefined) carryStyle(value)
        const note = NOTE_KINDS[name]
        if (note && id !== undefined) return withId(carryNote(note, id))
        if (
          (name === 'commentRangeStart' ||
            name === 'commentRangeEnd' ||
            name === 'commentReference') &&
          id !== undefined
        ) {
          const known = comments.get(id)
          if (known === undefined || known === null) return ''
          if (added.has(id)) usedComments.add(id)
          return withId(known)
        }
        if (
          (name === 'bookmarkStart' || name === 'bookmarkEnd') &&
          id !== undefined
        ) {
          const key = `${from}\n${id}`
          let next = bookmarks.get(key)
          if (next === undefined) {
            nextBookmark += 1
            next = String(nextBookmark)
            bookmarks.set(key, next)
          }
          return withId(next)
        }
        return tag
      },
    )
    return renamed.replace(
      /(\sr:\w+=")([^"]+)"/gu,
      (_, before: string, id: string) =>
        `${before}${escapeXmlAttribute(carryRelationship(id, from, to))}"`,
    )
  }

  return {
    /** For XML of a part of the draft that is to go in `to`. */
    into(to: string) {
      return (view: PartView, xml: string) => {
        if (view.document !== draft) return xml
        declareNamespaces(view.partName, to)
        return carryIds(xml, view.partName, to)
      }
    },

    isNewComment(id: string) {
      return added.has(id)
    },

    /** What to bring over with words that are in both: only what is new. */
    newMarkers(markers: readonly Marker[], currentNames: ReadonlySet<string>) {
      const names = new Set(
        markers.flatMap(({ kind, id, name }) =>
          kind === 'bookmarkStart' &&
          name !== undefined &&
          name !== '_GoBack' &&
          !currentNames.has(name)
            ? [id]
            : [],
        ),
      )
      return markers.filter(({ kind, id }) =>
        kind.startsWith('comment')
          ? added.has(id) && !copies.has(id)
          : kind.startsWith('bookmark') && names.has(id),
      )
    },

    /** Adds the comments whose marks were brought over. */
    finish() {
      const theirs = partNamed(draft, 'comments')
      let count = 0
      if (theirs && usedComments.size > 0) {
        const { source } = requireEditablePart(draft, theirs).overlay
        const elements = parseXmlElements(source)
        const name = resolveCommentsPartName(current)
        ensureCommentsPart(current, name)
        const part = partFor(name)
        ensureCommentsRelationship(current, name)
        ensureCommentsContentType(current, name)
        declareNamespaces(theirs, name)
        // Read before any is added, to be sure no number is used twice.
        if (highestForeignCommentId(part) > nextComment) {
          throw new OoxmlError('comment-export-failed')
        }
        const used = paragraphIdsInUse(current)
        const paragraphs = new Map<string, string>()
        const freeId = (id: string) => {
          let next = id.toUpperCase()
          for (let tries = 0; used.has(next); tries += 1) {
            next = paragraphIdFrom('comment', id, tries)
          }
          used.add(next)
          paragraphs.set(id, next)
          return next
        }
        for (const id of usedComments) {
          const element = elements.find(
            (item) =>
              isWord(item, 'comment') &&
              attributeValue(item, WORD_NAMESPACE, 'id') === id,
          )
          if (!element) continue
          const xml = carryIds(
            source.slice(element.start, element.end),
            theirs,
            name,
          )
            .replace(
              /(\sw:id=")[^"]*"/u,
              (_, before: string) => `${before}${comments.get(id)!}"`,
            )
            .replace(
              /(\sw14:paraId=")([^"]*)"/gu,
              (_, before: string, old: string) => `${before}${freeId(old)}"`,
            )
          insertRootChildXml(
            part.overlay,
            'comments',
            xml,
            `combine:comment:${id}`,
          )
          part.dirty = true
          if (!copies.has(id)) count += 1
        }
        // A comment is known here by the id of one of its paragraphs.
        const threads = draftThreads()
        const entries = [...paragraphs].flatMap(([id, paraId]) => {
          const thread = threads.get(id)
          if (!thread) return []
          const parent = draft.model.comments.find((item) =>
            thread.parent === undefined
              ? false
              : item.id === ownerOf(thread.parent),
          )
          const parentParaId =
            thread.parent === undefined
              ? undefined
              : (paragraphs.get(thread.parent) ??
                (parent && currentComments.get(commentKey(parent))?.paraId))
          return [
            extendedEntryXml({
              paraId,
              ...(parentParaId ? { parentParaId } : {}),
              done: thread.done,
            }),
          ]
        })
        if (entries.length > 0) {
          const extended = resolveTypedPartName(
            current,
            'commentsExtended',
            COMMENTS_EXTENDED_PART,
          )
          ensureCommentsExtendedPart(current, extended)
          const extendedPart = partFor(extended)
          ensureDocumentRelationship(
            current,
            extended,
            COMMENTS_EXTENDED_RELATIONSHIP,
          )
          ensureContentTypeOverride(
            current,
            extended,
            COMMENTS_EXTENDED_CONTENT_TYPE,
          )
          insertRootChildXml(
            extendedPart.overlay,
            'commentsEx',
            entries.join(''),
            'combine:extended',
          )
          extendedPart.dirty = true
        }
      }
      return { comments: count, sectionsLeftOut }
    },
  }
}

export type Carrier = ReturnType<typeof createCarrier>
