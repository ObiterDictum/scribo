import type { DocumentStoryWire } from '@scribo/contracts'

import { OoxmlError, type OoxmlDocument, type ParagraphAnchor } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { allocateModelId } from './model-paragraph-edits'
import { stripInsertedMark, withParagraphMark } from './paragraph-mark'
import { parseXmlElements, setOverlayReplacement } from './parts/overlay'
import { stripPropertyChild } from './property-xml'
import { activeSectionXml } from './section-xml'
import { nextPackageSyntheticParaId } from './structure-package'
import {
  refuseInsideStoredHyperlink,
  spliceReplacement,
  spliceRunWires,
  validateEffectiveOffset,
} from './structure-splice'
import { W14_NAMESPACE } from './structure-xml'
import { keepSplitTextSpace, locateOffset } from './text-offsets'

/**
 * Ends a paragraph at an offset and starts another with what follows. Notes,
 * pictures and fields after that point go with it.
 */
export function splitParagraph(
  document: OoxmlDocument,
  story: DocumentStoryWire,
  paragraph: ParagraphAnchor,
  offset: number,
  /** Records the split as a tracked change. */
  insertedMark?: string,
) {
  const part = requireEditablePart(document, paragraph.partName)
  const { overlay } = part
  validateEffectiveOffset(paragraph, offset)
  const { start, end } = paragraph.paragraphRange
  if (
    offset === 0 ||
    paragraph.hasTrackedChanges ||
    paragraph.wire.preservedXmlFragments.some(
      (fragment) => activeSectionXml(fragment) !== '',
    ) ||
    [...overlay.replacements.values()].some(
      (pending) => pending.start < end && pending.end > start,
    )
  ) {
    throw new OoxmlError('model-node-not-editable')
  }
  const point = locateOffset(overlay.source, paragraph, offset, true)
  refuseInsideStoredHyperlink(overlay, point.sourceOffset)
  const head = overlay.source.slice(start, point.sourceOffset)
  const markers = (kind: string) =>
    head.match(new RegExp(`w:fldCharType="${kind}"`, 'gu'))?.length ?? 0
  if (
    markers('begin') !== markers('end') ||
    parseXmlElements(overlay.source).some(
      (element) =>
        (element.localName === 'sdt' || element.localName === 'fldSimple') &&
        element.start > start &&
        element.start < point.sourceOffset &&
        element.end > point.sourceOffset,
    )
  ) {
    throw new OoxmlError('model-node-not-editable')
  }

  const range = paragraph.paragraphPropertiesRange
  const properties = range ? overlay.source.slice(range.start, range.end) : ''
  const paraId = nextPackageSyntheticParaId(document)
  keepSplitTextSpace(overlay, point)
  setOverlayReplacement(
    overlay,
    `${paragraph.wire.id}:split`,
    spliceReplacement(
      overlay.source,
      point,
      `</w:p><w:p xmlns:w14="${W14_NAMESPACE}" w14:paraId="${paraId}">${
        properties && stripPropertyChild(properties, 'pPrChange')
      }`,
    ),
  )
  // What follows ends with the mark this paragraph had, and this has a new one.
  const kept = stripInsertedMark(properties)
  if (insertedMark || kept !== properties) {
    const value = insertedMark
      ? withParagraphMark(kept || '<w:pPr/>', 'w', insertedMark)
      : kept
    const at = paragraph.paragraphRange.startTagEnd
    setOverlayReplacement(overlay, `${paragraph.wire.id}:split-mark`, {
      start: range?.start ?? at,
      end: range?.end ?? at,
      value,
    })
  }
  part.dirty = true

  const { wire } = paragraph
  const marker = { id: '', text: '', preservedXmlFragments: [] }
  spliceRunWires(wire, offset, [marker], () =>
    allocateModelId(document, 'text-edit'),
  )
  const at = wire.runs.indexOf(marker)
  const tail = wire.runs.splice(at).slice(1)
  story.paragraphs.splice(story.paragraphs.indexOf(wire) + 1, 0, {
    id: `para-w14-${paraId}`,
    sourceParaId: paraId,
    ...(wire.styleId ? { styleId: wire.styleId } : {}),
    runs: tail,
    preservedXmlFragments: wire.preservedXmlFragments.filter((fragment) =>
      /^<w:pPr\b/u.test(fragment),
    ),
  })
}
