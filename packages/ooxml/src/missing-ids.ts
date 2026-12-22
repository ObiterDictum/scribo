import {
  ensureWord2010Namespace,
  injectAttribute,
  WORD_2010_NAMESPACE,
} from './document-identity'
import type { OoxmlDocument } from './model'
import { editsBefore, isParagraphId, paragraphIdFrom } from './paragraph-ids'
import { parseXmlElements, setOverlayReplacement } from './parts/overlay'
import { attributeValue, isWord } from './parts/xml-elements'
import { paragraphIdsInUse } from './structure-package'

const START_TAG = /<w:(?:p|tr)(?=[\s/>])[^>]*>/gu
const ID = /:paraId\s*=\s*["']([^"']*)["']/u

/**
 * Word gives every paragraph in a document a new id if one paragraph or table
 * row has none it can use. This fills in those that are missing: table rows,
 * and paragraphs the model leaves out. True if there were any.
 */
export function fillMissingIds(document: OoxmlDocument): boolean {
  let used: Set<string> | undefined
  const seen = new Map<string, number>()
  const idFrom = (origin: string) => {
    used ??= paragraphIdsInUse(document)
    for (;;) {
      const count = seen.get(origin) ?? 0
      seen.set(origin, count + 1)
      const id = paragraphIdFrom(origin, count)
      if (used.has(id)) continue
      used.add(id)
      return id
    }
  }
  const lacksId = (tag: string) => !isParagraphId(ID.exec(tag)?.[1])
  const anyLacksId = (xml: string) => (xml.match(START_TAG) ?? []).some(lacksId)

  let filled = false
  for (const story of document.model.stories) {
    const part = document.sourceParts.get(story.partName)
    // A comment without an id is given one by Word on its own.
    if (story.kind === 'comments' || !part?.overlay) continue
    const { overlay } = part
    let changed = false
    const pending = [...overlay.replacements]
    for (const [key, replacement] of pending) {
      if (!anyLacksId(replacement.value)) continue
      const value = replacement.value.replace(START_TAG, (tag) =>
        lacksId(tag)
          ? injectAttribute(
              tag,
              'w14:paraId',
              idFrom(`${story.partName} added ${editsBefore(document)}`),
            )
          : tag,
      )
      setOverlayReplacement(overlay, key, { ...replacement, value })
      changed = true
    }
    if (anyLacksId(overlay.source) || !overlay.source.includes('<w:')) {
      const replaced = pending
        .map(([, range]) => range)
        .filter(({ start, end }) => end > start)
        .sort((left, right) => left.start - right.start)
      let next = 0
      for (const element of parseXmlElements(overlay.source)) {
        if (!isWord(element, 'p') && !isWord(element, 'tr')) continue
        while ((replaced[next]?.end ?? Infinity) <= element.start) next += 1
        if ((replaced[next]?.start ?? Infinity) < element.startTagEnd) continue
        const id = attributeValue(element, WORD_2010_NAMESPACE, 'paraId')
        if (isParagraphId(id)) continue
        const xml = overlay.source.slice(element.start, element.end)
        const tag = overlay.source.slice(element.start, element.startTagEnd)
        setOverlayReplacement(overlay, `missing-id-${String(element.start)}`, {
          start: element.start,
          end: element.startTagEnd,
          value: injectAttribute(
            tag,
            'w14:paraId',
            idFrom(`${story.partName} ${xml}`),
          ),
        })
        changed = true
      }
    }
    if (!changed) continue
    ensureWord2010Namespace(overlay)
    part.dirty = true
    filled = true
  }
  return filled
}
