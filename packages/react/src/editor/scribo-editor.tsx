import { useMemo, useState, type ReactNode } from 'react'
import { normaliseEditText, type DocumentModelWire } from '@scribo/contracts'
import {
  applyWordEdit,
  documentDefaultFace,
  documentNotes,
  documentStory,
  editingStoryFor,
  emptyEditorState,
  joinIntoPrevious,
  layoutDocument,
  pageReferenceMap,
  paragraphPlainText,
  rulerContextFor,
  storyBlocks,
  type EditorState,
} from '@scribo/core'
import { Badge, Button } from '../ui'
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  FileDoc,
  FloppyDisk,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Ruler,
} from '../ui/icons'
import { useLatestCallback } from '../use-latest-callback'
import { DocumentDesk, DocumentPage, DocumentPrintStyle } from './document-page'
import { DocumentRuler } from './document-ruler'
import { FootnoteNavigation } from './footnote-navigation'
import type { ParagraphWordEdit } from './model-paragraph'
import { DocumentModelPage } from './model-view'

type EditingKind = 'document' | 'header' | 'footer' | 'footnotes'

type EditorSession = {
  model: DocumentModelWire
  editor: EditorState
}

const EMPTY_EDITOR_STATE = emptyEditorState()
const EMPTY_IMAGE_URLS: Record<string, string> = {}
const MIN_ZOOM = 50
const MAX_ZOOM = 200
const ZOOM_STEP = 10

function newDraftId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `draft-${String(Date.now())}-${Math.random().toString(36).slice(2)}`
}

export interface ScriboEditorProps {
  model: DocumentModelWire
  title?: string
  zoom?: number
  onZoomChange?: (zoom: number) => void
  readOnly?: boolean
  showRuler?: boolean
  onToggleRuler?: () => void
  onWordEdit?: (edit: ParagraphWordEdit) => void
  onRunTextChange?: (runId: string, text: string) => void
  onSave?: () => void
  canSave?: boolean
  saving?: boolean
  onUndo?: () => void
  canUndo?: boolean
  onRedo?: () => void
  canRedo?: boolean
  onDownload?: () => void
  onSimulateStaleEdit?: () => void
  toolbarExtras?: ReactNode
  sidePanel?: ReactNode
  statusBarText?: string
}

export function ScriboEditor({
  model,
  title,
  zoom,
  onZoomChange,
  readOnly = false,
  showRuler,
  onToggleRuler,
  onWordEdit,
  onRunTextChange,
  onSave,
  canSave = true,
  saving = false,
  onUndo,
  canUndo = false,
  onRedo,
  canRedo = false,
  onDownload,
  onSimulateStaleEdit,
  toolbarExtras,
  sidePanel,
  statusBarText,
}: ScriboEditorProps) {
  const [session, setSession] = useState<EditorSession>(() => ({
    model,
    editor: EMPTY_EDITOR_STATE,
  }))
  const [selectedParagraphId, setSelectedParagraphId] = useState<string | null>(
    null,
  )
  const [restoreCaret, setRestoreCaret] = useState<{
    paragraphId: string
    offset: number
  } | null>(null)
  const [editingKind, setEditingKind] = useState<EditingKind>('document')
  const [internalRuler, setInternalRuler] = useState(true)
  const [internalZoom, setInternalZoom] = useState(100)

  // When the parent supplies a new model, its content supersedes local drafts.
  const editorState =
    session.model === model ? session.editor : EMPTY_EDITOR_STATE

  const currentZoom = clampZoom(zoom ?? internalZoom)
  const rulerShown = showRuler ?? internalRuler

  const changeZoom = useLatestCallback((delta: number) => {
    const next = clampZoom(currentZoom + delta)
    if (zoom === undefined) setInternalZoom(next)
    onZoomChange?.(next)
  })

  const setZoom = useLatestCallback((next: number) => {
    const clamped = clampZoom(next)
    if (zoom === undefined) setInternalZoom(clamped)
    onZoomChange?.(clamped)
  })

  const toggleRuler = useLatestCallback(() => {
    if (showRuler === undefined) setInternalRuler((value) => !value)
    onToggleRuler?.()
  })

  const commitEditorState = useLatestCallback((next: EditorState) => {
    setSession({ model, editor: next })
  })

  const selectParagraph = useLatestCallback(
    (paragraphId: string, offset?: number) => {
      setSelectedParagraphId(paragraphId)
      if (offset !== undefined) {
        setRestoreCaret({ paragraphId, offset })
      }
    },
  )

  const focusParagraph = useLatestCallback((paragraphId: string) => {
    setSelectedParagraphId(paragraphId)
  })

  const moveCaret = useLatestCallback((paragraphId: string, offset: number) => {
    setSelectedParagraphId(paragraphId)
    setRestoreCaret({ paragraphId, offset })
  })

  const handleWordEdit = useLatestCallback((edit: ParagraphWordEdit) => {
    if (readOnly) return
    const result = applyWordEdit(model, editorState, edit, newDraftId())
    if (result) {
      commitEditorState(result.state)
      setSelectedParagraphId(result.caret.paragraphId)
      setRestoreCaret({
        paragraphId: result.caret.paragraphId,
        offset: result.caret.offset,
      })
    }
    onWordEdit?.(edit)
  })

  const handleRunTextChange = useLatestCallback(
    (runId: string, text: string) => {
      if (readOnly) return
      const nextText = normaliseEditText(text)
      commitEditorState({
        ...editorState,
        drafts: { ...editorState.drafts, [runId]: nextText },
      })
      onRunTextChange?.(runId, text)
    },
  )

  const handleInsertTextChange = useLatestCallback(
    (clientId: string, text: string) => {
      if (readOnly) return
      const nextText = normaliseEditText(text)
      commitEditorState({
        ...editorState,
        inserts: editorState.inserts.map((item) =>
          item.clientId === clientId
            ? { ...item, text: nextText, runs: undefined }
            : item,
        ),
      })
    },
  )

  const handleInsertParagraph = useLatestCallback(
    (afterParagraphId: string) => {
      if (readOnly) return
      const clientId = newDraftId()
      commitEditorState({
        ...editorState,
        inserts: [
          ...editorState.inserts,
          { clientId, afterParagraphId, text: '' },
        ],
      })
      setSelectedParagraphId(clientId)
      setRestoreCaret({ paragraphId: clientId, offset: 0 })
    },
  )

  const handleDeleteParagraph = useLatestCallback((paragraphId: string) => {
    if (readOnly) return
    if (editorState.inserts.some((item) => item.clientId === paragraphId)) {
      commitEditorState({
        ...editorState,
        inserts: editorState.inserts.filter(
          (item) => item.clientId !== paragraphId,
        ),
      })
      return
    }
    if (editorState.deletedParagraphIds.includes(paragraphId)) return
    commitEditorState({
      ...editorState,
      deletedParagraphIds: [...editorState.deletedParagraphIds, paragraphId],
    })
  })

  const handleJoinPrevious = useLatestCallback((paragraphId: string) => {
    if (readOnly) return false
    const result = joinIntoPrevious(model, editorState, paragraphId)
    if (!result) return false
    commitEditorState(result.state)
    setSelectedParagraphId(result.caret.paragraphId)
    setRestoreCaret({
      paragraphId: result.caret.paragraphId,
      offset: result.caret.offset,
    })
    return true
  })

  const openNote = useLatestCallback((paragraphId: string) => {
    if (readOnly) return
    setEditingKind('footnotes')
    setSelectedParagraphId(paragraphId)
    setRestoreCaret({ paragraphId, offset: 0 })
  })

  const closeMarginEditing = useLatestCallback(() => {
    setEditingKind('document')
  })

  const blocks = useMemo(() => {
    const story = documentStory(model)
    if (!story) return undefined
    const source = storyBlocks(story)
    if (editorState.deletedParagraphIds.length === 0) return source
    const deleted = new Set(editorState.deletedParagraphIds)
    return source.filter(
      (block) => block.type !== 'paragraph' || !deleted.has(block.paragraph.id),
    )
  }, [model, editorState.deletedParagraphIds])

  const pages = useMemo(
    () =>
      layoutDocument(
        model,
        editorState.drafts,
        editorState.inserts,
        editorState.extraRuns,
        blocks,
      ),
    [
      model,
      editorState.drafts,
      editorState.inserts,
      editorState.extraRuns,
      blocks,
    ],
  )

  const pageReferences = useMemo(
    () => pageReferenceMap(model, pages),
    [model, pages],
  )

  const ruler = useMemo(
    () =>
      rulerContextFor({
        pages,
        painted: model,
        paragraphId: selectedParagraphId,
      }),
    [pages, model, selectedParagraphId],
  )

  const fontFamily = useMemo(
    () => documentDefaultFace(model.styles).fontFamily,
    [model.styles],
  )

  const counts = useMemo(() => {
    const story = documentStory(model)
    const paragraphs = story?.paragraphs ?? []
    let words = 0
    for (const paragraph of paragraphs) {
      const text = paragraphPlainText(paragraph, editorState.drafts).trim()
      if (text.length > 0) words += text.split(/\s+/u).length
    }
    const notes = documentNotes(model)
    return {
      pages: pages.length,
      paragraphs: paragraphs.length,
      words,
      changes: model.changes.length,
      comments: model.comments.length,
      footnotes: notes.filter((note) => note.kind === 'footnote').length,
    }
  }, [model, pages.length, editorState.drafts])

  const marginEditing =
    readOnly || editingKind === 'document'
      ? undefined
      : editingStoryFor(model, editingKind)

  const wordEditHandler = readOnly
    ? undefined
    : onWordEdit !== undefined || onRunTextChange === undefined
      ? handleWordEdit
      : undefined

  return (
    <section
      data-scribo-editor
      aria-label={title ?? 'Document editor'}
      className="relative flex h-full min-h-0 flex-col overflow-hidden bg-surface text-ink"
    >
      <header
        data-editor-toolbar
        className="scribo-ribbon flex flex-wrap items-center gap-2 px-3 py-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileDoc size={16} aria-hidden={true} />
          <h2 className="truncate text-item font-semibold">
            {title ?? 'Document'}
          </h2>
        </div>
        <div
          className="scribo-ribbon-group flex items-center gap-1"
          role="group"
          aria-label="File actions"
        >
          <Button
            variant="primary"
            size="sm"
            aria-label="Save"
            title="Save"
            iconStart={<FloppyDisk size={14} />}
            loading={saving}
            disabled={!onSave || !canSave || saving}
            onClick={onSave}
          >
            Save
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Undo"
            title="Undo"
            iconStart={<ArrowCounterClockwise size={14} />}
            disabled={!onUndo || !canUndo}
            onClick={onUndo}
          />
          <Button
            variant="ghost"
            size="sm"
            aria-label="Redo"
            title="Redo"
            iconStart={<ArrowClockwise size={14} />}
            disabled={!onRedo || !canRedo}
            onClick={onRedo}
          />
          <Button
            variant="ghost"
            size="sm"
            aria-label="Download"
            title="Download"
            iconStart={<FileDoc size={14} />}
            disabled={!onDownload}
            onClick={onDownload}
          >
            Download
          </Button>
        </div>
        <div
          className="scribo-ribbon-group flex items-center gap-1"
          role="group"
          aria-label="View"
        >
          <Button
            variant={rulerShown ? 'secondary' : 'ghost'}
            size="sm"
            aria-label="Toggle ruler"
            aria-pressed={rulerShown}
            title="Toggle ruler"
            iconStart={<Ruler size={14} />}
            onClick={toggleRuler}
          >
            Ruler
          </Button>
          <Badge
            tone={counts.changes > 0 ? 'warning' : 'neutral'}
            title={`${String(counts.changes)} tracked changes`}
          >
            {counts.changes} tracked{' '}
            {counts.changes === 1 ? 'change' : 'changes'}
          </Badge>
        </div>
        <div className="flex flex-1 items-center justify-end gap-2">
          {onSimulateStaleEdit ? (
            <Button
              variant="ghost"
              size="sm"
              title="Simulate a stale edit"
              onClick={onSimulateStaleEdit}
            >
              Simulate stale edit
            </Button>
          ) : null}
          {toolbarExtras}
          <div
            className="scribo-ribbon-group flex items-center gap-1"
            role="group"
            aria-label="Zoom"
          >
            <Button
              variant="ghost"
              size="sm"
              aria-label="Zoom out"
              title="Zoom out"
              iconStart={<MagnifyingGlassMinus size={14} />}
              disabled={currentZoom <= MIN_ZOOM}
              onClick={() => changeZoom(-ZOOM_STEP)}
            />
            <Button
              variant="ghost"
              size="sm"
              aria-label="Reset zoom to 100%"
              title="Reset zoom to 100%"
              className="min-w-12 tabular-nums"
              onClick={() => setZoom(100)}
            >
              {currentZoom}%
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Zoom in"
              title="Zoom in"
              iconStart={<MagnifyingGlassPlus size={14} />}
              disabled={currentZoom >= MAX_ZOOM}
              onClick={() => changeZoom(ZOOM_STEP)}
            />
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 items-stretch overflow-hidden">
        <DocumentDesk paperWidth={pages[0]?.box.widthPx ?? null}>
          <div className="flex w-full min-w-0 flex-col items-center gap-6">
            {rulerShown && ruler ? (
              <div className="flex w-full justify-center">
                <DocumentRuler
                  geometry={ruler.geometry}
                  face={ruler.face}
                  list={ruler.list}
                  zoom={currentZoom}
                />
              </div>
            ) : null}
            <FootnoteNavigation
              model={model}
              onOpen={openNote}
              onClose={closeMarginEditing}
            >
              {pages.map((laid, index) => (
                <DocumentPage
                  key={`page-${index + 1}`}
                  pageIndex={index}
                  zoom={currentZoom}
                  width={laid.box.widthPx}
                  height={laid.box.heightPx}
                  fontFamily={fontFamily}
                >
                  <DocumentModelPage
                    model={model}
                    marginEditing={marginEditing}
                    onExitMarginEditing={closeMarginEditing}
                    onOpenNoteEditing={openNote}
                    pageNumber={index + 1}
                    pageReferences={pageReferences}
                    pageBlocks={laid.blocks}
                    pageFloats={laid.floats}
                    pageTextBoxes={laid.textBoxes}
                    pageLayout={laid}
                    selectedParagraphId={selectedParagraphId}
                    onSelectParagraph={selectParagraph}
                    drafts={editorState.drafts}
                    onRunTextChange={handleRunTextChange}
                    editing={!readOnly}
                    inserts={editorState.inserts}
                    deletedParagraphIds={editorState.deletedParagraphIds}
                    extraRuns={editorState.extraRuns}
                    onInsertTextChange={handleInsertTextChange}
                    onInsertParagraph={handleInsertParagraph}
                    onDeleteParagraph={handleDeleteParagraph}
                    onJoinPrevious={handleJoinPrevious}
                    onWordEdit={wordEditHandler}
                    restoreCaret={restoreCaret}
                    imageUrls={EMPTY_IMAGE_URLS}
                    onFocusParagraph={focusParagraph}
                    onMoveCaret={moveCaret}
                  />
                </DocumentPage>
              ))}
            </FootnoteNavigation>
          </div>
        </DocumentDesk>
        {sidePanel ? (
          <aside
            className="scribo-panel overflow-hidden"
            data-print-hide
            aria-label="Side panel"
            style={{
              borderLeft: '1px solid var(--scribo-line)',
              maxHeight: '100%',
            }}
          >
            {sidePanel}
          </aside>
        ) : null}
      </div>

      <DocumentPrintStyle box={pages[0]?.box} />

      <footer
        className="scribo-status-bar"
        data-document-status-bar
        aria-label="Document status"
      >
        <span>
          {counts.pages} {counts.pages === 1 ? 'page' : 'pages'}
        </span>
        <span>
          {counts.paragraphs}{' '}
          {counts.paragraphs === 1 ? 'paragraph' : 'paragraphs'}
        </span>
        <span>
          {counts.words} {counts.words === 1 ? 'word' : 'words'}
        </span>
        <span>
          {counts.changes} tracked {counts.changes === 1 ? 'change' : 'changes'}
        </span>
        <span>
          {counts.comments} {counts.comments === 1 ? 'comment' : 'comments'}
        </span>
        <span>
          {counts.footnotes} {counts.footnotes === 1 ? 'footnote' : 'footnotes'}
        </span>
        {statusBarText ? (
          <span className="ms-auto truncate" title={statusBarText}>
            {statusBarText}
          </span>
        ) : null}
        <span
          className={statusBarText ? 'tabular-nums' : 'ms-auto tabular-nums'}
        >
          {currentZoom}%
        </span>
      </footer>
    </section>
  )
}

function clampZoom(value: number) {
  if (!Number.isFinite(value)) return 100
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value)))
}
