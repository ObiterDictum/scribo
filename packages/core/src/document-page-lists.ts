import type {
  DocumentModelWire,
  DocumentNumberingLevelWire,
  DocumentParagraphWire,
} from '@scribo/contracts'
import { nextListNumber, paragraphListLevel } from '@scribo/ooxml'
import { editableStories } from './document-model-text'
import { twipToPx } from './document-page-units'

export type ListMarker = {
  text: string
  leftPx: number
  hangingPx: number
}

const DEFAULT_LEFT_TWIPS = 720
const DEFAULT_HANGING_TWIPS = 360

export function documentListMarkers(
  model: DocumentModelWire,
): Map<string, ListMarker> {
  const markers = new Map<string, ListMarker>()
  for (const story of editableStories(model)) {
    const counters = new Map<string, number[]>()
    for (const paragraph of story.paragraphs) {
      const marker = paragraphListMarker(paragraph, model, counters)
      if (marker) markers.set(paragraph.id, marker)
    }
  }
  return markers
}

type ListIndent = Pick<ListMarker, 'leftPx' | 'hangingPx'>

function levelIndent(level: DocumentNumberingLevelWire): ListIndent {
  return {
    leftPx: twipToPx(level.indentLeftTwips ?? DEFAULT_LEFT_TWIPS),
    hangingPx: twipToPx(level.hangingTwips ?? DEFAULT_HANGING_TWIPS),
  }
}

export function paragraphListIndent(
  paragraph: DocumentParagraphWire,
  model: Pick<DocumentModelWire, 'numbering' | 'styles'>,
): ListIndent | undefined {
  const found = paragraphListLevel(paragraph, model)
  return found && levelIndent(found.level)
}

export function paragraphListMarker(
  paragraph: DocumentParagraphWire,
  model: Pick<DocumentModelWire, 'numbering' | 'styles'>,
  counters: Map<string, number[]>,
): ListMarker | undefined {
  const found = paragraphListLevel(paragraph, model)
  const text = nextListNumber(paragraph, model, counters)
  if (!found || text === undefined) return undefined
  return { text, ...levelIndent(found.level) }
}
