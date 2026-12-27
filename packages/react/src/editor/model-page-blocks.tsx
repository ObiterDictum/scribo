import { effectiveParagraph } from '@scribo/core'
import type { ExtraRuns } from '@scribo/core'
import {
  type PendingRedlines,
  pendingParagraphDeletion,
  pendingParagraphChanges,
} from '@scribo/core'
import type {
  DocumentModelWire,
  DocumentParagraphWire,
} from '@scribo/contracts'
import type { DocumentPresence } from './document-presence'
import type { LocalInsert } from '@scribo/core'
import { emptyFormatDrafts, type PendingEmphasis } from '@scribo/core'
import {
  cellWrapWidthPx,
  tableBordered,
  type DisplayTableCell,
} from '@scribo/core'
import type { LaidOutBlock } from '@scribo/core'
import type { PageFloat, PageTextBox } from '@scribo/core'
import type { ParagraphLinkOverlay } from '@scribo/core'
import { contrastFillText, imagePartNameForDrawing } from '@scribo/core'
import { documentListMarkers } from '@scribo/core'
import type { NoteKind } from '@scribo/core'
import type { ParagraphSelectionRange } from './model-run'
import { ModelParagraph } from './model-paragraph-memo'
import type { ParagraphWordEdit } from './model-paragraph'
import type { PictureInteraction } from './picture-frame'
import type { ParagraphSelectionHandlers } from './paragraph-editor'
import {
  type ParagraphNeighborResolver,
  type VerticalCaretColumn,
} from '@scribo/core'
import { PageTable } from './page-table'
import { PendingInsert } from './pending-insert'
import { PageDrawing } from './page-drawing'

const noSelection = () => undefined

export type BlockContext = {
  extraRuns?: ExtraRuns
  model: DocumentModelWire
  pendingRedlines?: PendingRedlines
  storyPartName: string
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
  inserts: LocalInsert[]
  deletedParagraphIds: string[]
  onInsertTextChange?: (clientId: string, text: string) => void
  onInsertParagraph?: (afterParagraphId: string) => void
  onDeleteParagraph?: (paragraphId: string) => void
  onJoinPrevious?: (paragraphId: string) => boolean | void
  onWordEdit?: (edit: ParagraphWordEdit) => void
  restoreCaret?: { paragraphId: string; offset: number } | null
  verticalCaret?: VerticalCaretColumn
  imageUrls: Record<string, string>
  paragraphs: DocumentParagraphWire[]
  listMarkers: ReturnType<typeof documentListMarkers>
  noteMarks: Map<string, { mark: string; kind: NoteKind }>
  noteParagraphIds: Set<string>
  editableNotePart?: string
  storyOf: (paragraphId: string) => { kind: string; partName: string }
  columnWidthPx: number
  pageNumber?: number
  pageReferences?: ReadonlyMap<string, number>
  selectionSegments: ReadonlyMap<string, ParagraphSelectionRange>
  linkOverlays?: ReadonlyMap<string, ParagraphLinkOverlay>
  keptParagraph?: KeptParagraph
  selectionHandlers?: ParagraphSelectionHandlers
  picture?: PictureInteraction
  neighbors?: ParagraphNeighborResolver
  onFocusParagraph?: (paragraphId: string) => void
  onMoveCaret?: (paragraphId: string, offset: number) => void
}

/** A paragraph a save gave a new id, and the id its text box was drawn with. */
export type KeptParagraph = { readonly id: string; readonly key: string }

const paragraphKey = (id: string, kept: KeptParagraph | undefined) =>
  kept?.id === id ? kept.key : id

export function renderBlock(
  block: LaidOutBlock,
  index: number,
  ctx: BlockContext,
) {
  if (block.type === 'table') {
    const cellColumnCounts = new Map<DisplayTableCell, number>()
    for (const row of block.table.rows) {
      for (const cell of row.cells) {
        cellColumnCounts.set(cell, row.cells.length)
      }
    }
    const nodes = [
      <PageTable
        key={`tbl-${index}`}
        table={block.table}
        bordered={tableBordered(block.table, ctx.model.styles)}
        renderCell={(cell) =>
          cell.paragraphIds.flatMap((id) => {
            const paragraph = ctx.paragraphs.find((item) => item.id === id)
            if (
              !paragraph ||
              (ctx.deletedParagraphIds.includes(paragraph.id) &&
                !pendingParagraphDeletion(ctx.pendingRedlines, paragraph.id))
            ) {
              return []
            }
            const wrapWidthPx = cellWrapWidthPx(
              cell,
              ctx.columnWidthPx,
              cellColumnCounts.get(cell) ?? 1,
            )
            return [
              <ModelParagraph
                key={paragraphKey(paragraph.id, ctx.keptParagraph)}
                paragraph={effectiveParagraph(
                  paragraph,
                  {},
                  ctx.extraRuns?.[paragraph.id] ?? [],
                )}
                changes={ctx.model.changes}
                pendingChanges={pendingParagraphChanges(
                  ctx.pendingRedlines,
                  paragraph.id,
                  ctx.storyOf(paragraph.id).partName,
                )}
                selected={ctx.selectedParagraphId === paragraph.id}
                onSelectParagraph={ctx.onSelectParagraph}
                drafts={ctx.drafts}
                emphasis={ctx.emphasis}
                onRunTextChange={ctx.onRunTextChange}
                onInsertParagraph={ctx.onInsertParagraph}
                onDeleteParagraph={ctx.onDeleteParagraph}
                onJoinPrevious={ctx.onJoinPrevious}
                onWordEdit={ctx.onWordEdit}
                onMoveCaret={ctx.onMoveCaret ?? ctx.onSelectParagraph}
                onTextSelection={ctx.onTextSelection}
                onFocusParagraph={ctx.onFocusParagraph}
                neighbors={ctx.neighbors}
                selectionSegment={
                  ctx.selectionSegments.get(paragraph.id) ?? null
                }
                selectionHandlers={ctx.selectionHandlers}
                restoreCaret={ctx.restoreCaret}
                verticalCaret={ctx.verticalCaret}
                editing={ctx.editing}
                presence={ctx.presence}
                currentUserId={ctx.currentUserId}
                storyPartName={ctx.storyOf(paragraph.id).partName}
                relationships={ctx.model.relationships}
                imageUrls={ctx.imageUrls}
                styles={ctx.model.styles}
                defaultTabStopTwips={ctx.model.defaultTabStopTwips}
                listMarker={ctx.listMarkers.get(paragraph.id)}
                pageNumber={ctx.pageNumber}
                pageReferences={ctx.pageReferences}
                wrapWidthPx={wrapWidthPx}
                noteMark={ctx.noteMarks.get(paragraph.id)?.mark}
                noteKind={ctx.noteMarks.get(paragraph.id)?.kind}
                story={ctx.storyOf(paragraph.id)}
                linkOverlay={ctx.linkOverlays?.get(paragraph.id)}
                picture={ctx.picture}
              />,
            ]
          })
        }
      />,
    ]
    return nodes
  }

  const paragraph = block.paragraph
  const key = paragraphKey(paragraph.id, ctx.keptParagraph)
  if (
    ctx.deletedParagraphIds.includes(paragraph.id) &&
    !pendingParagraphDeletion(ctx.pendingRedlines, paragraph.id)
  )
    return []
  const insert = ctx.inserts.find((item) => item.clientId === paragraph.id)
  const trackedInsert =
    pendingParagraphChanges(ctx.pendingRedlines, paragraph.id).length > 0
  // Hosts without word edits, and tracked insertions, use the plain field.
  if (insert && (trackedInsert || !ctx.onWordEdit)) {
    return [
      <PendingInsert
        key={insert.clientId}
        insert={insert}
        tracked={trackedInsert}
        selected={ctx.selectedParagraphId === insert.clientId}
        verticalCaret={ctx.verticalCaret}
        onSelect={(offset) => ctx.onSelectParagraph(insert.clientId, offset)}
        onPasteText={ctx.selectionHandlers?.onPasteText}
        onTextChange={ctx.onInsertTextChange}
        onInsertParagraph={ctx.onInsertParagraph}
        onDeleteParagraph={ctx.onDeleteParagraph}
        onJoinPrevious={ctx.onJoinPrevious}
        onWordEdit={ctx.onWordEdit}
        restoreCaret={ctx.restoreCaret}
      />,
    ]
  }
  return [
    <ModelParagraph
      key={`${key}-${block.from ?? 0}`}
      paragraph={paragraph}
      changes={ctx.model.changes}
      pendingChanges={pendingParagraphChanges(
        ctx.pendingRedlines,
        paragraph.id,
        ctx.storyOf(paragraph.id).partName,
      )}
      selected={ctx.selectedParagraphId === paragraph.id}
      onSelectParagraph={ctx.onSelectParagraph}
      drafts={insert ? undefined : ctx.drafts}
      emphasis={ctx.emphasis}
      onRunTextChange={ctx.onRunTextChange}
      onInsertParagraph={ctx.onInsertParagraph}
      onDeleteParagraph={ctx.onDeleteParagraph}
      onJoinPrevious={ctx.onJoinPrevious}
      onWordEdit={ctx.onWordEdit}
      onMoveCaret={ctx.onMoveCaret ?? ctx.onSelectParagraph}
      onTextSelection={ctx.onTextSelection}
      neighbors={ctx.neighbors}
      selectionSegment={ctx.selectionSegments.get(paragraph.id) ?? null}
      selectionHandlers={ctx.selectionHandlers}
      onFocusParagraph={ctx.onFocusParagraph}
      restoreCaret={ctx.restoreCaret}
      verticalCaret={ctx.verticalCaret}
      editing={
        ctx.noteParagraphIds.has(paragraph.id)
          ? ctx.editableNotePart === ctx.storyOf(paragraph.id).partName
          : ctx.editing
      }
      presence={ctx.presence}
      currentUserId={ctx.currentUserId}
      storyPartName={ctx.storyOf(paragraph.id).partName}
      relationships={ctx.model.relationships}
      imageUrls={ctx.imageUrls}
      styles={ctx.model.styles}
      defaultTabStopTwips={ctx.model.defaultTabStopTwips}
      from={block.from}
      to={block.to}
      padLeftPx={block.padLeftPx}
      padRightPx={block.padRightPx}
      wrapWidthPx={block.wrapWidthPx}
      continuation={block.continuation}
      pageStart={block.pageStart}
      pageNumber={ctx.pageNumber}
      pageReferences={ctx.pageReferences}
      listMarker={ctx.listMarkers.get(paragraph.id)}
      noteMark={ctx.noteMarks.get(paragraph.id)?.mark}
      noteKind={ctx.noteMarks.get(paragraph.id)?.kind}
      story={ctx.storyOf(paragraph.id)}
      linkOverlay={ctx.linkOverlays?.get(paragraph.id)}
      picture={ctx.picture}
    />,
  ]
}

export function PageOverlays({
  floats,
  textBoxes,
  frame,
  model,
  storyPartName,
  paragraphs,
  storyOf,
  drafts,
  emphasis = emptyFormatDrafts.emphasis,
  imageUrls,
  selectionSegments,
  selectionHandlers,
  pageNumber = 1,
}: {
  floats: PageFloat[]
  textBoxes: PageTextBox[]
  frame: { left: number; top: number }
  model: DocumentModelWire
  storyPartName: string
  paragraphs: DocumentParagraphWire[]
  storyOf: (paragraphId: string) => { kind: string; partName: string }
  drafts?: Record<string, string>
  emphasis?: readonly PendingEmphasis[]
  imageUrls: Record<string, string>
  selectionSegments: ReadonlyMap<string, ParagraphSelectionRange>
  selectionHandlers?: ParagraphSelectionHandlers
  pageNumber?: number
}) {
  return (
    <>
      {floats.map((item, index) => {
        const partName = imagePartNameForDrawing(
          item.xml,
          storyPartName,
          model.relationships,
        )
        return (
          <div
            key={`float-${index}`}
            className="pointer-events-none absolute"
            style={{
              left: item.leftPx - frame.left,
              top: item.topPx - frame.top,
              zIndex: item.behind ? 0 : 2,
            }}
          >
            <PageDrawing
              xml={item.xml}
              ignoreAnchor
              imageUrl={partName ? imageUrls[partName] : undefined}
              fallbackLabel="Document image"
            />
          </div>
        )
      })}
      {textBoxes.map((box, index) => (
        <div
          key={`txbx-${index}`}
          className="pointer-events-none absolute overflow-hidden"
          style={{
            left: box.leftPx - frame.left,
            top: box.topPx - frame.top,
            width: box.widthPx,
            height: box.heightPx,
            backgroundColor: box.fill,
            color: contrastFillText(box.fill),
            zIndex: box.behind ? 0 : 2,
          }}
        >
          {box.paragraphIds.flatMap((id) => {
            const paragraph = paragraphs.find((item) => item.id === id)
            if (!paragraph) return []
            return [
              <ModelParagraph
                key={paragraph.id}
                paragraph={paragraph}
                changes={model.changes}
                selected={false}
                onSelectParagraph={noSelection}
                selectionSegment={selectionSegments.get(paragraph.id) ?? null}
                selectionHandlers={selectionHandlers}
                drafts={drafts}
                emphasis={emphasis}
                editing={false}
                pageNumber={pageNumber}
                storyPartName={storyPartName}
                story={storyOf(paragraph.id)}
                relationships={model.relationships}
                imageUrls={imageUrls}
                styles={model.styles}
                defaultTabStopTwips={model.defaultTabStopTwips}
              />,
            ]
          })}
        </div>
      ))}
    </>
  )
}
