import type {
  DocumentModelWire,
  DocumentParagraphWire,
} from '@scribo/contracts'
import type {
  FormatDrafts,
  ParagraphFormatDraft,
} from './document-format-types'
import { paragraphNumPr } from './document-page-lists'
import { xmlAttr, xmlNumber, xmlTagAttrs } from './document-page-units'
import { paragraphFormatOf } from './document-paragraph-format'
import {
  flowIds,
  insertParagraphWire,
  type LocalInsert,
} from './document-story-flow'

/**
 * Gives paragraphs split from another its style, list and layout, as Word
 * does. At the end of a paragraph the style's own next style takes over, so
 * the text after a heading is body text.
 */
export function inheritParagraphFormat(
  model: Pick<DocumentModelWire, 'styles'>,
  format: FormatDrafts,
  source: DocumentParagraphWire,
  newParagraphIds: readonly string[],
  atEnd: boolean,
): FormatDrafts {
  const styleId = atEnd ? styleAfter(model, source.styleId) : source.styleId
  const sameStyle = styleId === source.styleId
  const layout = sameStyle ? directLayout(source) : {}
  // An empty style list reads only the numbering set on the paragraph itself.
  const numbering = sameStyle ? paragraphNumPr(source, []) : undefined
  const next = {
    ...format,
    paragraphStyles: { ...format.paragraphStyles },
    numbering: { ...format.numbering },
    paragraphFormats: { ...format.paragraphFormats },
  }
  for (const id of newParagraphIds) {
    if (styleId) next.paragraphStyles[id] = styleId
    if (numbering) next.numbering[id] = numbering
    if (Object.keys(layout).length > 0) next.paragraphFormats[id] = layout
  }
  return next
}

/** Whether the paragraph has a number or bullet of its own. */
export function isListItem(paragraph: DocumentParagraphWire): boolean {
  return paragraphNumPr(paragraph, []) !== undefined
}

/** The model with new paragraphs in place and removed ones left out. */
export function modelWithPendingParagraphs(
  model: DocumentModelWire,
  inserts: readonly LocalInsert[],
  removedParagraphIds: readonly string[],
): DocumentModelWire {
  if (inserts.length === 0 && removedParagraphIds.length === 0) return model
  const added = new Map(inserts.map((item) => [item.clientId, item]))
  const removed = new Set(removedParagraphIds)
  return {
    ...model,
    stories: model.stories.map((story) => {
      const stored = new Map(story.paragraphs.map((item) => [item.id, item]))
      return {
        ...story,
        paragraphs: flowIds([...stored.keys()], inserts, removed).flatMap(
          (id) => {
            const insert = added.get(id)
            const paragraph = insert
              ? insertParagraphWire(insert)
              : stored.get(id)
            return paragraph ? [paragraph] : []
          },
        ),
      }
    }),
  }
}

function styleAfter(
  model: Pick<DocumentModelWire, 'styles'>,
  styleId: string | undefined,
): string | undefined {
  const style = model.styles.find((item) => item.styleId === styleId)
  if (!style) return styleId
  const next = xmlAttr(xmlTagAttrs(style.sourceFragment, 'next'), 'val')
  if (next) return next
  const heading =
    styleId === 'Title' || /<w:outlineLvl\b/u.test(style.sourceFragment)
  return heading ? undefined : styleId
}

function directLayout(paragraph: DocumentParagraphWire): ParagraphFormatDraft {
  const spacing = xmlTagAttrs(
    paragraph.preservedXmlFragments.find((fragment) =>
      /<w:pPr\b/u.test(fragment),
    ) ?? '',
    'spacing',
  )
  const spaceBefore = xmlNumber(spacing, 'before')
  const spaceAfter = xmlNumber(spacing, 'after')
  return {
    ...paragraphFormatOf(paragraph),
    ...(spaceBefore !== undefined ? { spaceBefore } : {}),
    ...(spaceAfter !== undefined ? { spaceAfter } : {}),
  }
}
