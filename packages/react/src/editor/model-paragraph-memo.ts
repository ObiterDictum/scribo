import { memo, type ComponentProps } from 'react'
import { ModelParagraphInner } from './model-paragraph'

type ModelParagraphProps = ComponentProps<typeof ModelParagraphInner>

function pageReferencesEqual(
  prev: ReadonlyMap<string, number> | undefined,
  next: ReadonlyMap<string, number> | undefined,
): boolean {
  if (prev === next) return true
  if ((prev?.size ?? 0) === 0 && (next?.size ?? 0) === 0) return true
  if ((prev?.size ?? 0) !== (next?.size ?? 0)) return false
  for (const [key, value] of prev ?? []) {
    if (next?.get(key) !== value) return false
  }
  return true
}

function imageUrlsEqual(
  prev: Record<string, string>,
  next: Record<string, string>,
): boolean {
  if (prev === next) return true
  const prevKeys = Object.keys(prev)
  const nextKeys = Object.keys(next)
  if (prevKeys.length !== nextKeys.length) return false
  for (const key of prevKeys) {
    if (prev[key] !== next[key]) return false
  }
  return true
}

function draftsEqual(
  prev: ModelParagraphProps,
  next: ModelParagraphProps,
): boolean {
  if (prev.drafts === next.drafts) return true
  return prev.paragraph.runs.every(
    (run) => prev.drafts?.[run.id] === next.drafts?.[run.id],
  )
}

function emphasisEqual(
  prev: ModelParagraphProps,
  next: ModelParagraphProps,
): boolean {
  if (prev.emphasis === next.emphasis) return true
  const own = (props: ModelParagraphProps) =>
    (props.emphasis ?? []).filter(
      (item) => item.paragraphId === props.paragraph.id,
    )
  const before = own(prev)
  const after = own(next)
  return (
    before.length === after.length &&
    before.every((item, index) => item === after[index])
  )
}

function listMarkerEqual(
  prev: ModelParagraphProps['listMarker'],
  next: ModelParagraphProps['listMarker'],
): boolean {
  return (
    prev === next ||
    (prev?.text === next?.text &&
      prev?.leftPx === next?.leftPx &&
      prev?.hangingPx === next?.hangingPx)
  )
}

function restoreCaretEqual(
  prev: ModelParagraphProps,
  next: ModelParagraphProps,
): boolean {
  if (prev.restoreCaret === next.restoreCaret) return true
  return (
    prev.restoreCaret?.paragraphId !== prev.paragraph.id &&
    next.restoreCaret?.paragraphId !== next.paragraph.id
  )
}

function modelParagraphPropsEqual(
  prev: ModelParagraphProps,
  next: ModelParagraphProps,
): boolean {
  if (prev.selected || next.selected) return false
  return (
    prev.paragraph === next.paragraph &&
    draftsEqual(prev, next) &&
    prev.changes === next.changes &&
    prev.pendingChanges === next.pendingChanges &&
    emphasisEqual(prev, next) &&
    prev.editing === next.editing &&
    prev.presence === next.presence &&
    prev.currentUserId === next.currentUserId &&
    prev.storyPartName === next.storyPartName &&
    prev.relationships === next.relationships &&
    imageUrlsEqual(prev.imageUrls, next.imageUrls) &&
    prev.styles === next.styles &&
    prev.from === next.from &&
    prev.to === next.to &&
    prev.padLeftPx === next.padLeftPx &&
    prev.padRightPx === next.padRightPx &&
    prev.wrapWidthPx === next.wrapWidthPx &&
    prev.continuation === next.continuation &&
    prev.pageStart === next.pageStart &&
    prev.pageNumber === next.pageNumber &&
    prev.selectionSegment === next.selectionSegment &&
    listMarkerEqual(prev.listMarker, next.listMarker) &&
    prev.noteMark === next.noteMark &&
    prev.noteKind === next.noteKind &&
    prev.story?.kind === next.story?.kind &&
    prev.story?.partName === next.story?.partName &&
    prev.linkOverlay === next.linkOverlay &&
    prev.picture === next.picture &&
    prev.onSelectParagraph === next.onSelectParagraph &&
    prev.onRunTextChange === next.onRunTextChange &&
    prev.onInsertParagraph === next.onInsertParagraph &&
    prev.onDeleteParagraph === next.onDeleteParagraph &&
    prev.onJoinPrevious === next.onJoinPrevious &&
    prev.onWordEdit === next.onWordEdit &&
    prev.onMoveCaret === next.onMoveCaret &&
    prev.onTextSelection === next.onTextSelection &&
    prev.onFocusParagraph === next.onFocusParagraph &&
    prev.selectionHandlers === next.selectionHandlers &&
    restoreCaretEqual(prev, next) &&
    prev.verticalCaret === next.verticalCaret &&
    prev.neighbors === next.neighbors &&
    pageReferencesEqual(prev.pageReferences, next.pageReferences)
  )
}

export const ModelParagraph = memo(
  ModelParagraphInner,
  modelParagraphPropsEqual,
)
