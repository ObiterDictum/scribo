import {
  EDITABLE_STORY_KINDS,
  type DocumentModelWire,
  type DocumentParagraphWire,
} from '@scribo/contracts'
import type { OoxmlDocument } from './model'
import {
  parseXmlElements,
  setOverlayReplacement,
  type XmlOverlay,
} from './parts/overlay'
import { requireEditablePart } from './model-edit-overlay'
import { editsBefore, paragraphIdFrom } from './paragraph-ids'

export const WORD_2010_NAMESPACE =
  'http://schemas.microsoft.com/office/word/2010/wordml'

const CANONICAL_PARA_ID = /^[0-9A-Fa-f]{8}$/u

export function canonicaliseParagraphIdentities(
  document: OoxmlDocument,
): Map<DocumentParagraphWire, string> {
  const used = collectExistingIds(document.model)
  const canonical = new Map<DocumentParagraphWire, string>()
  const seenInDocument = new Set<string>()
  const seenBefore = new Map<string, number>()
  /** Equal paragraphs are told apart by which of them comes first. */
  const nextId = (origin: string) => {
    for (;;) {
      const count = seenBefore.get(origin) ?? 0
      seenBefore.set(origin, count + 1)
      const value = paragraphIdFrom(origin, count)
      if (used.has(value)) continue
      used.add(value)
      return value
    }
  }
  /** What a paragraph in the file says, or the edits a new one came from. */
  const originOf = (partName: string, paragraph: DocumentParagraphWire) => {
    const anchor = document.paragraphAnchors.get(paragraph.id)
    const overlay = document.sourceParts.get(partName)?.overlay
    return anchor && overlay && anchor.partName === partName
      ? `${partName} ${overlay.source.slice(anchor.paragraphRange.start, anchor.paragraphRange.end)}`
      : `${partName} added ${editsBefore(document)}`
  }

  const namespaceParts = new Set<string>()
  for (const story of document.model.stories) {
    if (!EDITABLE_STORY_KINDS.has(story.kind)) continue
    for (const paragraph of story.paragraphs) {
      const existing = paragraph.sourceParaId
      const valid =
        existing !== undefined &&
        CANONICAL_PARA_ID.test(existing) &&
        existing !== '00000000' &&
        !seenInDocument.has(existing.toUpperCase())
      const value = valid
        ? existing.toUpperCase()
        : nextId(originOf(story.partName, paragraph))
      paragraph.sourceParaId = value
      seenInDocument.add(value)
      canonical.set(paragraph, `para-w14-${value}`)
      namespaceParts.add(story.partName)
    }
  }

  for (const partName of namespaceParts) {
    if (!document.sourceParts.has(partName)) continue
    const part = requireEditablePart(document, partName)
    ensureWord2010Namespace(part.overlay)
  }
  for (const story of document.model.stories) {
    if (!EDITABLE_STORY_KINDS.has(story.kind)) continue
    for (const paragraph of story.paragraphs) {
      const value = paragraph.sourceParaId
      if (!value) continue
      if (!document.sourceParts.has(story.partName)) continue
      const part = requireEditablePart(document, story.partName)
      const anchor = document.paragraphAnchors.get(paragraph.id)
      if (anchor && anchor.partName !== story.partName) continue
      if (anchor) {
        const tableReplacement = [...part.overlay.replacements.entries()].find(
          ([key, replacement]) =>
            key.startsWith('table-structure-') &&
            replacement.start <= anchor.paragraphRange.start &&
            replacement.end >= anchor.paragraphRange.end,
        )
        if (tableReplacement) {
          if (!tableReplacement[1].value.includes(`w14:paraId="${value}"`))
            throw new Error('table-paragraph-identity-missing')
          continue
        }
        const covering = coveringReplacement(
          part.overlay,
          anchor.paragraphRange,
        )
        if (covering) {
          setOverlayReplacement(part.overlay, covering.key, {
            ...covering.replacement,
            value: injectIntoOpeningTag(covering.replacement.value, value),
          })
          part.dirty = true
          continue
        }
        const startTag = part.overlay.source.slice(
          anchor.paragraphRange.start,
          anchor.paragraphRange.startTagEnd,
        )
        setOverlayReplacement(part.overlay, `${paragraph.id}:para-id`, {
          start: anchor.paragraphRange.start,
          end: anchor.paragraphRange.startTagEnd,
          value: injectAttribute(startTag, 'w14:paraId', value),
        })
        part.dirty = true
        continue
      }
      const key = `${paragraph.id}:insert`
      const replacement = part.overlay.replacements.get(key)
      if (!replacement) continue
      setOverlayReplacement(part.overlay, key, {
        ...replacement,
        value: injectIntoOpeningTag(replacement.value, value),
      })
      part.dirty = true
    }
  }
  return canonical
}

function collectExistingIds(model: DocumentModelWire) {
  const used = new Set<string>()
  for (const story of model.stories) {
    for (const paragraph of story.paragraphs) {
      const value = paragraph.sourceParaId
      if (value && CANONICAL_PARA_ID.test(value)) {
        used.add(value.toUpperCase())
      }
    }
  }
  return used
}

function injectIntoOpeningTag(fragment: string, value: string) {
  const match = fragment.match(/^<[^>]*>/u)
  if (!match) return fragment
  return `${injectAttribute(match[0], 'w14:paraId', value)}${fragment.slice(match[0].length)}`
}

function coveringReplacement(
  overlay: XmlOverlay,
  range: { start: number; startTagEnd: number },
) {
  for (const [key, replacement] of overlay.replacements) {
    if (
      replacement.start <= range.start &&
      replacement.end >= range.startTagEnd &&
      /^<w:p\b/u.test(replacement.value)
    ) {
      return { key, replacement }
    }
  }
  return undefined
}

function ensureWord2010Namespace(overlay: {
  source: string
  replacements: Map<string, { start: number; end: number; value: string }>
}) {
  const root = parseXmlElements(overlay.source).find(
    (element) => element.depth === 0,
  )
  if (!root) return
  const startTag = overlay.source.slice(root.start, root.startTagEnd)
  if (/xmlns:w14=/u.test(startTag)) return
  const declared = `xmlns:w14="${WORD_2010_NAMESPACE}"`
  const at = startTag.search(/[\s>]/u)
  if (at < 0) return
  const value = `${startTag.slice(0, at)} ${declared}${startTag.slice(at)}`
  setOverlayReplacement(overlay, 'lineage:w14-namespace', {
    start: root.start,
    end: root.startTagEnd,
    value,
  })
}

function injectAttribute(startTag: string, name: string, value: string) {
  const existing = new RegExp(`${name}="[^"]*"`, 'u')
  if (existing.test(startTag)) {
    return startTag.replace(existing, `${name}="${value}"`)
  }
  const closing = startTag.match(/\s*\/?>$/u)
  if (!closing) return `${startTag} ${name}="${value}">`
  const index = startTag.length - closing[0].length
  return `${startTag.slice(0, index)} ${name}="${value}"${closing[0]}`
}
