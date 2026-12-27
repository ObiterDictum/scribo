import type { PendingRedlines } from '@scribo/core'
import { useMemo } from 'react'
import type { DocumentModelWire, DocumentStoryWire } from '@scribo/contracts'
import type { DocumentPresence } from './document-presence'
import type { LocalInsert } from '@scribo/core'
import { emptyFormatDrafts, type PendingEmphasis } from '@scribo/core'
import type { ExtraRuns } from '@scribo/core'
import {
  documentPageBox,
  marginStories,
  contentFrame,
  type ColumnFrame,
  type ContentFrame,
  type PageBox,
} from '@scribo/core'
import { marginBandHeights } from '@scribo/core'
import { storyBlocks } from '@scribo/core'
import type { LaidOutBlock } from '@scribo/core'
import type { PageFloat, PageTextBox } from '@scribo/core'
import type { ParagraphLinkOverlay } from '@scribo/core'
import {
  cachedDocumentNoteNumbers,
  cachedFlow,
  cachedListMarkers,
  cachedModelDerived,
} from './model-derived-cache'
import { pageClickHandlers } from './model-page-clicks'
import { useLatestCallback } from '../use-latest-callback'
import type { ParagraphWordEdit } from './model-paragraph'
import { NoteNumbersContext, type ParagraphSelectionRange } from './model-run'
import {
  PageOverlays,
  renderBlock,
  type KeptParagraph,
} from './model-page-blocks'
import type { VerticalCaretColumn } from '@scribo/core'
import type { ParagraphSelectionHandlers } from './paragraph-editor'
import type { PictureInteraction } from './picture-frame'
import { PageMarginBand, type EditableMargin } from './page-margin-band'
import { useMarginEdit } from './use-margin-edit'

const FOOTNOTE_SEPARATOR_PX = 192

function footnoteContinues(blocks: readonly LaidOutBlock[]): boolean {
  const first = blocks[0]
  return (
    first?.type === 'paragraph' &&
    Boolean(first.continuation || (first.from ?? 0) > 0)
  )
}

const NO_INSERTS: LocalInsert[] = []
const NO_DELETED_PARAGRAPH_IDS: string[] = []
const NO_EXTRA_RUNS: ExtraRuns = {}

export function DocumentModelPage(props: Parameters<typeof ModelPage>[0]) {
  return (
    <NoteNumbersContext value={cachedDocumentNoteNumbers(props.model)}>
      <ModelPage {...props} />
    </NoteNumbersContext>
  )
}

function ModelPage({
  model,
  pendingRedlines,
  selectedParagraphId,
  onSelectParagraph,
  onTextSelection,
  drafts,
  emphasis = emptyFormatDrafts.emphasis,
  onRunTextChange,
  editing,
  presence,
  currentUserId,
  inserts = NO_INSERTS,
  deletedParagraphIds = NO_DELETED_PARAGRAPH_IDS,
  extraRuns = NO_EXTRA_RUNS,
  onInsertTextChange,
  onInsertParagraph,
  onDeleteParagraph,
  onJoinPrevious,
  onWordEdit,
  restoreCaret,
  verticalCaret,
  imageUrls = {},
  pageBlocks,
  pageFloats = [],
  pageTextBoxes = [],
  pageLayout,
  pageNumber = 1,
  pageReferences,
  selectionSegments = new Map(),
  linkOverlays,
  keptParagraph,
  selectionHandlers,
  picture,
  onFocusParagraph,
  onMoveCaret,
  marginEditing,
  onExitMarginEditing,
  onOpenNoteEditing,
  chromeless = false,
}: {
  model: DocumentModelWire
  pendingRedlines?: PendingRedlines
  selectedParagraphId: string | null
  onSelectParagraph: (paragraphId: string, offset?: number) => void
  onTextSelection?: (
    paragraphId: string,
    from: number,
    to: number,
    direction: 'forward' | 'backward',
  ) => void
  drafts?: Record<string, string>
  emphasis?: readonly PendingEmphasis[]
  onRunTextChange?: (runId: string, text: string) => void
  editing?: boolean
  presence?: DocumentPresence[]
  currentUserId?: string
  inserts?: LocalInsert[]
  deletedParagraphIds?: string[]
  extraRuns?: ExtraRuns
  onInsertTextChange?: (clientId: string, text: string) => void
  onInsertParagraph?: (afterParagraphId: string) => void
  onDeleteParagraph?: (paragraphId: string) => void
  onJoinPrevious?: (paragraphId: string) => boolean | void
  onWordEdit?: (edit: ParagraphWordEdit) => void
  restoreCaret?: { paragraphId: string; offset: number } | null
  verticalCaret?: VerticalCaretColumn
  imageUrls?: Record<string, string>
  pageBlocks?: LaidOutBlock[]
  pageFloats?: PageFloat[]
  pageTextBoxes?: PageTextBox[]
  pageLayout?: {
    box: PageBox
    frame: ContentFrame
    columns: ColumnFrame[]
    contentPx?: number
    sectionIndex?: number
    firstPageOfSection?: boolean
    footnotes?: { blocks: LaidOutBlock[]; heightPx: number }
  }
  pageNumber?: number
  pageReferences?: ReadonlyMap<string, number>
  selectionSegments?: ReadonlyMap<string, ParagraphSelectionRange>
  linkOverlays?: ReadonlyMap<string, ParagraphLinkOverlay>
  keptParagraph?: KeptParagraph
  selectionHandlers?: ParagraphSelectionHandlers
  picture?: PictureInteraction
  onFocusParagraph?: (paragraphId: string) => void
  onMoveCaret?: (paragraphId: string, offset: number) => void
  marginEditing?: DocumentStoryWire
  onExitMarginEditing?: () => void
  onOpenNoteEditing?: (paragraphId: string) => void
  chromeless?: boolean
}) {
  const derived = cachedModelDerived(model)
  const { story, noteParagraphIds, noteMarks, storyOf } = derived
  const listMarkers = cachedListMarkers(
    model,
    inserts,
    deletedParagraphIds,
    pendingRedlines,
  )

  const { order, neighbors } = cachedFlow(
    model,
    extraRuns,
    inserts,
    deletedParagraphIds,
  )
  const latestNeighbors = useLatestCallback(neighbors)

  const headers = marginStories(
    model,
    'header',
    pageLayout?.sectionIndex,
    pageLayout?.firstPageOfSection ?? true,
  )
  const footers = marginStories(
    model,
    'footer',
    pageLayout?.sectionIndex,
    pageLayout?.firstPageOfSection ?? true,
  )
  const page = pageLayout?.box ?? documentPageBox(model)
  const frame =
    pageLayout?.frame ?? contentFrame(page, marginBandHeights(model))

  const marginEdit = useMarginEdit(
    marginEditing,
    model,
    inserts,
    deletedParagraphIds,
    drafts,
    extraRuns,
  )
  const editableIds = useMemo(
    () => new Set(marginEdit ? marginEdit.order : order),
    [marginEdit, order],
  )
  if (!story || story.paragraphs.length === 0) {
    return (
      <p className="px-24 py-24 text-[15px] leading-[1.15] text-[#6b6862]">
        This document has no typed body text.
      </p>
    )
  }

  const blocks: LaidOutBlock[] = pageBlocks ?? storyBlocks(story)
  const columns = pageLayout?.columns ?? [{ left: 0, widthPx: frame.widthPx }]
  const firstColumn = columns[0]
  const nextColumn = columns[1]
  const gap =
    firstColumn && nextColumn ? nextColumn.left - firstColumn.widthPx : 0

  const sharedCtx = {
    extraRuns,
    model,
    pendingRedlines,
    selectedParagraphId,
    onSelectParagraph,
    onTextSelection,
    drafts,
    emphasis,
    onRunTextChange,
    presence,
    currentUserId,
    inserts,
    deletedParagraphIds,
    onInsertTextChange,
    onInsertParagraph,
    onDeleteParagraph,
    onJoinPrevious,
    onWordEdit,
    restoreCaret,
    verticalCaret,
    imageUrls,
    listMarkers,
    noteMarks,
    noteParagraphIds,
    editableNotePart:
      editing && marginEditing?.kind === 'footnotes'
        ? marginEditing.partName
        : undefined,
    storyOf,
    selectionSegments,
    linkOverlays,
    keptParagraph,
    selectionHandlers,
    picture,
    onFocusParagraph,
    onMoveCaret,
    pageNumber,
    pageReferences,
  }
  const editableMargin: EditableMargin | undefined =
    marginEdit && marginEditing
      ? {
          partName: marginEdit.partName,
          blocks: marginEdit.blocks,
          ctx: {
            ...sharedCtx,
            storyPartName: marginEditing.partName,
            editing,
            paragraphs: marginEditing.paragraphs,
            columnWidthPx: frame.widthPx,
            neighbors: marginEdit.neighbors,
          },
        }
      : undefined
  const headerEdit =
    editableMargin &&
    headers.some((item) => item.partName === editableMargin.partName)
      ? editableMargin
      : undefined
  const footerEdit =
    editableMargin &&
    footers.some((item) => item.partName === editableMargin.partName)
      ? editableMargin
      : undefined
  const bodyEditing = editing && !editableMargin

  return (
    <div
      className="relative flex flex-col overflow-clip"
      style={{
        height: chromeless
          ? Math.max(
              (pageLayout?.contentPx ?? 0) + frame.top + frame.bottom,
              240,
            )
          : page.heightPx,
      }}
      data-document-page
      onClickCapture={(event) => {
        if (!(event.target instanceof Element)) return
        if (event.target.closest('[data-picture-run-id]')) return
        picture?.onClear()
      }}
      {...pageClickHandlers({
        editing,
        marginEditing,
        story,
        drafts,
        inserts,
        extraRuns,
        editableIds,
        storyOf,
        verticalCaret,
        onOpenNoteEditing,
        onExitMarginEditing,
        onSelectParagraph,
      })}
    >
      {!chromeless && (
        <PageMarginBand
          stories={headers}
          changes={model.changes}
          drafts={drafts}
          extraRuns={extraRuns}
          pendingRedlines={pendingRedlines}
          label="Document header"
          edge="top"
          className={
            headerEdit
              ? 'shrink-0'
              : 'pointer-events-none shrink-0 overflow-hidden'
          }
          editable={headerEdit}
          heightPx={frame.top}
          relationships={model.relationships}
          imageUrls={imageUrls}
          styles={model.styles}
          pageNumber={pageNumber}
          padding={{
            left: page.margin.left,
            right: page.margin.right,
            edge: page.headerPx,
          }}
        />
      )}
      <div
        aria-label="Document body"
        className="relative flex min-h-0 overflow-clip"
        style={{
          height: chromeless
            ? pageLayout?.footnotes
              ? frame.heightPx
              : Math.max(pageLayout?.contentPx ?? 0, 0)
            : frame.heightPx,
          marginLeft: frame.left,
          marginTop: chromeless ? frame.top : undefined,
          width: frame.widthPx,
          gap,
        }}
      >
        {columns.map((column, columnIndex) => (
          <div
            key={`col-${columnIndex}`}
            className="flex min-h-0 flex-col overflow-clip"
            style={{ width: column.widthPx }}
          >
            {blocks
              .filter((block) => (block.column ?? 0) === columnIndex)
              .flatMap((block, index) =>
                renderBlock(block, index, {
                  ...sharedCtx,
                  storyPartName: story.partName,
                  editing: bodyEditing,
                  paragraphs: story.paragraphs,
                  columnWidthPx: column.widthPx,
                  neighbors: latestNeighbors,
                }),
              )}
          </div>
        ))}
        <PageOverlays
          floats={pageFloats}
          textBoxes={pageTextBoxes}
          frame={frame}
          model={model}
          storyPartName={story.partName}
          paragraphs={story.paragraphs}
          storyOf={storyOf}
          drafts={drafts}
          emphasis={emphasis}
          imageUrls={imageUrls}
          selectionSegments={selectionSegments}
          selectionHandlers={selectionHandlers}
          pageNumber={pageNumber}
        />
      </div>
      {pageLayout?.footnotes && (
        <div
          role="region"
          aria-label={chromeless ? 'Footnotes' : 'Page footnotes'}
          className="flex shrink-0 flex-col justify-end"
          style={{
            height: pageLayout.footnotes.heightPx,
            marginLeft: frame.left,
            width: frame.widthPx,
            paddingTop: 12,
          }}
        >
          {chromeless ? (
            <h2>Footnotes</h2>
          ) : (
            <div
              aria-hidden="true"
              data-footnote-separator={
                footnoteContinues(pageLayout.footnotes.blocks)
                  ? 'continuation'
                  : 'separator'
              }
              className="shrink-0 bg-current"
              style={{
                height: 1,
                marginBottom: 8,
                width: footnoteContinues(pageLayout.footnotes.blocks)
                  ? '100%'
                  : Math.min(FOOTNOTE_SEPARATOR_PX, frame.widthPx),
              }}
            />
          )}
          {pageLayout.footnotes.blocks.flatMap((block, index) =>
            renderBlock(block, index, {
              ...sharedCtx,
              storyPartName: story.partName,
              editing: bodyEditing,
              paragraphs: story.paragraphs,
              columnWidthPx: frame.widthPx,
              neighbors: marginEdit?.neighbors,
            }),
          )}
        </div>
      )}
      {!chromeless && (
        <PageMarginBand
          stories={footers}
          changes={model.changes}
          drafts={drafts}
          extraRuns={extraRuns}
          pendingRedlines={pendingRedlines}
          label="Document footer"
          edge="bottom"
          className={
            footerEdit
              ? 'mt-auto flex shrink-0 flex-col justify-end'
              : 'pointer-events-none mt-auto flex shrink-0 flex-col justify-end overflow-hidden'
          }
          editable={footerEdit}
          heightPx={frame.bottom}
          relationships={model.relationships}
          imageUrls={imageUrls}
          styles={model.styles}
          pageNumber={pageNumber}
          padding={{
            left: page.margin.left,
            right: page.margin.right,
            edge: page.footerPx,
          }}
        />
      )}
    </div>
  )
}
