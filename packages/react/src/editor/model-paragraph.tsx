import { NO_PENDING_CHANGES, type PendingInlineChange } from '@scribo/core'
import { useContext, useMemo, useRef } from 'react'
import { paragraphChanges } from '@scribo/core'
import {
  inlineChanges,
  inlineDescription,
  inlineSlice,
  inlineLinkOverlay,
} from '@scribo/core'
import { InlineChangeReview } from './inline-change-review'
import type {
  DocumentChangeWire,
  DocumentParagraphWire,
  DocumentRelationshipWire,
  DocumentStyleWire,
} from '@scribo/contracts'
import type { DocumentPresence } from './document-presence'
import { cn } from '../ui'
import { projectRangeEmphasis } from '@scribo/core'
import { emptyFormatDrafts, type PendingEmphasis } from '@scribo/core'
import {
  effectiveParagraph,
  paragraphPlainText,
  sliceContainsOffset,
} from '@scribo/core'
import {
  firstLineIndentPx,
  fontFrom,
  paragraphFont,
  wrapLines,
} from '@scribo/core'
import type { ListMarker } from '@scribo/core'
import { NoteLabel } from './footnote-navigation'
import type { NoteKind } from '@scribo/core'
import {
  paragraphCss,
  paragraphFace,
  paragraphLineHeightPx,
} from '@scribo/core'
import { toModelEndpoint } from '@scribo/core'
import { ParagraphPictures } from './paragraph-pictures'
import type { PictureInteraction } from './picture-frame'
import type {
  ParagraphNeighborResolver,
  VerticalCaretColumn,
} from '@scribo/core'
import type {
  ParagraphSelectionBinding,
  ParagraphSelectionHandlers,
} from './paragraph-editor'
import { ModelParagraphEditor } from './model-paragraph-editor'
import { needsPaintedCaret, PaintedCaret } from './painted-caret'
import { ParagraphRunPaint, type ParagraphSelectionRange } from './model-run'
import type { ParagraphLinkOverlay } from '@scribo/core'

export type { ParagraphWordEdit } from './model-paragraph-editor'
import type { ParagraphWordEdit } from './model-paragraph-editor'

export function ModelParagraphInner({
  paragraph,
  changes,
  pendingChanges = NO_PENDING_CHANGES,
  selected,
  onSelectParagraph,
  drafts,
  emphasis = emptyFormatDrafts.emphasis,
  onRunTextChange,
  onInsertParagraph,
  onDeleteParagraph,
  onJoinPrevious,
  onWordEdit,
  onMoveCaret,
  onTextSelection,
  restoreCaret,
  neighbors,
  verticalCaret,
  selectionHandlers,
  selectionSegment,
  editing,
  onFocusParagraph,
  presence,
  currentUserId,
  storyPartName,
  relationships,
  imageUrls,
  styles,
  defaultTabStopTwips,
  from,
  to,
  padLeftPx = 0,
  padRightPx = 0,
  wrapWidthPx,
  continuation = false,
  pageStart = false,
  pageNumber = 1,
  pageReferences,
  listMarker,
  noteMark,
  noteKind,
  story,
  linkOverlay,
  picture,
}: {
  paragraph: DocumentParagraphWire
  pendingChanges?: PendingInlineChange[]
  changes: DocumentChangeWire[]
  selected: boolean
  onSelectParagraph: (paragraphId: string, offset?: number) => void
  drafts?: Record<string, string>
  emphasis?: readonly PendingEmphasis[]
  onRunTextChange?: (runId: string, text: string) => void
  onInsertParagraph?: (afterParagraphId: string) => void
  onDeleteParagraph?: (paragraphId: string) => void
  onJoinPrevious?: (paragraphId: string) => boolean | void
  onWordEdit?: (edit: ParagraphWordEdit) => void
  onMoveCaret?: (paragraphId: string, offset: number) => void
  onTextSelection?: (
    paragraphId: string,
    from: number,
    to: number,
    direction: 'forward' | 'backward',
  ) => void
  restoreCaret?: { paragraphId: string; offset: number } | null
  neighbors?: ParagraphNeighborResolver
  verticalCaret?: VerticalCaretColumn
  selectionHandlers?: ParagraphSelectionHandlers
  selectionSegment?: ParagraphSelectionRange | null
  onFocusParagraph?: (paragraphId: string) => void
  editing?: boolean
  presence?: DocumentPresence[]
  currentUserId?: string
  storyPartName: string
  relationships: DocumentRelationshipWire[]
  imageUrls: Record<string, string>
  styles: DocumentStyleWire[]
  defaultTabStopTwips?: number
  from?: number
  to?: number
  padLeftPx?: number
  padRightPx?: number
  wrapWidthPx?: number
  continuation?: boolean
  pageStart?: boolean
  pageNumber?: number
  pageReferences?: ReadonlyMap<string, number>
  listMarker?: ListMarker
  noteMark?: string
  noteKind?: NoteKind
  story?: { kind: string; partName: string }
  linkOverlay?: ParagraphLinkOverlay
  picture?: PictureInteraction
}) {
  const overlay = useRef<HTMLDivElement>(null)
  const carets = (presence ?? []).filter(
    (item) =>
      item.userId !== currentUserId &&
      item.cursor?.paragraphId === paragraph.id,
  )
  const face = useMemo(
    () =>
      paragraphFace(
        paragraph,
        styles,
        defaultTabStopTwips,
        noteKind !== undefined ||
          story?.kind === 'footnotes' ||
          story?.kind === 'endnotes',
      ),
    [
      paragraph.preservedXmlFragments,
      paragraph.styleId,
      styles,
      noteKind,
      story?.kind,
      defaultTabStopTwips,
    ],
  )
  const bucket = useMemo(
    () =>
      paragraphChanges(paragraph, changes, story?.partName ?? storyPartName),
    [paragraph, changes, story?.partName, storyPartName],
  )
  const effective = useMemo(
    () => effectiveParagraph(paragraph, drafts),
    [paragraph, drafts],
  )
  const projection = useMemo(
    () =>
      inlineChanges(
        projectRangeEmphasis(effective, emphasis),
        bucket,
        story?.partName ?? storyPartName,
        pendingChanges,
      ),
    [
      effective,
      emphasis,
      bucket,
      story?.partName,
      storyPartName,
      pendingChanges,
    ],
  )
  if (pendingChanges.some((change) => change.pending?.paragraphDelete))
    editing = false
  const review = useContext(InlineChangeReview)
  const fullText = paragraphPlainText(effective)
  const displayStart = from ?? 0
  const displayEnd = to ?? projection.text.length
  const start = projection.toEditable(displayStart)
  const end = projection.toEditable(displayEnd)
  const sliceText = fullText.slice(start, end)
  const displayText = projection.text.slice(displayStart, displayEnd)
  const mapped =
    projection.spans.length || projection.pointAt(0)
      ? inlineSlice(projection, displayStart, displayEnd)
      : undefined
  const linePx = paragraphLineHeightPx(face)
  const ownsBreak = end < fullText.length && fullText[end] === '\n'
  const restore =
    restoreCaret?.paragraphId === paragraph.id &&
    (sliceContainsOffset(
      projection.toDisplay(restoreCaret.offset),
      displayStart,
      displayEnd,
      projection.text.length,
    ) ||
      (ownsBreak && restoreCaret.offset === end))
      ? restoreCaret.offset - start
      : undefined
  const faceCss = paragraphCss(face)
  const onBodyEdge = continuation || start > 0 || Boolean(listMarker)
  const font = useMemo(
    () =>
      fontFrom(paragraphFont(projection.paragraph, face, styles), displayStart),
    [projection, face, styles, displayStart],
  )
  const lines = useMemo(
    () =>
      wrapLines(
        displayText,
        face.run.fontSizePx ?? linePx,
        wrapWidthPx && wrapWidthPx > 0 ? wrapWidthPx : Number.POSITIVE_INFINITY,
        font,
        firstLineIndentPx(face, onBodyEdge),
      ),
    [displayText, face, font, linePx, wrapWidthPx, onBodyEdge],
  )
  const editorHeight = lines.length * linePx
  const holdsCaret =
    Boolean(editing) &&
    selected &&
    (restore !== undefined ||
      restoreCaret == null ||
      restoreCaret.paragraphId !== paragraph.id)
  const painted = useMemo(
    () =>
      holdsCaret &&
      Boolean(wrapWidthPx && wrapWidthPx > 0) &&
      needsPaintedCaret(projection.paragraph, face, styles)
        ? { overlay, lines }
        : undefined,
    [holdsCaret, wrapWidthPx, projection, face, styles, lines],
  )
  const adjacent =
    editing && holdsCaret && neighbors
      ? neighbors(paragraph.id, wrapWidthPx, drafts)
      : undefined
  const indentLeftPx = listMarker
    ? Math.max(0, listMarker.leftPx - listMarker.hangingPx)
    : (face.indentLeftPx ?? 0)
  const markerWidth = listMarker?.hangingPx ?? 0
  const paintSelection: ParagraphSelectionRange | undefined = selectionSegment
    ? {
        from: Math.max(selectionSegment.from, start),
        to: Math.min(selectionSegment.to, end),
      }
    : undefined
  const localSelection: ParagraphSelectionRange | undefined = paintSelection
    ? {
        from: paintSelection.from - start,
        to: paintSelection.to - start,
      }
    : undefined
  const selectionBinding: ParagraphSelectionBinding | undefined =
    selectionHandlers
      ? {
          ...selectionHandlers,
          range: selectionHandlers.active ? (localSelection ?? null) : null,
          focus:
            selectionHandlers.active &&
            restoreCaret?.paragraphId === paragraph.id
              ? restoreCaret.offset - start
              : null,
          onExtend: (focus, anchor) =>
            selectionHandlers.onExtend(
              toModelEndpoint(focus, paragraph.id, start),
              toModelEndpoint(anchor, paragraph.id, start),
            ),
          onDocumentEdge: (edge, anchor) =>
            selectionHandlers.onDocumentEdge(
              edge,
              anchor && toModelEndpoint(anchor, paragraph.id, start),
            ),
          onPasteText: selectionHandlers.onPasteText
            ? (text, from, to, point) =>
                selectionHandlers.onPasteText?.(
                  paragraph.id,
                  text,
                  start + from,
                  start + to,
                  point,
                )
            : undefined,
        }
      : undefined
  const runPaint = (
    <ParagraphRunPaint
      paragraph={projection.paragraph}
      hideText={editing && holdsCaret}
      toEditableOffset={projection.toEditable}
      drafts={drafts}
      changes={bucket}
      inlineSpans={projection.spans}
      runSources={projection.runSources}
      reviewable={!(editing && holdsCaret && paragraph.runs.length > 0)}
      styles={styles}
      face={face}
      start={displayStart}
      end={displayEnd}
      lines={lines}
      linePx={linePx}
      wrapWidthPx={wrapWidthPx}
      selection={
        paintSelection
          ? {
              from: projection.toDisplay(paintSelection.from, 'after'),
              to: projection.toDisplay(paintSelection.to, 'before'),
            }
          : undefined
      }
      linkOverlay={inlineLinkOverlay(projection, linkOverlay)}
      carets={carets}
      continuation={continuation}
      indentFirstPx={onBodyEdge ? 0 : (face.indentFirstPx ?? 0)}
      pageNumber={pageNumber}
      pageReferences={pageReferences}
    />
  )

  return (
    <div
      data-paragraph-id={paragraph.id}
      data-paragraph-from={start}
      data-paragraph-to={end}
      data-paragraph-story={story?.kind}
      data-paragraph-part={story?.partName}
      onClickCapture={(event) => {
        if (!review || !(event.target instanceof HTMLTextAreaElement)) return
        const at = displayStart + event.target.selectionStart
        const span = projection.spans.find(
          (item) => at >= item.from && at < item.to,
        )
        if (!span || span.pending) return
        event.stopPropagation()
        review.selectChange(span.change.id)
      }}
      aria-current={selected ? 'true' : undefined}
      aria-label={`Paragraph ${paragraph.id}`}
      className={cn(
        'relative w-full',
        face.align === 'left' && 'text-left',
        face.align === 'right' && 'text-right',
        face.align === 'center' && 'text-center',
        face.align === 'justify' && 'text-justify',
      )}
      style={{
        ...faceCss,
        ...(listMarker ? { textIndent: 0 } : {}),
        lineHeight: `${linePx}px`,
        marginTop: continuation || pageStart ? 0 : face.marginTopPx,
        paddingLeft: indentLeftPx + padLeftPx,
        paddingRight: (face.indentRightPx ?? 0) + padRightPx,
      }}
    >
      {continuation ? null : (
        <ParagraphPictures
          paragraph={paragraph}
          storyPartName={storyPartName}
          relationships={relationships}
          imageUrls={imageUrls}
          columnWidthPx={wrapWidthPx ?? 0}
          picture={picture}
        />
      )}
      <div
        className="flex min-h-[1em] w-full"
        style={{ textAlign: face.align ?? 'left', lineHeight: `${linePx}px` }}
      >
        {listMarker ? (
          <span
            className="shrink-0"
            style={{
              width: markerWidth,
              fontFamily: face.run.fontFamily,
              fontSize: face.run.fontSizePx,
              lineHeight: `${linePx}px`,
            }}
          >
            {!continuation && noteMark !== undefined && (
              <NoteLabel
                kind={noteKind}
                mark={noteMark}
                paragraphId={paragraph.id}
              />
            )}
            {!continuation && listMarker.text}
          </span>
        ) : noteMark !== undefined && !continuation ? (
          <NoteLabel
            kind={noteKind}
            mark={noteMark}
            paragraphId={paragraph.id}
          />
        ) : null}
        <div
          className="relative min-h-[1em] min-w-0 flex-1"
          data-paragraph-text
        >
          {editing &&
          holdsCaret &&
          !(
            paragraph.runs.length === 0 &&
            bucket.length > 0 &&
            projection.pointAt(projection.text.length) === undefined
          ) ? (
            <>
              {painted ? (
                <PaintedCaret {...painted} text={displayText} />
              ) : null}
              <div
                ref={overlay}
                data-caret-run-overlay
                className="pointer-events-none absolute inset-0"
              >
                {runPaint}
              </div>
              <ModelParagraphEditor
                paragraph={paragraph}
                projection={mapped}
                trackedDescription={inlineDescription(projection)}
                painted={painted}
                effective={effective}
                fullText={fullText}
                start={start}
                end={end}
                sliceText={sliceText}
                face={face}
                faceCss={faceCss}
                onBodyEdge={onBodyEdge}
                editorHeight={editorHeight}
                linePx={linePx}
                selected={holdsCaret}
                restoreCaret={restore}
                lines={
                  mapped
                    ? lines
                        .map((line) => ({
                          text: sliceText.slice(
                            mapped.toEditable(line.from),
                            mapped.toEditable(line.to),
                          ),
                          from: mapped.toEditable(line.from),
                          to: mapped.toEditable(line.to),
                        }))
                        .filter(
                          (line, index, all) =>
                            line.to > line.from ||
                            (index === all.length - 1 &&
                              line.to === sliceText.length),
                        )
                    : lines
                }
                previous={adjacent?.previous}
                next={adjacent?.next}
                previousCell={adjacent?.previousCell}
                nextCell={adjacent?.nextCell}
                onMoveCell={onSelectParagraph}
                verticalCaret={verticalCaret}
                selection={selectionBinding}
                onFocusParagraph={
                  onFocusParagraph
                    ? () => onFocusParagraph(paragraph.id)
                    : undefined
                }
                onMoveCaret={onMoveCaret}
                onTextSelection={(localStart, localEnd, direction) =>
                  onTextSelection?.(
                    paragraph.id,
                    start + localStart,
                    start + localEnd,
                    direction,
                  )
                }
                onSelect={(local) =>
                  local == null
                    ? onSelectParagraph(paragraph.id)
                    : onSelectParagraph(paragraph.id, start + local)
                }
                onWordEdit={onWordEdit}
                onRunTextChange={onRunTextChange}
                onJoinPrevious={onJoinPrevious}
                onDeleteParagraph={onDeleteParagraph}
                onInsertParagraph={onInsertParagraph}
              />
            </>
          ) : (
            runPaint
          )}
        </div>
      </div>
    </div>
  )
}
