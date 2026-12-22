import type { CommentEdit, DocumentComment } from '@scribo/contracts'

import { appendCommentsExtended } from './comments-package'
import {
  commentBodyXml,
  commentParaIds,
  highestForeignCommentId,
  paraIdAllocator,
  productCommentXml,
} from './comments-package-emit'
import {
  COMMENTS_EXTENDED_PART,
  commentExportError,
  commentsRoot,
  ensureCommentsPart,
  insertRootChild,
  resolveCommentsPartName,
  resolveTypedPartName,
  WORD_2010_NAMESPACE,
  WORD_2012_NAMESPACE,
} from './comments-package-parts'
import type { OoxmlDocument, SourcePart } from './model'
import {
  createXmlOverlay,
  escapeXmlAttribute,
  parseXmlElements,
  setOverlayReplacement,
  type XmlOverlay,
} from './parts/overlay'
import { resolveRelationshipTarget } from './parts/rels'
import {
  attributeValue,
  isWord,
  nearestWordAncestor,
  WORD_NAMESPACE,
  type XmlElement,
} from './parts/xml-elements'
import {
  cloneDocument,
  serialiseDocx,
  serialiseDocxWithComments,
} from './serialise'

const decoder = new TextDecoder('utf-8', { fatal: true })
const RANGE_MARKERS = ['commentRangeStart', 'commentRangeEnd'] as const

type XmlPart = { part: SourcePart; overlay: XmlOverlay; elements: XmlElement[] }

function xmlPart(document: OoxmlDocument, name: string): XmlPart | undefined {
  const part = document.sourceParts.get(name)
  if (!part || part.kind !== 'xml') return undefined
  part.overlay ??= createXmlOverlay(decoder.decode(part.originalPayload))
  const { overlay } = part
  return { part, overlay, elements: parseXmlElements(overlay.source) }
}

function replace(
  { part, overlay }: XmlPart,
  start: number,
  end: number,
  value: string,
) {
  setOverlayReplacement(overlay, `comment-edit:${start}:${end}`, {
    start,
    end,
    value,
  })
  part.dirty = true
}

/** The parts with text that a comment can be about. */
function storyParts(document: OoxmlDocument) {
  return document.model.stories
    .filter((story) => story.kind !== 'comments')
    .flatMap((story) => xmlPart(document, story.partName) ?? [])
}

const wordId = (element: XmlElement) =>
  Number(attributeValue(element, WORD_NAMESPACE, 'id') ?? Number.NaN)

function commentNumbered(document: OoxmlDocument, id: string) {
  const comment = document.model.comments.find((item) => item.id === id)
  if (!comment || comment.ooxmlId === null) throw commentExportError()
  return { ...comment, ooxmlId: comment.ooxmlId }
}

/** The comment that started the conversation this one is in. */
function threadOf(document: OoxmlDocument, id: string) {
  let comment = commentNumbered(document, id)
  const seen = new Set<string>()
  while (comment.parentId !== null && !seen.has(comment.id)) {
    seen.add(comment.id)
    comment = commentNumbered(document, comment.parentId)
  }
  return comment
}

function commentElement(comments: XmlPart, ooxmlId: number) {
  const element = comments.elements.find(
    (item) => isWord(item, 'comment') && wordId(item) === ooxmlId,
  )
  if (!element) throw commentExportError()
  return element
}

function commentParagraphs(comments: XmlPart, comment: XmlElement) {
  return comments.elements.filter(
    (item) => isWord(item, 'p') && item.parent === comment,
  )
}

const paraIdOf = (paragraph: XmlElement) =>
  attributeValue(paragraph, WORD_2010_NAMESPACE, 'paraId')

function extendedPart(document: OoxmlDocument) {
  return xmlPart(
    document,
    resolveTypedPartName(document, 'commentsExtended', COMMENTS_EXTENDED_PART),
  )
}

function extendedEntries(document: OoxmlDocument) {
  return (extendedPart(document)?.elements ?? []).filter(
    (item) =>
      item.namespaceUri === WORD_2012_NAMESPACE &&
      item.localName === 'commentEx',
  )
}

const entryParaId = (entry: XmlElement) =>
  attributeValue(entry, WORD_2012_NAMESPACE, 'paraId')

function paraIds(document: OoxmlDocument, comments: XmlPart) {
  const used = new Set(commentParaIds(comments.part))
  for (const story of document.model.stories) {
    for (const { sourceParaId } of story.paragraphs) {
      if (sourceParaId) used.add(sourceParaId.toUpperCase())
    }
  }
  return paraIdAllocator(used)
}

/** The id Word uses for a conversation, given to it if it has none. */
function threadParaId(
  document: OoxmlDocument,
  comments: XmlPart,
  ooxmlId: number,
  nextParaId: () => string,
) {
  const paragraphs = commentParagraphs(
    comments,
    commentElement(comments, ooxmlId),
  )
  const own = new Set(paragraphs.flatMap((item) => paraIdOf(item) ?? []))
  const entry = extendedEntries(document).find((item) =>
    own.has(entryParaId(item) ?? ''),
  )
  const listed = entry && entryParaId(entry)
  if (listed) return { paraId: listed, entry }
  const last = paragraphs.at(-1)
  if (!last) throw commentExportError()
  const existing = paraIdOf(last)
  if (existing) return { paraId: existing, entry: undefined }
  const paraId = nextParaId()
  const tag = comments.overlay.source.slice(last.start, last.startTagEnd)
  const namespace = /\sxmlns:w14=/u.test(tag)
    ? ''
    : ` xmlns:w14="${WORD_2010_NAMESPACE}"`
  replace(
    comments,
    last.start,
    last.startTagEnd,
    tag.replace(
      /\s*(\/?>)$/u,
      `${namespace} w14:paraId="${escapeXmlAttribute(paraId)}"$1`,
    ),
  )
  return { paraId, entry: undefined }
}

function commentsPart(document: OoxmlDocument): XmlPart {
  const name = resolveCommentsPartName(document)
  ensureCommentsPart(document, name)
  const comments = xmlPart(document, name)
  if (!comments) throw commentExportError()
  return comments
}

const REFERENCE = (id: number) =>
  `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${id}"/></w:r>`

/** Word only shows a reply that is marked in the text, as its comment is. */
function markReply(document: OoxmlDocument, threadId: number, id: number) {
  for (const story of storyParts(document)) {
    for (const element of story.elements) {
      const marker = RANGE_MARKERS.find((name) => isWord(element, name))
      const isReference = isWord(element, 'commentReference')
      if ((!marker && !isReference) || wordId(element) !== threadId) continue
      if (marker) {
        replace(story, element.end, element.end, `<w:${marker} w:id="${id}"/>`)
      } else {
        const run = nearestWordAncestor(element, 'r')
        if (!run) continue
        replace(story, run.end, run.end, REFERENCE(id))
      }
    }
  }
}

function reply(
  document: OoxmlDocument,
  edit: Extract<CommentEdit, { comment: 'reply' }>,
) {
  const thread = threadOf(document, edit.commentId)
  const comments = commentsPart(document)
  const nextParaId = paraIds(document, comments)
  const { paraId: parentParaId, entry } = threadParaId(
    document,
    comments,
    thread.ooxmlId,
    nextParaId,
  )
  const ooxmlId = highestForeignCommentId(comments.part) + 1
  const paraId = nextParaId()
  insertRootChild(
    comments.part,
    comments.overlay,
    'comment-edit:reply',
    commentsRoot(comments.overlay.source),
    productCommentXml({
      ooxmlId,
      author: edit.author,
      createdAt: edit.date,
      body: edit.body,
      paraId,
    }),
  )
  markReply(document, thread.ooxmlId, ooxmlId)
  appendCommentsExtended(document, [
    ...(entry ? [] : [{ paraId: parentParaId }]),
    { paraId, parentParaId },
  ])
}

/** The new words take the place of the old, in the paragraph Word knows. */
function reword(
  document: OoxmlDocument,
  edit: Extract<CommentEdit, { comment: 'edit' }>,
) {
  const { ooxmlId, bodyTruncated } = commentNumbered(document, edit.commentId)
  const comments = commentsPart(document)
  const paragraphs = commentParagraphs(
    comments,
    commentElement(comments, ooxmlId),
  )
  const first = paragraphs[0]
  const last = paragraphs.at(-1)
  if (!first || !last || bodyTruncated) throw commentExportError()
  const { source } = comments.overlay
  const listed = new Set(
    extendedEntries(document).flatMap((entry) => entryParaId(entry) ?? []),
  )
  const kept =
    paragraphs.find((item) => listed.has(paraIdOf(item) ?? '')) ?? last
  const properties = comments.elements.find(
    (item) => isWord(item, 'pPr') && item.parent === kept,
  )
  // Word shows the number of the comment here.
  const number = comments.elements.find(
    (item) =>
      isWord(item, 'annotationRef') &&
      paragraphs.some((paragraph) => item.parent?.parent === paragraph),
  )?.parent
  const written = (element: XmlElement | undefined) =>
    element ? source.slice(element.start, element.end) : ''
  replace(
    comments,
    first.start,
    last.end,
    `${source.slice(kept.start, kept.startTagEnd).replace(/\s*\/\s*>$/u, '>')}${written(properties)}${written(number)}<w:r>${commentBodyXml(edit.body)}</w:r></w:p>`,
  )
}

function resolve(
  document: OoxmlDocument,
  edit: Extract<CommentEdit, { comment: 'resolve' }>,
) {
  const thread = threadOf(document, edit.commentId)
  const comments = commentsPart(document)
  const { paraId, entry } = threadParaId(
    document,
    comments,
    thread.ooxmlId,
    paraIds(document, comments),
  )
  const extended = extendedPart(document)
  if (!entry || !extended) {
    appendCommentsExtended(document, [{ paraId, done: edit.resolved }])
    return
  }
  const done = entry.attributes.find(
    (item) =>
      item.namespaceUri === WORD_2012_NAMESPACE && item.localName === 'done',
  )
  const prefix = entry.qualifiedName.split(':')[0] ?? 'w15'
  const name = done?.qualifiedName ?? `${prefix}:done`
  const tag = extended.overlay.source.slice(entry.start, entry.startTagEnd)
  const bare = tag.replace(
    new RegExp(`\\s${name}\\s*=\\s*("|').*?\\1`, 'u'),
    '',
  )
  replace(
    extended,
    entry.start,
    entry.startTagEnd,
    bare.replace(/\s*(\/?>)$/u, ` ${name}="${edit.resolved ? 1 : 0}"$1`),
  )
}

function removeMarkers(document: OoxmlDocument, removed: ReadonlySet<number>) {
  for (const story of storyParts(document)) {
    for (const element of story.elements) {
      const isMarker = RANGE_MARKERS.some((name) => isWord(element, name))
      const isReference = isWord(element, 'commentReference')
      if ((!isMarker && !isReference) || !removed.has(wordId(element))) continue
      const run = isReference ? element.parent : undefined
      const alone =
        run &&
        isWord(run, 'r') &&
        story.elements.every(
          (item) =>
            item.parent !== run || item === element || isWord(item, 'rPr'),
        )
      const gone = run && alone ? run : element
      replace(story, gone.start, gone.end, '')
    }
  }
}

/** Word keeps more about each comment in parts that go by these ids. */
function removeEntries(document: OoxmlDocument, removed: ReadonlySet<string>) {
  const durable = new Set<string>()
  const named = (element: XmlElement, localName: string) =>
    element.attributes.find((item) => item.localName === localName)?.value
  const remove = (kind: string, matches: (entry: XmlElement) => boolean) => {
    for (const relationship of document.model.relationships) {
      if (!relationship.type.endsWith(`/${kind}`)) continue
      const name = resolveRelationshipTarget(relationship)
      const part = name ? xmlPart(document, name) : undefined
      for (const entry of part?.elements ?? []) {
        if (part && entry.depth === 1 && matches(entry))
          replace(part, entry.start, entry.end, '')
      }
    }
  }
  const byParaId = (entry: XmlElement) =>
    removed.has(named(entry, 'paraId') ?? '')
  remove('commentsExtended', byParaId)
  remove('commentsIds', (entry) => {
    if (!byParaId(entry)) return false
    const id = named(entry, 'durableId')
    if (id) durable.add(id)
    return true
  })
  remove('commentsExtensible', (entry) =>
    durable.has(named(entry, 'durableId') ?? ''),
  )
}

function remove(document: OoxmlDocument, commentId: string) {
  const target = commentNumbered(document, commentId)
  const ids = new Set([target.id])
  // Replies go with the comment they answer.
  for (let size = 0; size !== ids.size;) {
    size = ids.size
    for (const { id, parentId } of document.model.comments) {
      if (parentId !== null && ids.has(parentId)) ids.add(id)
    }
  }
  const comments = commentsPart(document)
  const removed = new Set<number>()
  const removedParaIds = new Set<string>()
  for (const id of ids) {
    const { ooxmlId } = commentNumbered(document, id)
    const element = commentElement(comments, ooxmlId)
    removed.add(ooxmlId)
    for (const paragraph of commentParagraphs(comments, element)) {
      const paraId = paraIdOf(paragraph)
      if (paraId) removedParaIds.add(paraId)
    }
    replace(comments, element.start, element.end, '')
  }
  removeMarkers(document, removed)
  removeEntries(document, removedParaIds)
}

function newComment(
  edit: Extract<CommentEdit, { comment: 'add' }>,
): DocumentComment {
  return {
    id: 'new',
    documentId: 'document',
    anchorVersionId: null,
    anchor: edit.anchor,
    body: edit.body,
    author: { id: 'author', name: edit.author },
    resolvedAt: null,
    resolvedBy: null,
    createdAt: edit.date,
    updatedAt: edit.date,
    replies: [],
    anchorResolved: true,
  }
}

/** Writes a document out with one change made to its comments. */
export async function serialiseDocxWithCommentEdit(
  document: OoxmlDocument,
  edit: CommentEdit,
) {
  if (edit.comment === 'add')
    return serialiseDocxWithComments(document, [newComment(edit)])
  const edited = cloneDocument(document)
  if (edit.comment === 'reply') reply(edited, edit)
  else if (edit.comment === 'edit') reword(edited, edit)
  else if (edit.comment === 'resolve') resolve(edited, edit)
  else remove(edited, edit.commentId)
  return serialiseDocx(edited)
}
