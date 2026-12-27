import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import {
  normaliseEditText,
  type DocumentEditOperation,
  type DocumentImportedComment,
  type DocumentModelWire,
} from '@scribo/contracts'
import {
  formatShortcut,
  shortcutAttribute,
  applyInsertEmphasis,
  applyPasteText,
  applyReplaceSegments,
  applyWordEdit,
  blockText,
  carryEmphasis,
  collectEditOperations,
  commentThreads,
  documentDefaultFace,
  documentFormatToolbar,
  documentNotes,
  documentStory,
  downloadPlainText,
  editableOrInsertParagraph,
  editingStoryFor,
  editingStoryOfFlowId,
  emptyEditorState,
  emptyFormatDrafts,
  footnoteReference,
  formattedInserts,
  formattedModel,
  formattedParagraphDraft,
  inheritParagraphFormat,
  insertPlainText,
  isListItem,
  isPrimaryModifier,
  holdsTrackedChanges,
  joinIntoPrevious,
  nextParagraphId,
  layoutDocument,
  modelPlainText,
  modelWithPendingParagraphs,
  pageReferenceMap,
  paragraphInCleanCopy,
  paragraphPlainText,
  rulerContextFor,
  splitNeedsDocument,
  wordEditJoinRefusal,
  storyBlocks,
  storyBlocksWithInserts,
  storyFlowOrder,
  storyFlowParagraphIds,
  movedOffset,
  type EditorDraft,
  wordEditSpan,
  type CleanCopy,
  type EditorCaret,
  type EditorResult,
  type EditSpan,
  type EditorState,
  type EmphasisPatch,
  type FormatDrafts,
  type FormatTarget,
  type HistoryEdit,
  type InsertionPlace,
  type ParagraphRange,
} from '@scribo/core'
import {
  ListBullets,
  ListNumbers,
  TextAa,
  TextAlignCenter,
  TextAlignJustify,
  TextAlignLeft,
  TextAlignRight,
  TextB,
  TextItalic,
  TextStrikethrough,
  TextUnderline,
  TreeStructure,
} from '../ui/icons'
import {
  useWorkspaceDraftHistory,
  type WorkspaceDraftSnapshot,
} from '../document-editor-history'
import { useLatestCallback } from '../use-latest-callback'
import { useBrowserLayoutEffect } from '../use-browser-layout-effect'
import { savedParagraphId } from '../caret-lineage'
import { DocumentDesk, DocumentPage, DocumentPrintStyle } from './document-page'
import { DocumentRuler, DocumentVerticalRuler } from './document-ruler'
import { EditorSidePanel } from './editor-side-panel'
import {
  clampSidePanelWidth,
  SIDE_PANEL_DEFAULT_WIDTH,
} from './side-panel-width'
import {
  clampZoom,
  computeFitLayout,
  formatZoom,
  MAX_ZOOM,
  MIN_ZOOM,
  VIEWER_MIN_ZOOM,
  type ZoomMode,
} from './zoom'
import { FootnoteNavigation } from './footnote-navigation'
import type { ParagraphWordEdit } from './model-paragraph'
import { DocumentModelPage } from './model-view'
import type { KeptParagraph } from './model-page-blocks'
import {
  EditorFormattingPanel,
  FONT_COLOURS,
  FONT_FAMILY_OPTIONS,
  FONT_SIZE_OPTIONS,
  fontColourSelectValue,
} from './editor-formatting-panel'
import { EditorRibbon } from './editor-ribbon'
import {
  editorMenus,
  FORMATTING_PANEL_SHORTCUT,
  viewerMenus,
  type EditorChromeActions,
  type EditorChromeProps,
  type EditorMenuId,
} from './editor-commands'
import type { DocumentFindToolbar, DocumentFormatToolbar } from './ribbon-types'
import { EditorFindBar, focusFindField } from './editor-find-bar'
import { EditorCommandPalette } from './editor-command-palette'
import {
  EditorSelectionToolbar,
  type SelectionToolbarPosition,
} from './editor-selection-toolbar'
import { EditorIconButton, EditorSelect } from './editor-controls'
import { refocusCaret, revealParagraph } from './document-actions'
import { ChangesPanel } from './changes-panel'
import { useCommentMarks } from './comment-marks'
import { CommentsPanel } from './comments-panel'
import { InlineChangeReview } from './inline-change-review'
import { useChangeReview } from './use-change-review'
import { commentMarks, useComments } from './use-comments'
import { useHiddenChanges } from './use-hidden-changes'
import { useSpelling } from './spelling'
import { useToolbarLayout } from './toolbar-layout'
import { useDocumentSelection } from './use-document-selection'
import { useFormattingPanel } from './use-formatting-panel'
import {
  describeSelection,
  revealOffsets,
  sameSelection,
  type EditorRevealTarget,
  type EditorSelection,
  type ScriboEditorHandle,
} from './editor-selection'
import { useEditorInsertions } from './use-editor-insertions'
import type { EditorWorkingCopy } from '../use-working-copy'

type EditingKind = 'document' | 'header' | 'footer' | 'footnotes'

type EditorSession = {
  model: DocumentModelWire
  editor: EditorState
  format: FormatDrafts
}

type SelectionState = {
  paragraphId: string
  from: number
  to: number
}

type FindMatch = {
  paragraphId: string
  from: number
  to: number
}

const EMPTY_EDITOR_STATE = emptyEditorState()
const EMPTY_FORMAT = emptyFormatDrafts

function draftSnapshot(
  { model, editor, format }: EditorSession,
  caret: EditorCaret | null,
): WorkspaceDraftSnapshot {
  return {
    ...editor,
    model,
    ...(caret ? { caret } : {}),
    format,
    breaks: [],
    structures: [],
    trackedRejections: [],
  }
}

/** Where the paragraph being edited, and a place in it, are in a new model. */
function selectionAfterSave(
  before: EditorSession,
  after: EditorSession,
  paragraphId: string,
) {
  const part = editingStoryOfFlowId(
    before.model,
    before.editor.inserts,
    paragraphId,
  )?.partName
  const order = ({ model, editor }: EditorSession) =>
    storyFlowParagraphIds(
      model.stories.find((story) => story.partName === part) ??
        documentStory(model),
      editor.inserts,
      editor.deletedParagraphIds,
    )
  const ids = order(after)
  const saved = savedParagraphId(paragraphId, order(before), ids)
  if (!saved) return undefined
  const was = blockText(before.model, before.editor, paragraphId)
  const now = blockText(after.model, after.editor, saved)
  return {
    paragraphId: saved,
    ids,
    moved: (offset: number) => movedOffset(was, now, offset),
  }
}

const CANNOT_SPLIT =
  'This paragraph can’t be split before a footnote, comment, picture or break here.'
const CANNOT_SPLIT_TRACKED =
  'Accept or reject the tracked changes in this paragraph before splitting it here.'
const CANNOT_JOIN =
  'These paragraphs can’t be joined because of where they are, such as at the edge of a table or contents list.'
const LEFT_APART =
  'The words were deleted, but what is left on each side couldn’t be joined.'
const LEFT_APART_TRACKED =
  'The words were replaced. To join what is left on each side, delete the paragraph break between them.'
const CANNOT_PASTE_LINES =
  'Several paragraphs can’t be pasted before a footnote, comment, picture or break. Press Enter first.'
const EMPTY_IMAGE_URLS: Record<string, string> = {}
// Horizontal desk padding per side. Fit-to-width gives this up, down to the
// minimum, before it reduces the zoom.
const DESK_PADDING_X = 24
const DESK_MIN_PADDING_X = 24
const WEB_DESK_MIN_PADDING_X = 4
const WEB_PAGE_INSET_PX = 18
// The 20px vertical ruler and the 8px gap beside it. The horizontal ruler
// uses a matching 28px inset.
const RULER_CHROME_WIDTH = 28

function newDraftId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `draft-${String(Date.now())}-${Math.random().toString(36).slice(2)}`
}

function useDeskWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState<number | null>(null)
  const [scrollbarWidth, setScrollbarWidth] = useState(0)
  useEffect(() => {
    const node = ref.current
    if (!node) return undefined
    let frame: number | null = null
    const measure = () => {
      frame = null
      setWidth(node.offsetWidth)
      setScrollbarWidth(node.offsetWidth - node.clientWidth)
    }
    const schedule = () => {
      if (typeof requestAnimationFrame !== 'function') {
        measure()
        return
      }
      if (frame !== null) return
      frame = requestAnimationFrame(measure)
    }
    measure()
    const onResize = () => schedule()
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', onResize)
    }
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(schedule)
      observer.observe(node)
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onResize)
      }
      observer?.disconnect()
      if (frame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frame)
      }
    }
  }, [ref])
  return { width, scrollbarWidth }
}

function useZoomScrollAnchor(
  deskRef: RefObject<HTMLElement | null>,
  zoom: number,
) {
  const anchor = useRef({ zoom, scrollTop: 0 })
  useEffect(() => {
    const desk = deskRef.current
    if (!desk) return undefined
    anchor.current.scrollTop = desk.scrollTop
    const onScroll = () => {
      anchor.current.scrollTop = desk.scrollTop
    }
    desk.addEventListener('scroll', onScroll, { passive: true })
    return () => desk.removeEventListener('scroll', onScroll)
  }, [deskRef])
  useBrowserLayoutEffect(() => {
    const desk = deskRef.current
    if (!desk) return
    const previous = anchor.current
    if (previous.zoom !== zoom && previous.scrollTop > 0) {
      // Print layout scales linearly with zoom; preserving the ratio keeps the
      // same document position visible as the effective zoom changes.
      desk.scrollTop = previous.scrollTop * (zoom / previous.zoom)
    }
    anchor.current = { zoom, scrollTop: desk.scrollTop }
  }, [deskRef, zoom])
}

/** The word a position is inside of, not one it is only at the edge of. */
function wordAround(text: string, offset: number) {
  const before =
    /[\p{L}\p{N}\p{M}_'’]*$/u.exec(text.slice(0, offset))?.[0] ?? ''
  const after = /^[\p{L}\p{N}\p{M}_'’]*/u.exec(text.slice(offset))?.[0] ?? ''
  return before && after
    ? { from: offset - before.length, to: offset + after.length }
    : undefined
}

function safeCssEscape(value: string) {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value)
  }
  return value.replace(/["\\]/gu, '\\$&')
}

function findMatchesInText(
  paragraphId: string,
  text: string,
  query: string,
  options: { matchCase: boolean; wholeWord: boolean },
): FindMatch[] {
  if (query.length === 0) return []
  const haystack = options.matchCase ? text : text.toLowerCase()
  const needle = options.matchCase ? query : query.toLowerCase()
  const matches: FindMatch[] = []
  let from = 0
  while (from <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, from)
    if (index === -1) break
    const before = index === 0 ? '' : (text[index - 1] ?? '')
    const after = text[index + needle.length] ?? ''
    const wholeWordOk =
      !options.wholeWord || (!/\w/u.test(before) && !/\w/u.test(after))
    if (wholeWordOk) {
      matches.push({
        paragraphId,
        from: index,
        to: index + needle.length,
      })
    }
    from = index + Math.max(1, needle.length)
  }
  return matches
}

function safeBaseName(title: string | undefined) {
  const raw = (title ?? 'document').trim()
  const base = raw.length > 0 ? raw : 'document'
  return base.replace(/[\\/:*?"<>|]+/gu, '-')
}

export interface ScriboEditorProps {
  model: DocumentModelWire
  title?: string
  zoom?: number
  onZoomChange?: (zoom: number) => void
  zoomMode?: ZoomMode
  onZoomModeChange?: (mode: ZoomMode) => void
  initialView?: 'print' | 'web'
  readOnly?: boolean
  /**
   * With `readOnly`, show a viewer's toolbar instead of the editing one: zoom,
   * Find and the host's download, with every editing command and menu gone.
   * The saved toolbar layout is neither used nor overwritten. Ignored on its
   * own, and ignored unless `readOnly` is on.
   */
  viewerToolbar?: boolean
  showRuler?: boolean
  onToggleRuler?: () => void
  onWordEdit?: (edit: ParagraphWordEdit) => void
  onRunTextChange?: (runId: string, text: string) => void
  /**
   * Every unsaved edit, as the complete list to save against `model`. Called
   * with the full list each time it changes, and an empty one when there is
   * nothing to save. `draft` holds the same edits for `initialDraft`.
   */
  onApplyOperations?: (
    operations: DocumentEditOperation[],
    draft: EditorDraft,
  ) => void
  /** Unsaved edits to `model` to carry on from. Read once, on mounting. */
  initialDraft?: EditorDraft
  /**
   * Unsaved edits to a new `model`, read when `model` changes. The new model
   * starts with none otherwise. After a save, pass what `rebaseDraft` gives, so
   * a person can type while the save is under way.
   */
  replacementDraft?: EditorDraft
  /**
   * Applies breaks, tables, notes, citations and pictures before saving; the
   * Insert commands are off without it. Pass its `model` as `model`.
   */
  workingCopy?: EditorWorkingCopy
  /** Whether saved edits should be recorded as tracked changes. */
  trackChanges?: boolean
  /** Without it the host cannot track edits, and the control is off. */
  /** Whose name goes on tracked changes made while deciding on others. */
  author?: string
  onTrackChangesChange?: (on: boolean) => void
  onSave?: () => void
  canSave?: boolean
  saving?: boolean
  /** Leave out `onUndo` and `onRedo` to use the editor's own history. */
  onUndo?: () => void
  canUndo?: boolean
  onRedo?: () => void
  canRedo?: boolean
  onOpen?: () => void
  onSaveAs?: () => void
  onDownload?: () => void
  versionLabel?: string
  /** Marks the File tab in the narrow ribbon, which has no room for `versionLabel`. */
  unsaved?: boolean
  canInsertAuthority?: boolean
  sidePanel?: ReactNode
  sidePanelOpen?: boolean
  onToggleSidePanel?: () => void
  sidePanelWidth?: number
  onSidePanelWidthChange?: (width: number) => void
  infoOpen?: boolean
  onToggleInfo?: () => void
  statusBarText?: string
  /** Hide the ribbon's title when the host page already shows it. */
  showTitle?: boolean
  /** Controls for the Review tab supplied by the host instead of the default review commands. */
  reviewTools?: readonly ReactNode[]
  /** The ribbon tab open first. */
  defaultTab?: EditorMenuId
  /** Tracked changes the host marks as chosen in the document. */
  activeChangeIds?: readonly string[]
  /** A tracked change was chosen in the document. */
  onSelectChange?: (changeId: string) => void
  /** The arrow keys move from one tracked change to the next. */
  onMoveChange?: (fromChangeId: string, direction: -1 | 1) => void
  /** A comment mark was chosen in the document. */
  onSelectComment?: (commentId: string) => void
  /** Comments supplied by the host to mark in the document. */
  externalComments?: readonly DocumentImportedComment[]
  /** The comment the host marks as chosen. */
  activeCommentId?: string
  /** Status-bar review counts when the host keeps or groups the review itself. */
  reviewCounts?: { readonly changes: number; readonly comments: number }
  onOpenReview?: (kind: 'change' | 'comment') => void
  /** Called when the caret or selection moves, with null once nothing in the document is chosen. */
  onSelectionChange?: (selection: EditorSelection | null) => void
  /** Lets the host call `reveal` to show a paragraph or a passage in it. */
  ref?: Ref<ScriboEditorHandle>
}

export function ScriboEditor({
  model,
  title,
  zoom,
  onZoomChange,
  zoomMode,
  onZoomModeChange,
  initialView = 'print',
  readOnly: hostReadOnly = false,
  viewerToolbar = false,
  showRuler,
  onToggleRuler,
  onWordEdit,
  onRunTextChange,
  onApplyOperations,
  initialDraft,
  replacementDraft,
  workingCopy,
  trackChanges = false,
  onTrackChangesChange,
  author,
  onSave,
  canSave = true,
  onOpen,
  onSaveAs,
  saving = false,
  onUndo,
  canUndo = false,
  onRedo,
  canRedo = false,
  onDownload,
  versionLabel,
  unsaved,
  canInsertAuthority,
  sidePanel,
  sidePanelOpen,
  onToggleSidePanel,
  sidePanelWidth,
  onSidePanelWidthChange,
  infoOpen,
  onToggleInfo,
  statusBarText,
  showTitle = true,
  reviewTools,
  defaultTab,
  activeChangeIds,
  onSelectChange,
  onMoveChange,
  onSelectComment,
  externalComments,
  activeCommentId,
  reviewCounts,
  onOpenReview,
  onSelectionChange,
  ref,
}: ScriboEditorProps) {
  const [changesHidden, setChangesHidden] = useState(false)
  const readOnly = hostReadOnly || changesHidden
  const viewerChrome = hostReadOnly && viewerToolbar
  const zoomFloor = viewerChrome ? VIEWER_MIN_ZOOM : MIN_ZOOM
  const [session, setSession] = useState<EditorSession>(() => ({
    model,
    editor: initialDraft?.editor ?? EMPTY_EDITOR_STATE,
    format: initialDraft?.format ?? EMPTY_FORMAT,
  }))
  const [selectedParagraphId, setSelectedParagraphId] = useState<string | null>(
    () => documentStory(model)?.paragraphs[0]?.id ?? null,
  )
  const firstParagraphId = useMemo(
    () => documentStory(model)?.paragraphs[0]?.id ?? null,
    [model],
  )
  const [restoreCaret, setRestoreCaret] = useState<{
    paragraphId: string
    offset: number
  } | null>(null)
  const [fieldSelection, setFieldSelection] = useState<SelectionState | null>(
    null,
  )
  const [typingFormat, setTypingFormat] = useState<
    (EditorCaret & { patch: EmphasisPatch }) | null
  >(null)
  const [keptParagraph, setKeptParagraph] = useState<KeptParagraph>()
  const [notice, setNotice] = useState<string | null>(null)
  const [editingKind, setEditingKind] = useState<EditingKind>('document')
  const [internalRuler, setInternalRuler] = useState(false)
  const [internalZoom, setInternalZoom] = useState(100)
  const [internalZoomMode, setInternalZoomMode] =
    useState<ZoomMode>('fit-width')
  const [internalPanelWidth, setInternalPanelWidth] = useState(
    SIDE_PANEL_DEFAULT_WIDTH,
  )
  const [view, setView] = useState<'print' | 'web'>(initialView)
  const [spelling, setSpelling] = useSpelling()
  const [internalNavOpen, setInternalNavOpen] = useState(true)
  const [reviewPanel, setReviewPanel] = useState<'changes' | 'comments' | null>(
    null,
  )
  const toggleReviewPanel = (panel: 'changes' | 'comments') =>
    setReviewPanel((current) => (current === panel ? null : panel))
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findOptions, setFindOptions] = useState({
    matchCase: false,
    wholeWord: false,
  })
  const [replaceText, setReplaceText] = useState('')
  const [findIndex, setFindIndex] = useState<number | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const rootRef = useRef<HTMLElement | null>(null)
  const formattingPanel = useFormattingPanel(rootRef)
  const [selectionPosition, setSelectionPosition] =
    useState<SelectionToolbarPosition | null>(null)
  const [toolbarLayout, setToolbarLayout] = useToolbarLayout()
  const deskRef = useRef<HTMLDivElement | null>(null)
  const plainPaste = useRef(false)
  const { width: deskWidth, scrollbarWidth } = useDeskWidth(deskRef)

  // When the parent supplies a new model, its content supersedes local drafts.
  const currentSession =
    session.model === model
      ? session
      : {
          model,
          editor: replacementDraft?.editor ?? EMPTY_EDITOR_STATE,
          format: replacementDraft?.format ?? EMPTY_FORMAT,
        }
  const editorState = currentSession.editor
  const formatDrafts = currentSession.format

  const requestedZoom = clampZoom(zoom ?? internalZoom, zoomFloor)
  const activeZoomMode = zoomMode ?? internalZoomMode
  const rulerShown = showRuler ?? internalRuler
  const navOpen = sidePanelOpen ?? internalNavOpen
  const resolvedPanelWidth = clampSidePanelWidth(
    sidePanelWidth ?? internalPanelWidth,
  )

  const applyEditorState = useLatestCallback((next: EditorState) => {
    setSession((current) => {
      const base = current.model === model ? current : currentSession
      return { ...base, editor: next }
    })
  })

  const currentCaret: EditorCaret | null = selectedParagraphId
    ? {
        paragraphId: selectedParagraphId,
        offset:
          restoreCaret?.paragraphId === selectedParagraphId
            ? restoreCaret.offset
            : 0,
      }
    : null

  const history = useWorkspaceDraftHistory()
  const historyModel = useRef(model)
  const lastRecorded = useRef<Pick<EditorSession, 'editor' | 'format'> | null>(
    null,
  )
  const recordHistory = useLatestCallback((edit?: HistoryEdit) => {
    if (historyModel.current !== model) {
      historyModel.current = model
      history.clear()
    }
    // One command can change several paragraphs; it is one step to undo.
    const last = lastRecorded.current
    if (last?.editor === editorState && last.format === formatDrafts) return
    lastRecorded.current = { editor: editorState, format: formatDrafts }
    history.record(draftSnapshot(currentSession, currentCaret), edit)
  })
  const commitEditorState = (next: EditorState, edit?: HistoryEdit) => {
    recordHistory(edit)
    setNotice(null)
    applyEditorState(next)
  }
  const updateFormat = (update: (current: FormatDrafts) => FormatDrafts) => {
    setSession((current) => {
      const base = current.model === model ? current : currentSession
      return { ...base, format: update(base.format) }
    })
  }
  const ownsHistory = onUndo === undefined && onRedo === undefined
  const undoable =
    !changesHidden &&
    (ownsHistory ? history.canUndo && historyModel.current === model : canUndo)
  const redoable =
    !changesHidden &&
    (ownsHistory ? history.canRedo && historyModel.current === model : canRedo)

  /** Moves to another state of the working copy, keeping the undo steps. */
  const showDocument = (next: EditorSession, caret?: EditorCaret) => {
    historyModel.current = next.model
    lastRecorded.current = null
    setSession(next)
    workingCopy?.show(next.model)
    documentSelection.clear()
    setTypingFormat(null)
    setNotice(null)
    const place = caret ?? {
      paragraphId: documentStory(next.model)?.paragraphs[0]?.id ?? '',
      offset: 0,
    }
    placeCaret(place)
    const story = editingStoryOfFlowId(
      next.model,
      next.editor.inserts,
      place.paragraphId,
    )
    setEditingKind(story?.kind === 'footnotes' ? 'footnotes' : 'document')
  }

  const stepHistory = (direction: 'stepBack' | 'stepForward') => {
    if (readOnly || historyModel.current !== model) return
    const snapshot = history[direction](
      draftSnapshot(currentSession, currentCaret),
    )
    if (!snapshot) return
    insertions.onTyped(null)
    const { drafts, inserts, deletedParagraphIds, extraRuns, format } = snapshot
    const editor = { drafts, inserts, deletedParagraphIds, extraRuns }
    lastRecorded.current = null
    if (snapshot.model && snapshot.model !== model) {
      showDocument({ model: snapshot.model, editor, format }, snapshot.caret)
      return
    }
    setSession({ model, editor, format })
    documentSelection.clear()
    setFieldSelection(null)
    if (selectedParagraphId === null) return
    const before = storyFlowOrder(
      model,
      editorState.inserts,
      editorState.deletedParagraphIds,
      selectedParagraphId,
    )
    const after = new Set(
      storyFlowOrder(
        model,
        inserts,
        deletedParagraphIds,
        before[0] ?? selectedParagraphId,
      ),
    )
    const index = before.indexOf(selectedParagraphId)
    if (index === -1 || after.has(selectedParagraphId)) return
    // The caret's paragraph is gone; without one the keyboard goes nowhere.
    const kept = before
      .slice(0, index)
      .reverse()
      .find((id) => after.has(id))
    const paragraphId = kept ?? [...after][0]
    if (!paragraphId) return
    setSelectedParagraphId(paragraphId)
    setRestoreCaret({
      paragraphId,
      offset: kept ? blockText(model, editor, kept).length : 0,
    })
  }
  const undo = () => (ownsHistory ? stepHistory('stepBack') : onUndo?.())
  const redo = () => (ownsHistory ? stepHistory('stepForward') : onRedo?.())

  const setFormat = useLatestCallback(
    (update: (current: FormatDrafts) => FormatDrafts) => {
      if (readOnly) return
      recordHistory()
      updateFormat(update)
    },
  )

  const applyZoom = useLatestCallback((next: number) => {
    const clamped = clampZoom(next, zoomFloor)
    if (zoom === undefined) setInternalZoom(clamped)
    onZoomChange?.(clamped)
  })

  const applyZoomMode = useLatestCallback((mode: ZoomMode) => {
    if (mode === 'fit-width') {
      if (activeZoomMode !== 'fit-width') {
        if (zoomMode === undefined) setInternalZoomMode('fit-width')
        onZoomModeChange?.('fit-width')
      }
      if ((zoom ?? internalZoom) !== 100) applyZoom(100)
      return
    }
    if (activeZoomMode !== 'fixed') {
      if (zoomMode === undefined) setInternalZoomMode('fixed')
      onZoomModeChange?.('fixed')
    }
  })

  // An explicit zoom choice switches to fixed zoom; View > Zoom > Fit width
  // switches back to fit-width. This keeps the zoom controls predictable while
  // the default fit-width mode always prevents horizontal overflow.
  const setZoom = useLatestCallback((next: number) => {
    applyZoom(next)
    applyZoomMode('fixed')
  })

  const changePanelWidth = useLatestCallback((next: number) => {
    const clamped = clampSidePanelWidth(next)
    if (sidePanelWidth === undefined) setInternalPanelWidth(clamped)
    onSidePanelWidthChange?.(clamped)
  })

  const toggleRuler = useLatestCallback(() => {
    if (showRuler === undefined) setInternalRuler((value) => !value)
    onToggleRuler?.()
  })

  const toggleNavPane = useLatestCallback(() => {
    if (onToggleSidePanel) onToggleSidePanel()
    else setInternalNavOpen((value) => !value)
  })

  const selectParagraph = useLatestCallback(
    (paragraphId: string, offset?: number) => {
      if (changesHidden) return
      documentSelection.clear()
      setSelectedParagraphId(paragraphId)
      if (offset !== undefined) {
        setRestoreCaret({ paragraphId, offset })
      }
      setFieldSelection((current) =>
        current && current.paragraphId === paragraphId ? current : null,
      )
    },
  )

  const focusParagraph = useLatestCallback((paragraphId: string) => {
    if (changesHidden) return
    setSelectedParagraphId(paragraphId)
  })

  const moveCaret = useLatestCallback((paragraphId: string, offset: number) => {
    if (changesHidden) return
    documentSelection.clear()
    setSelectedParagraphId(paragraphId)
    setRestoreCaret({ paragraphId, offset })
    setFieldSelection((current) =>
      current && current.paragraphId === paragraphId ? current : null,
    )
  })

  const handleTextSelection = useLatestCallback(
    (paragraphId: string, from: number, to: number) => {
      if (changesHidden || documentSelection.selection) return
      setSelectedParagraphId(paragraphId)
      if (from === to) {
        setFieldSelection(null)
        setRestoreCaret({ paragraphId, offset: from })
      } else {
        setFieldSelection({
          paragraphId,
          from: Math.min(from, to),
          to: Math.max(from, to),
        })
      }
    },
  )

  const placeCaret = (caret: EditorCaret) => {
    setFieldSelection(null)
    setSelectedParagraphId(caret.paragraphId)
    setRestoreCaret({ paragraphId: caret.paragraphId, offset: caret.offset })
  }

  const typingPatchAt = (caret: EditorCaret | null) =>
    typingFormat &&
    typingFormat.paragraphId === caret?.paragraphId &&
    typingFormat.offset === caret.offset
      ? typingFormat.patch
      : undefined

  /** Applies an edit; paragraphs it adds take after the one it started in. */
  const commitResult = (
    result: EditorResult,
    source: { paragraphId: string; atEnd: boolean },
    span: EditSpan,
    edit: HistoryEdit,
  ) => {
    const patch = typingPatchAt(span.start)
    const carried = carryEmphasis({
      model,
      before: editorState,
      result,
      span,
      format: formatDrafts,
      typing: patch,
    })
    commitEditorState(carried.state, edit)
    updateFormat(() => carried.format)
    // Formatting chosen before Enter applies to the paragraph it starts.
    const typed =
      result.caret.paragraphId === span.start.paragraphId &&
      result.caret.offset > span.start.offset
    setTypingFormat(patch && !typed ? { ...result.caret, patch } : null)
    const known = new Set(editorState.inserts.map((item) => item.clientId))
    const added = result.state.inserts
      .map((item) => item.clientId)
      .filter((id) => !known.has(id))
    const stored = editableOrInsertParagraph(
      model,
      editorState.inserts,
      source.paragraphId,
    )
    if (stored && added.length > 0)
      updateFormat((current) =>
        inheritParagraphFormat(
          model,
          current,
          formattedParagraphDraft(stored, current),
          added,
          source.atEnd,
        ),
      )
    placeCaret(result.caret)
  }

  const [unjoined, setUnjoined] = useState<EditorCaret | null>(null)
  const documentSelection = useDocumentSelection({
    model,
    state: editorState,
    paragraphId: selectedParagraphId,
    readOnly,
    desk: deskRef,
    anchor: fieldSelection
      ? {
          paragraphId: fieldSelection.paragraphId,
          offset: fieldSelection.from,
        }
      : restoreCaret,
    newId: newDraftId,
    onPlaceCaret: placeCaret,
    onCommit: (result, start, end) => {
      const length = blockText(model, editorState, start.paragraphId).length
      commitResult(
        result,
        {
          paragraphId: start.paragraphId,
          atEnd: start.offset > 0 && start.offset >= length,
        },
        { start, end },
        { kind: 'structural' },
      )
    },
    onUnjoined: workingCopy
      ? (result, start, end) => {
          const { paragraphId } = end
          const before = editorState
          const length = blockText(model, before, start.paragraphId).length
          const head = carryEmphasis({
            model,
            before,
            result,
            span: { start, end: { ...start, offset: length } },
            format: formatDrafts,
          })
          const from = { paragraphId, offset: 0 }
          const carried = carryEmphasis({
            model,
            before,
            result: { state: head.state, caret: from },
            span: { start: from, end },
            format: head.format,
          })
          commitEditorState(carried.state, { kind: 'structural' })
          updateFormat(() => carried.format)
          setTypingFormat(null)
          placeCaret(result.caret)
          // Recorded words are not part of the paragraph until accepted.
          if (trackChanges && result.caret.offset > start.offset)
            setNotice(LEFT_APART_TRACKED)
          else setUnjoined(result.caret)
        }
      : undefined,
    onRefused: setNotice,
  })

  // Saving replaces the model and gives new paragraphs their permanent ids, so
  // the caret has to follow its paragraph across. Its text box is kept, or the
  // word being composed in it would be cut short.
  if (session.model !== model) {
    setSession(currentSession)
    documentSelection.clear()
    if (selectedParagraphId !== null) {
      const saved = selectionAfterSave(
        session,
        currentSession,
        selectedParagraphId,
      )
      const follow = (place: { paragraphId: string } | null) =>
        place?.paragraphId === selectedParagraphId ? saved : undefined
      const key =
        keptParagraph?.id === selectedParagraphId
          ? keptParagraph.key
          : selectedParagraphId
      setKeptParagraph(
        saved && !saved.ids.includes(key)
          ? { id: saved.paragraphId, key }
          : undefined,
      )
      setSelectedParagraphId(saved?.paragraphId ?? firstParagraphId)
      setFieldSelection((range) => {
        const to = follow(range)
        return range && to
          ? {
              paragraphId: to.paragraphId,
              from: to.moved(range.from),
              to: to.moved(range.to),
            }
          : null
      })
      setRestoreCaret((caret) => {
        const to = follow(caret)
        return caret && to
          ? { paragraphId: to.paragraphId, offset: to.moved(caret.offset) }
          : null
      })
      setTypingFormat((typing) => {
        const to = follow(typing)
        return typing && to
          ? {
              ...typing,
              paragraphId: to.paragraphId,
              offset: to.moved(typing.offset),
            }
          : null
      })
    }
  }

  const handleWordEdit = useLatestCallback((edit: ParagraphWordEdit) => {
    if (readOnly) return
    const { paragraphId, offset, from = offset, to = offset, insert } = edit
    const stored = editableOrInsertParagraph(
      model,
      editorState.inserts,
      paragraphId,
    )
    const source = stored && formattedParagraphDraft(stored, formatDrafts)
    const length = blockText(model, editorState, paragraphId).length
    if (edit.type === 'split' && length === 0 && source && isListItem(source)) {
      // Enter on an empty list item ends the list, as it does in Word.
      setFormat((current) => ({
        ...current,
        numbering: { ...current.numbering, [paragraphId]: { numId: null } },
      }))
      return
    }
    if (
      edit.type === 'split' &&
      offset > 0 &&
      splitNeedsDocument(model, editorState, { paragraphId, offset })
    ) {
      // Words typed as tracked changes have to be decided on before a split.
      const typed =
        trackChanges &&
        (holdsTrackedChanges(model, paragraphId) ||
          blockText(model, editorState, paragraphId) !==
            blockText(model, EMPTY_EDITOR_STATE, paragraphId))
      if (!workingCopy) setNotice(CANNOT_SPLIT)
      else if (typed) setNotice(CANNOT_SPLIT_TRACKED)
      else insertions.splitParagraph({ paragraphId, offset })
      return
    }
    if (
      edit.type === 'replace' &&
      insert === '.' &&
      from === to &&
      editingKind === 'footnotes' &&
      currentCaret?.paragraphId === paragraphId &&
      currentCaret.offset === length - 1 &&
      blockText(model, editorState, paragraphId).endsWith('.')
    ) {
      // The footnote has its full stop already, so typing it steps over it.
      moveCaret(paragraphId, length)
      return
    }
    // Line breaks are typed as their own edit, so these came from a paste.
    const pasted = edit.type === 'replace' && insert?.includes('\n')
    const result =
      pasted && insert
        ? applyPasteText(
            model,
            editorState,
            { paragraphId, from, to },
            insert,
            newDraftId,
          )
        : applyWordEdit(model, editorState, edit, newDraftId())
    if (result) {
      commitResult(
        result,
        { paragraphId, atEnd: to >= length },
        wordEditSpan(model, editorState, edit, result.caret),
        edit.type === 'replace' && edit.from === edit.to && !pasted
          ? { kind: 'typing', paragraphId, inserted: insert ?? '' }
          : { kind: 'structural' },
      )
      insertions.onTyped(
        pasted || (edit.type !== 'split' && !insert)
          ? null
          : {
              paragraphId,
              from,
              to: from + (insert?.length ?? 0),
              finished: edit.type === 'split',
            },
      )
    } else if (pasted) {
      setNotice(CANNOT_PASTE_LINES)
    } else {
      const refusal = wordEditJoinRefusal(model, editorState, edit)
      const joining =
        edit.type === 'deleteForward'
          ? nextParagraphId(model, editorState, paragraphId)
          : paragraphId
      if (refusal && refusal !== 'structure' && workingCopy && joining)
        insertions.joinParagraph(joining)
      else if (refusal) setNotice(CANNOT_JOIN)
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

  // The rendered model carries pending font/paragraph formatting immediately.
  const painted = useMemo(
    () => formattedModel(model, formatDrafts),
    [model, formatDrafts],
  )

  const clean = useHiddenChanges({
    hidden: changesHidden,
    model,
    editorState,
    formatDrafts,
    workingCopy,
    tracked: trackChanges ? (author ?? 'Unknown author') : undefined,
    onFailed: () => {
      showChanges(true)
      setNotice('The changes couldn’t be hidden. Nothing was changed.')
    },
  })
  // What is on the page: the document, or a clean copy of it to look at.
  const viewModel = clean?.model ?? model
  const viewPainted = clean?.model ?? painted
  const viewState = clean ? EMPTY_EDITOR_STATE : editorState

  const webWidthPx = Math.max(312, Math.floor((deskWidth ?? 720) - 96))
  const flow = useMemo(
    () =>
      view === 'web'
        ? {
            kind: 'web' as const,
            widthPx: webWidthPx,
            insetPx: WEB_PAGE_INSET_PX,
          }
        : undefined,
    [view, webWidthPx],
  )

  const paintedInserts = useMemo(
    () => formattedInserts(viewState.inserts, formatDrafts),
    [viewState.inserts, formatDrafts],
  )

  const blocks = useMemo(() => {
    const story = documentStory(viewPainted)
    if (!story) return undefined
    return storyBlocksWithInserts(
      storyBlocks(story),
      paintedInserts,
      new Set(viewState.deletedParagraphIds),
    )
  }, [viewPainted, paintedInserts, viewState.deletedParagraphIds])

  const pages = useMemo(
    () =>
      layoutDocument(
        viewPainted,
        viewState.drafts,
        paintedInserts,
        viewState.extraRuns,
        blocks,
        [],
        flow,
      ),
    [
      viewPainted,
      viewState.drafts,
      paintedInserts,
      viewState.extraRuns,
      blocks,
      flow,
    ],
  )

  const widestPageWidth = useMemo(
    () => pages.reduce((widest, page) => Math.max(widest, page.box.widthPx), 0),
    [pages],
  )
  const fitRulerWidth = rulerShown && view === 'print' ? RULER_CHROME_WIDTH : 0
  const fitLayout = useMemo(() => {
    if (
      activeZoomMode !== 'fit-width' ||
      deskWidth === null ||
      deskWidth <= 0 ||
      widestPageWidth <= 0
    ) {
      return null
    }
    return computeFitLayout({
      availableWidth: deskWidth,
      pageWidth: widestPageWidth,
      requestedZoom,
      fixedChromeWidth: fitRulerWidth,
      paddingX: Math.max(DESK_PADDING_X, scrollbarWidth),
      minPaddingX: Math.max(
        view === 'web' ? WEB_DESK_MIN_PADDING_X : DESK_MIN_PADDING_X,
        scrollbarWidth,
      ),
      minZoom: zoomFloor,
      maxZoom: MAX_ZOOM,
    })
  }, [
    activeZoomMode,
    deskWidth,
    fitRulerWidth,
    requestedZoom,
    scrollbarWidth,
    view,
    widestPageWidth,
    zoomFloor,
  ])
  const currentZoom = fitLayout?.zoom ?? requestedZoom
  const deskPaddingX = fitLayout?.paddingX ?? DESK_PADDING_X

  useZoomScrollAnchor(deskRef, currentZoom)

  const pageReferences = useMemo(
    () => pageReferenceMap(viewPainted, pages),
    [viewPainted, pages],
  )

  const ruler = useMemo(
    () =>
      rulerContextFor({
        pages,
        painted: viewPainted,
        paragraphId: selectedParagraphId,
      }),
    [pages, viewPainted, selectedParagraphId],
  )

  const fontFamily = useMemo(
    () => documentDefaultFace(painted.styles).fontFamily,
    [painted.styles],
  )

  const counts = useMemo(() => {
    const deleted = new Set(viewState.deletedParagraphIds)
    const texts = [
      ...(documentStory(viewPainted)?.paragraphs ?? [])
        .filter((paragraph) => !deleted.has(paragraph.id))
        .map(
          (paragraph) =>
            paragraphPlainText(paragraph, viewState.drafts) +
            (viewState.extraRuns[paragraph.id] ?? [])
              .map((run) => viewState.drafts[run.id] ?? run.text)
              .join(''),
        ),
      ...viewState.inserts.map(insertPlainText),
    ]
    const words = texts.reduce(
      (total, text) => total + (text.match(/\S+/gu)?.length ?? 0),
      0,
    )
    const notes = documentNotes(viewPainted)
    return {
      pages: pages.length,
      paragraphs: texts.length,
      words,
      footnotes: notes.filter((note) => note.kind === 'footnote').length,
    }
  }, [viewPainted, pages.length, viewState])

  const { segments: selectedSegments } = documentSelection
  const selection: SelectionState | null = documentSelection.selection
    ? (selectedSegments.find(({ from, to }) => to > from) ?? null)
    : fieldSelection

  const formatTarget: FormatTarget = useMemo(() => {
    if (selectedSegments.length > 0)
      return { kind: 'selection', ranges: selectedSegments }
    if (selection && selection.from !== selection.to) {
      return {
        kind: 'selection',
        ranges: [
          {
            paragraphId: selection.paragraphId,
            from: selection.from,
            to: selection.to,
          },
        ],
      }
    }
    const paragraphId = selectedParagraphId ?? ''
    const offset =
      restoreCaret?.paragraphId === paragraphId ? restoreCaret.offset : 0
    const word = wordAround(blockText(model, editorState, paragraphId), offset)
    if (word) return { kind: 'selection', ranges: [{ paragraphId, ...word }] }
    return { kind: 'caret', paragraphId, from: offset, to: offset }
  }, [
    model,
    editorState,
    selection,
    selectedSegments,
    selectedParagraphId,
    restoreCaret,
  ])

  const reportedSelection = useMemo(() => {
    if (documentSelection.selection)
      return describeSelection(
        model,
        editorState,
        documentSelection.selection.focus,
        selectedSegments,
      )
    if (!selectedParagraphId) return null
    if (fieldSelection?.paragraphId === selectedParagraphId)
      return describeSelection(
        model,
        editorState,
        { paragraphId: selectedParagraphId, offset: fieldSelection.to },
        [fieldSelection],
      )
    const offset =
      restoreCaret?.paragraphId === selectedParagraphId
        ? restoreCaret.offset
        : 0
    return describeSelection(
      model,
      editorState,
      { paragraphId: selectedParagraphId, offset },
      [],
    )
  }, [
    model,
    editorState,
    documentSelection.selection,
    selectedSegments,
    selectedParagraphId,
    fieldSelection,
    restoreCaret,
  ])
  const lastReported = useRef<EditorSelection | null>(null)
  useEffect(() => {
    if (sameSelection(lastReported.current, reportedSelection)) return
    lastReported.current = reportedSelection
    onSelectionChange?.(reportedSelection)
  }, [reportedSelection, onSelectionChange])

  const reveal = useLatestCallback((target: EditorRevealTarget) => {
    const { paragraphId, endParagraphId = paragraphId } = target
    if (
      !editableOrInsertParagraph(model, editorState.inserts, paragraphId) ||
      editorState.deletedParagraphIds.includes(paragraphId)
    )
      return false
    if (endParagraphId !== paragraphId) {
      if (
        !editableOrInsertParagraph(
          model,
          editorState.inserts,
          endParagraphId,
        ) ||
        editorState.deletedParagraphIds.includes(endParagraphId)
      )
        return false
      if (changesHidden) {
        revealParagraph(paragraphId)
        return true
      }
      const from = Math.max(
        0,
        Math.min(
          target.from ?? 0,
          blockText(model, editorState, paragraphId).length,
        ),
      )
      const end = Math.max(
        0,
        Math.min(
          target.endOffset ?? target.to ?? 0,
          blockText(model, editorState, endParagraphId).length,
        ),
      )
      setFieldSelection(null)
      documentSelection.select({
        anchor: { paragraphId, offset: from },
        focus: { paragraphId: endParagraphId, offset: end },
      })
      revealParagraph(paragraphId)
      return true
    }
    if (changesHidden) {
      const draft = { model, state: editorState, format: formatDrafts }
      revealParagraph(
        clean ? paragraphInCleanCopy(draft, clean, paragraphId) : paragraphId,
      )
      return true
    }
    const { from, to } = revealOffsets(
      target,
      blockText(model, editorState, paragraphId).length,
    )
    setFieldSelection(null)
    if (to > from) {
      documentSelection.select({
        anchor: { paragraphId, offset: from },
        focus: { paragraphId, offset: to },
      })
    } else {
      documentSelection.clear()
      placeCaret({ paragraphId, offset: from })
    }
    revealParagraph(paragraphId)
    return true
  })
  useImperativeHandle(ref, () => ({ reveal }), [reveal])

  const lastSegment = selectedSegments.at(-1)
  const range = documentSelection.selection ? lastSegment : fieldSelection
  const insertionPlace: InsertionPlace | null = range
    ? {
        paragraphId: range.paragraphId,
        offset: range.to,
        ...(selectedSegments.length < 2 && range.to > range.from
          ? { from: range.from }
          : {}),
      }
    : currentCaret
  const insertions = useEditorInsertions({
    model,
    painted,
    editorState,
    formatDrafts,
    workingCopy,
    readOnly,
    trackChanges,
    author: author ?? 'Unknown author',
    place: insertionPlace,
    selectedText:
      insertionPlace?.from === undefined
        ? ''
        : blockText(model, editorState, insertionPlace.paragraphId).slice(
            insertionPlace.from,
            insertionPlace.offset,
          ),
    selectionSpansParagraphs: selectedSegments.length > 1,
    newId: newDraftId,
    onStaged: (next, caret) => {
      recordHistory()
      showDocument(
        { model: next, editor: EMPTY_EDITOR_STATE, format: EMPTY_FORMAT },
        caret,
      )
    },
    onNotice: setNotice,
  })

  useEffect(() => {
    if (!unjoined) return
    setUnjoined(null)
    // Deleting the words and joining what is left is one step to undo.
    const step = { editor: editorState, format: formatDrafts }
    lastRecorded.current = step
    void insertions.joinNext(unjoined).then((joined) => {
      if (joined) return
      if (lastRecorded.current === step) lastRecorded.current = null
      setNotice(LEFT_APART)
    })
  }, [unjoined])

  const review = useChangeReview({
    model,
    editorState,
    formatDrafts,
    workingCopy,
    readOnly,
    hidden: changesHidden,
    tracked: trackChanges ? (author ?? 'Unknown author') : undefined,
    caret: insertionPlace,
    onStaged: (next, caret) => {
      recordHistory()
      showDocument(
        { model: next, editor: EMPTY_EDITOR_STATE, format: EMPTY_FORMAT },
        caret,
      )
    },
    onNotice: setNotice,
    onSelect: () => setReviewPanel('changes'),
  })

  const comments = useComments({
    model,
    editorState,
    formatDrafts,
    workingCopy,
    readOnly,
    author: author ?? 'Unknown author',
    trackChanges,
    caret: insertionPlace,
    chosen: useMemo(
      () => (formatTarget.kind === 'selection' ? formatTarget.ranges : []),
      [formatTarget],
    ),
    onStaged: (next, caret) => {
      recordHistory()
      showDocument(
        { model: next, editor: EMPTY_EDITOR_STATE, format: EMPTY_FORMAT },
        caret,
      )
    },
    onNotice: setNotice,
    onOpen: () => setReviewPanel('comments'),
    externalComments,
    activeCommentId,
  })
  const cleanCommentMarks = useMemo(
    () =>
      clean &&
      commentMarks(
        clean.model,
        EMPTY_EDITOR_STATE,
        commentThreads(
          externalComments
            ? { ...clean.model, comments: [...externalComments] }
            : clean.model,
        ),
        activeCommentId ?? comments.active?.comment.id,
      ),
    [clean, comments.active, externalComments, activeCommentId],
  )
  const commentAt = useCommentMarks(
    deskRef,
    cleanCommentMarks ?? comments.marks,
  )
  const inlineReview = useMemo(() => {
    if (
      activeChangeIds === undefined &&
      onSelectChange === undefined &&
      onMoveChange === undefined
    )
      return review.inline
    const active = new Set(activeChangeIds ?? [])
    return {
      isActive:
        activeChangeIds === undefined
          ? review.inline.isActive
          : (changeId: string) => active.has(changeId),
      tabChangeId: activeChangeIds?.[0] ?? review.inline.tabChangeId,
      selectChange: onSelectChange ?? review.inline.selectChange,
      moveChange: onMoveChange ?? review.inline.moveChange,
    }
  }, [activeChangeIds, onMoveChange, onSelectChange, review.inline])
  const changeCount = reviewCounts?.changes ?? review.items.length
  const commentCount = reviewCounts?.comments ?? comments.threads.length

  /** A pasted citation goes in as it came, then takes the citation style. */
  const handlePasteCapture = (event: ReactClipboardEvent<HTMLElement>) => {
    const asPlainText = plainPaste.current
    plainPaste.current = false
    if (asPlainText || readOnly) return
    const pasted = insertions.readPaste(
      event.clipboardData.getData('text/plain'),
    )
    if (!pasted) return
    const { paragraphId, from, to, text } = pasted
    const edit: ParagraphWordEdit = {
      type: 'replace',
      paragraphId,
      offset: from,
      from,
      to,
      insert: text,
    }
    const result = applyWordEdit(model, editorState, edit, newDraftId())
    if (!result) return
    event.preventDefault()
    event.stopPropagation()
    documentSelection.clear()
    commitResult(
      result,
      {
        paragraphId,
        atEnd: to >= blockText(model, editorState, paragraphId).length,
      },
      wordEditSpan(model, editorState, edit, result.caret),
      { kind: 'structural' },
    )
    onWordEdit?.(edit)
    insertions.stylePaste(pasted)
  }

  /** Goes back to the text, just after the number of the note being edited. */
  const leaveNote = () => {
    const reference =
      selectedParagraphId && footnoteReference(model, selectedParagraphId)
    closeMarginEditing()
    if (!reference) return
    moveCaret(reference.paragraphId, reference.offset)
    requestAnimationFrame(refocusCaret)
  }

  const handleInsertEmphasis = useLatestCallback(
    (range: ParagraphRange, patch: EmphasisPatch) => {
      if (readOnly) return
      recordHistory()
      // Called once for each new paragraph in the selection.
      setSession((current) => ({
        model,
        format: current.model === model ? current.format : EMPTY_FORMAT,
        editor: applyInsertEmphasis(
          model,
          current.model === model ? current.editor : EMPTY_EDITOR_STATE,
          range,
          patch,
        ),
      }))
    },
  )

  const caret =
    formatTarget.kind === 'caret' && formatTarget.paragraphId
      ? { paragraphId: formatTarget.paragraphId, offset: formatTarget.from }
      : null
  const format = useMemo(
    () =>
      documentFormatToolbar(
        painted,
        formatDrafts,
        selectedParagraphId,
        setFormat,
        formatTarget,
        trackChanges,
        editorState.drafts,
        editorState.extraRuns,
        editorState.inserts,
        handleInsertEmphasis,
        caret
          ? {
              patch: typingPatchAt(caret) ?? {},
              onChange: (patch) => setTypingFormat({ ...caret, patch }),
            }
          : undefined,
      ),
    [
      painted,
      formatDrafts,
      selectedParagraphId,
      setFormat,
      formatTarget,
      trackChanges,
      editorState.drafts,
      editorState.extraRuns,
      editorState.inserts,
      handleInsertEmphasis,
      typingFormat,
    ],
  )

  const applyOperations = useLatestCallback(
    (operations: DocumentEditOperation[]) => {
      onApplyOperations?.(operations, {
        editor: editorState,
        format: formatDrafts,
      })
    },
  )

  useEffect(() => {
    applyOperations(
      collectEditOperations(
        model,
        editorState.drafts,
        editorState.inserts,
        editorState.deletedParagraphIds,
        editorState.extraRuns,
        formatDrafts,
      ),
    )
  }, [model, formatDrafts, editorState, applyOperations])

  const findMatches = useMemo(() => {
    if (findQuery.length === 0) return []
    const story = documentStory(
      modelWithPendingParagraphs(
        viewModel,
        viewState.inserts,
        viewState.deletedParagraphIds,
      ),
    )
    if (!story) return []
    const matches: FindMatch[] = []
    for (const paragraph of story.paragraphs) {
      const text = blockText(viewModel, viewState, paragraph.id)
      matches.push(
        ...findMatchesInText(paragraph.id, text, findQuery, findOptions),
      )
    }
    return matches
  }, [viewModel, viewState, findQuery, findOptions])

  const currentMatch =
    findIndex === null
      ? undefined
      : findMatches[Math.min(findIndex, findMatches.length - 1)]
  const paintedSegments = useMemo(
    () =>
      new Map(
        (findOpen && currentMatch
          ? [currentMatch]
          : changesHidden
            ? []
            : selectedSegments
        ).map((segment) => [segment.paragraphId, segment] as const),
      ),
    [findOpen, currentMatch, changesHidden, selectedSegments],
  )
  const matchLabel =
    findQuery.length === 0
      ? ''
      : findMatches.length === 0
        ? 'No matches'
        : currentMatch
          ? `${String(findMatches.indexOf(currentMatch) + 1)} of ${String(findMatches.length)}`
          : `${String(findMatches.length)} found`

  const goToMatch = useLatestCallback((delta: number) => {
    if (findMatches.length === 0) return
    const current = findIndex ?? (delta > 0 ? -1 : findMatches.length)
    const next = (current + delta + findMatches.length) % findMatches.length
    setFindIndex(next)
    const match = findMatches[next]
    if (match) revealParagraph(match.paragraphId, { keepFocus: true })
  })

  const openFind = useLatestCallback(() => {
    if (findOpen) {
      const field = document.getElementById('document-find')
      if (field instanceof HTMLInputElement) focusFindField(field)
    }
    setFindOpen(true)
  })

  const closeFind = useLatestCallback(() => {
    setFindOpen(false)
    if (currentMatch) moveCaret(currentMatch.paragraphId, currentMatch.to)
    // Hand the keyboard back to the page.
    requestAnimationFrame(refocusCaret)
  })

  const replaceMatches = (matches: readonly FindMatch[]) => {
    if (readOnly) return
    const result = applyReplaceSegments(
      model,
      editorState,
      matches,
      replaceText,
    )
    if (result) commitEditorState(result.state, { kind: 'structural' })
  }

  const findToolbar: DocumentFindToolbar = {
    query: findQuery,
    replace: replaceText,
    canReplace: findMatches.length > 0,
    onReplace: setReplaceText,
    onReplaceOne: () => {
      if (!currentMatch) {
        goToMatch(1)
        return
      }
      const index = findMatches.indexOf(currentMatch)
      replaceMatches([currentMatch])
      // The match is gone, so the same place in the list is now the next one,
      // unless the new text matches as well.
      const again = findMatchesInText(
        currentMatch.paragraphId,
        replaceText,
        findQuery,
        findOptions,
      ).length
      const next = findMatches[index + 1] ?? findMatches[0]
      setFindIndex(index + 1 < findMatches.length ? index + again : 0)
      if (next) revealParagraph(next.paragraphId, { keepFocus: true })
    },
    onReplaceAll: readOnly ? undefined : () => replaceMatches(findMatches),
    matchLabel,
    options: findOptions,
    onQuery: (query) => {
      setFindQuery(query)
      setFindIndex(null)
    },
    onToggleOption: (key) => {
      setFindOptions((current) => ({ ...current, [key]: !current[key] }))
      setFindIndex(null)
    },
    onNext: () => goToMatch(1),
    onPrevious: () => goToMatch(-1),
  }

  const printWhenHidden = useRef(false)
  const showChanges = (shown: boolean) => {
    printWhenHidden.current = false
    setNotice(null)
    setChangesHidden(!shown)
  }

  const print = useLatestCallback(() => {
    if (changesHidden && !clean) {
      printWhenHidden.current = true
      return
    }
    if (typeof window === 'undefined' || typeof window.print !== 'function') {
      return
    }
    if (view === 'web') {
      setView('print')
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => window.print())
      } else {
        window.print()
      }
      return
    }
    window.print()
  })

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const beforePrint = () => setView('print')
    window.addEventListener('beforeprint', beforePrint)
    return () => window.removeEventListener('beforeprint', beforePrint)
  }, [])

  useEffect(() => {
    if (!clean || !printWhenHidden.current) return
    printWhenHidden.current = false
    print()
  }, [clean, print])

  const exportText = useLatestCallback(() => {
    if (typeof document === 'undefined') return
    downloadPlainText(safeBaseName(title), modelPlainText(viewPainted))
  })

  useEffect(() => {
    if (!selection || typeof document === 'undefined') {
      setSelectionPosition(null)
      return undefined
    }
    const update = () => {
      const target = document.querySelector<HTMLElement>(
        `[data-paragraph-id="${safeCssEscape(selection.paragraphId)}"]`,
      )
      if (!target) return
      const rect = target.getBoundingClientRect()
      const above = rect.top > 56
      setSelectionPosition({
        left: Math.min(
          Math.max(8, rect.left + rect.width / 2 - 110),
          Math.max(8, window.innerWidth - 240),
        ),
        top: above ? rect.top - 44 : rect.bottom + 8,
      })
    }
    update()
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
    }
  }, [selection])

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    // Dialogs open over the page, but their keys still arrive here.
    if (
      event.target instanceof Element &&
      event.target.closest('.scribo-dialog')
    )
      return
    if (event.key === 'Escape' && findOpen) {
      event.preventDefault()
      closeFind()
      return
    }
    if (!isPrimaryModifier(event)) return
    const key = event.key.toLowerCase()
    if (viewerChrome) {
      if (key === 'f' && !event.altKey && !event.shiftKey) {
        event.preventDefault()
        openFind()
      } else if (key === 'p' && !event.altKey && !event.shiftKey) {
        event.preventDefault()
        print()
      } else if (key === 's' && event.altKey) {
        event.preventDefault()
        onDownload?.()
      }
      return
    }
    if (event.altKey && event.code === 'KeyF') {
      event.preventDefault()
      const reason = insertions.structure.footnoteUnavailable
      if (editingKind === 'footnotes') leaveNote()
      else if (reason) setNotice(reason)
      else insertions.structure.onInsertFootnote()
      return
    }
    if (event.altKey && event.code === 'KeyM') {
      event.preventDefault()
      if (comments.startUnavailable) setNotice(comments.startUnavailable)
      else comments.start()
      return
    }
    if (key === 'k' || (event.shiftKey && key === 'p')) {
      event.preventDefault()
      setPaletteOpen(true)
      return
    }
    if (key === 'f') {
      event.preventDefault()
      openFind()
      return
    }
    if (key === 's') {
      event.preventDefault()
      if (event.altKey) onDownload?.()
      else if (event.shiftKey && onSaveAs) onSaveAs()
      else if (onSave && canSave && !saving) onSave()
      return
    }
    if (key === 'o' && onOpen) {
      event.preventDefault()
      onOpen()
      return
    }
    if (key === 'p') {
      event.preventDefault()
      print()
      return
    }
    if (key === 'z' || key === 'y') {
      event.preventDefault()
      if (key === 'y' || event.shiftKey) {
        if (redoable) redo()
      } else if (undoable) {
        undo()
      }
      return
    }
    if (readOnly) return
    if (key === 'd' && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      formattingPanel.toggleByShortcut()
    } else if (key === 'b') {
      event.preventDefault()
      format.onToggleBold()
    } else if (key === 'i') {
      event.preventDefault()
      format.onToggleItalic()
    } else if (key === 'u') {
      event.preventDefault()
      format.onToggleUnderline()
    }
  }

  const handleKeyDownCapture = (event: ReactKeyboardEvent<HTMLElement>) => {
    plainPaste.current =
      event.shiftKey &&
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === 'v'
    // Tab at the start of a list item moves it a level, as in Word.
    if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey)
      return
    const field = event.target
    if (readOnly || !(field instanceof HTMLTextAreaElement)) return
    if (field.closest('[data-table-cell]')) return
    const atStart = field.selectionStart === 0 && field.selectionEnd === 0
    if (!format.listKind) return
    if (selectedSegments.length < 2 && !atStart) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.shiftKey) format.onIndent()
    else if (format.canOutdent) format.onOutdent()
  }

  const editing = !readOnly && selectedParagraphId !== null

  const actions: EditorChromeActions = {
    toolbarLayout,
    onToolbarLayout: setToolbarLayout,
    openFormatting: formattingPanel.openWithFocus,
    openFind,
    openPalette: () => setPaletteOpen(true),
    openTable: insertions.openTable,
    openLink: insertions.openLink,
    openCrossReference: () => undefined,
    openAuthority: () => undefined,
    closeStory: leaveNote,
  }

  const chromeProps: EditorChromeProps = {
    canEdit: !readOnly,
    trackChanges,
    zoom: currentZoom,
    zoomMode: activeZoomMode,
    commentsOpen: reviewPanel === 'comments',
    changesOpen: reviewPanel === 'changes',
    authoritiesOpen: false,
    infoOpen: infoOpen ?? false,
    commentCount,
    onToggleComments: () => toggleReviewPanel('comments'),
    newComment: {
      run: comments.start,
      ...(comments.startUnavailable
        ? { unavailable: comments.startUnavailable }
        : {}),
    },
    changeCount,
    canUndo: undoable,
    canRedo: redoable,
    onToggleChanges: () => toggleReviewPanel('changes'),
    onToggleInfo,
    onToggleTrackChanges: onTrackChangesChange
      ? () => onTrackChangesChange(!trackChanges)
      : undefined,
    changesShown: !changesHidden,
    onToggleChangesShown: workingCopy?.clean
      ? () => showChanges(changesHidden)
      : undefined,
    onZoom: setZoom,
    onZoomMode: applyZoomMode,
    onExportText: exportText,
    review: review.toolbar,
    onOpen,
    onSaveAs,
    onDownload,
    onPrint: print,
    onUndo: undo,
    onRedo: redo,
    onInsertParagraph:
      selectedParagraphId === null
        ? undefined
        : () => handleInsertParagraph(selectedParagraphId),
    onDeleteParagraph:
      selectedParagraphId === null
        ? undefined
        : () => handleDeleteParagraph(selectedParagraphId),
    deleteParagraphReason:
      selectedParagraphId === null
        ? 'Place the cursor in a paragraph first.'
        : undefined,
    format,
    find: findToolbar,
    view,
    onView: setView,
    rulerOn: rulerShown,
    onToggleRuler: toggleRuler,
    navOpen,
    onToggleNavPane: toggleNavPane,
    spelling,
    onToggleSpelling: () => setSpelling(!spelling),
    onSave: () => onSave?.(),
    canSave: Boolean(onSave) && canSave && !saving,
    saveReason: saving
      ? 'Saving…'
      : onSave
        ? undefined
        : 'Saving is not available here.',
    structure: insertions.structure,
    breakUnavailable: insertions.breakUnavailable,
    onPageBreak: insertions.onPageBreak,
    onSectionBreak: insertions.onSectionBreak,
    citations: insertions.citations,
    citationStyle: 'oscola',
    canInsertAuthority,
  }

  const menus = viewerChrome
    ? viewerMenus(chromeProps, actions, zoomFloor)
    : editorMenus(chromeProps, actions)

  const marginEditing =
    readOnly || editingKind === 'document'
      ? undefined
      : editingStoryFor(painted, editingKind)

  const wordEditHandler = readOnly
    ? undefined
    : onWordEdit !== undefined || onRunTextChange === undefined
      ? handleWordEdit
      : undefined

  const activeSidePanel =
    reviewPanel === 'changes' ? (
      <ChangesPanel review={review} />
    ) : reviewPanel === 'comments' ? (
      <CommentsPanel comments={comments} />
    ) : navOpen ? (
      sidePanel
    ) : undefined

  const editorStyle: CSSProperties & {
    '--scribo-formatting-sheet-height': string
  } = {
    '--scribo-formatting-sheet-height': `${formattingPanel.reservedHeight}px`,
  }

  return (
    <section
      ref={rootRef}
      data-scribo-editor
      aria-label={title ?? 'Document editor'}
      className="relative flex h-full min-h-0 flex-col overflow-hidden bg-surface text-ink"
      data-formatting-sheet={formattingPanel.reservedHeight > 0 || undefined}
      style={editorStyle}
      onKeyDownCapture={handleKeyDownCapture}
      onKeyDown={handleKeyDown}
    >
      <EditorRibbon
        menus={menus}
        props={chromeProps}
        documentTitle={title}
        showDocumentTitle={showTitle}
        versionLabel={versionLabel}
        showSidePanelToggle={
          onToggleSidePanel !== undefined || sidePanel !== undefined
        }
        formattingStrip={formatBarItems({
          format,
          editing,
          formattingPanel,
        })}
        reviewTools={reviewTools}
        defaultTab={defaultTab}
        unsaved={unsaved}
        viewer={viewerChrome}
        layout={viewerChrome ? 'ribbon' : toolbarLayout}
        onLayout={viewerChrome ? undefined : setToolbarLayout}
      />

      {findOpen ? (
        <EditorFindBar find={findToolbar} onClose={closeFind} />
      ) : null}

      <div
        className={changesHidden ? 'scribo-hidden-changes' : undefined}
        data-print-hide
      >
        <span role="status">
          {changesHidden ? hiddenChangesNote(clean, hostReadOnly) : null}
        </span>
        {changesHidden ? (
          <button
            type="button"
            className="scribo-link-button"
            onClick={() => {
              showChanges(true)
              requestAnimationFrame(refocusCaret)
            }}
          >
            Show changes
          </button>
        ) : null}
      </div>

      <div className="scribo-editor-workspace flex min-h-0 flex-1 items-stretch overflow-hidden">
        <InlineChangeReview.Provider
          value={changesHidden ? null : inlineReview}
        >
          <DocumentDesk
            deskRef={deskRef}
            paperWidth={pages[0]?.box.widthPx ?? null}
            horizontalScroll={activeZoomMode !== 'fit-width'}
            paddingX={deskPaddingX}
            scrollbarWidth={scrollbarWidth}
          >
            <div
              data-document-pages
              spellCheck={spelling}
              className="flex w-full min-w-0 flex-col items-center gap-6"
              onMouseDownCapture={documentSelection.onMouseDownCapture}
              onPasteCapture={handlePasteCapture}
              onClick={(event) => {
                const id = commentAt(event.clientX, event.clientY)
                if (!id) return
                if (onSelectComment) onSelectComment(id)
                else comments.onMarkClick(id)
              }}
            >
              {rulerShown && ruler && view === 'print' ? (
                <div className="flex w-full justify-center">
                  <div style={{ paddingLeft: 28 }}>
                    <DocumentRuler
                      geometry={ruler.geometry}
                      face={ruler.face}
                      list={ruler.list}
                      zoom={currentZoom}
                    />
                  </div>
                </div>
              ) : null}
              <FootnoteNavigation
                model={viewPainted}
                onOpen={openNote}
                onClose={closeMarginEditing}
              >
                {pages.map((laid, index) => (
                  <div
                    key={`page-${index + 1}`}
                    data-document-page-row
                    className="flex items-start gap-2"
                  >
                    {rulerShown && ruler && view === 'print' ? (
                      <DocumentVerticalRuler
                        geometry={{
                          box: laid.box,
                          frame: laid.frame,
                          column: laid.columns[0] ?? {
                            left: 0,
                            widthPx:
                              laid.box.widthPx -
                              laid.frame.left -
                              laid.frame.right,
                          },
                        }}
                        zoom={currentZoom}
                      />
                    ) : null}
                    <DocumentPage
                      pageIndex={index}
                      zoom={currentZoom}
                      width={laid.box.widthPx}
                      height={
                        view === 'web'
                          ? (laid.contentPx ?? laid.frame.heightPx) +
                            laid.frame.top +
                            laid.frame.bottom
                          : laid.box.heightPx
                      }
                      fontFamily={fontFamily}
                    >
                      <DocumentModelPage
                        model={viewPainted}
                        emphasis={
                          (clean ? EMPTY_FORMAT : formatDrafts).emphasis
                        }
                        keptParagraph={keptParagraph}
                        marginEditing={marginEditing}
                        onExitMarginEditing={closeMarginEditing}
                        onOpenNoteEditing={openNote}
                        pageNumber={index + 1}
                        pageReferences={pageReferences}
                        pageBlocks={laid.blocks}
                        pageFloats={laid.floats}
                        pageTextBoxes={laid.textBoxes}
                        pageLayout={laid}
                        selectedParagraphId={clean ? null : selectedParagraphId}
                        onSelectParagraph={selectParagraph}
                        selectionSegments={paintedSegments}
                        selectionHandlers={documentSelection.handlers}
                        onTextSelection={handleTextSelection}
                        drafts={viewState.drafts}
                        onRunTextChange={handleRunTextChange}
                        editing={!readOnly}
                        inserts={paintedInserts}
                        deletedParagraphIds={viewState.deletedParagraphIds}
                        extraRuns={viewState.extraRuns}
                        onInsertTextChange={handleInsertTextChange}
                        onInsertParagraph={handleInsertParagraph}
                        onDeleteParagraph={handleDeleteParagraph}
                        onJoinPrevious={handleJoinPrevious}
                        onWordEdit={wordEditHandler}
                        restoreCaret={clean ? null : restoreCaret}
                        imageUrls={workingCopy?.imageUrls ?? EMPTY_IMAGE_URLS}
                        onFocusParagraph={focusParagraph}
                        onMoveCaret={moveCaret}
                        chromeless={view === 'web'}
                      />
                    </DocumentPage>
                  </div>
                ))}
              </FootnoteNavigation>
            </div>
          </DocumentDesk>
        </InlineChangeReview.Provider>
        {activeSidePanel ? (
          <EditorSidePanel
            width={resolvedPanelWidth}
            onWidthChange={changePanelWidth}
          >
            {activeSidePanel}
          </EditorSidePanel>
        ) : null}
      </div>

      <DocumentPrintStyle box={pages[0]?.box} />

      <EditorFormattingPanel
        open={formattingPanel.open && !changesHidden}
        onOpenChange={formattingPanel.onOpenChange}
        editor={rootRef}
        onReserveHeight={formattingPanel.setReservedHeight}
        format={format}
      />
      <EditorCommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        menus={menus}
      />
      {insertions.dialogs}
      <EditorSelectionToolbar
        visible={selection !== null && !readOnly && !comments.writing}
        format={format}
        position={selectionPosition}
        canComment={comments.startUnavailable === undefined}
        onComment={comments.start}
      />

      <footer
        className="scribo-status-bar"
        data-document-status-bar
        aria-label="Document status"
      >
        <span className="scribo-status-item">
          {counts.pages} {counts.pages === 1 ? 'page' : 'pages'}
        </span>
        <span className="scribo-status-item scribo-status-item--paragraphs">
          {counts.paragraphs}{' '}
          {counts.paragraphs === 1 ? 'paragraph' : 'paragraphs'}
        </span>
        <span className="scribo-status-item scribo-status-item--words">
          {counts.words} {counts.words === 1 ? 'word' : 'words'}
        </span>
        <StatusCount
          className="scribo-status-item--changes"
          onOpen={onOpenReview && (() => onOpenReview('change'))}
        >
          {changeCount} {changeCount === 1 ? 'change' : 'changes'}
        </StatusCount>
        <StatusCount
          className="scribo-status-item--comments"
          onOpen={onOpenReview && (() => onOpenReview('comment'))}
        >
          {commentCount} {commentCount === 1 ? 'comment' : 'comments'}
        </StatusCount>
        <span className="scribo-status-item scribo-status-item--footnotes">
          {counts.footnotes} {counts.footnotes === 1 ? 'footnote' : 'footnotes'}
        </span>
        {trackChanges ? (
          <span className="scribo-status-flag">Track changes on</span>
        ) : null}
        {view === 'web' ? (
          <span className="scribo-status-flag">Web layout</span>
        ) : null}
        {notice ? (
          <span role="status" className="scribo-status-flag truncate">
            {notice}
          </span>
        ) : null}
        {statusBarText ? (
          <span
            className="scribo-status-text ms-auto truncate"
            title={statusBarText}
          >
            {statusBarText}
          </span>
        ) : null}
        <span
          className={
            statusBarText
              ? 'scribo-status-zoom tabular-nums'
              : 'scribo-status-zoom ms-auto tabular-nums'
          }
        >
          {formatZoom(currentZoom)}%
        </span>
      </footer>
    </section>
  )
}

function hiddenChangesNote(
  clean: CleanCopy | undefined,
  hostReadOnly: boolean,
): string {
  if (!clean) return 'Hiding changes…'
  const { hidden, stillShown } = clean
  const count = (changes: number) =>
    `${String(changes)} ${changes === 1 ? 'change' : 'changes'}`
  return [
    hidden === 0 && stillShown === 0
      ? 'There are no changes to hide.'
      : `${count(hidden)} hidden.`,
    stillShown > 0
      ? `${count(stillShown)} couldn’t be worked out, so the page shows ${stillShown === 1 ? 'it' : 'them'} as before.`
      : '',
    hostReadOnly ? '' : 'You can’t edit until you show changes again.',
  ]
    .filter(Boolean)
    .join(' ')
}

const LIST_BUTTONS = [
  {
    kind: 'bullet',
    label: 'Bullets',
    canApply: 'canApplyBullet',
    Icon: ListBullets,
  },
  {
    kind: 'number',
    label: 'Numbering',
    canApply: 'canApplyNumber',
    Icon: ListNumbers,
  },
  {
    kind: 'multilevel',
    label: 'Multilevel numbering',
    canApply: 'canApplyMultilevel',
    Icon: TreeStructure,
  },
] as const

function formatBarItems({
  format,
  editing,
  formattingPanel,
}: {
  format: DocumentFormatToolbar
  editing: boolean
  formattingPanel: Pick<
    ReturnType<typeof useFormattingPanel>,
    'open' | 'toggle' | 'toggleRef'
  >
}): ReactNode[] {
  const disabled = !editing
  const emphasisDisabled = disabled || Boolean(format.emphasisUnavailable)
  const disabledReason = !editing
    ? 'Place the cursor in the document to format.'
    : (format.emphasisUnavailable ?? 'Requires an editable document.')
  const fontOptions = [
    { value: '', label: 'Document default' },
    ...FONT_FAMILY_OPTIONS,
  ]
  const sizeOptions = [{ value: '', label: 'Default' }, ...FONT_SIZE_OPTIONS]
  const colourOptions = [{ value: '', label: 'Automatic' }, ...FONT_COLOURS]
  const styleOptions = [
    { value: '', label: 'No direct style' },
    ...format.paragraphStyles.map((style) => ({
      value: style.styleId,
      label: paragraphStyleLabel(style.name, style.styleId),
    })),
  ]
  const stylesDisabled = disabled || format.paragraphStyles.length === 0
  const stylesReason =
    format.paragraphStyles.length === 0
      ? 'This document has no paragraph styles.'
      : disabledReason
  return [
    <div
      key="font"
      className="flex shrink-0 items-center gap-1"
      data-format-group="font"
    >
      <EditorSelect
        label="Font family"
        className="scribo-font-family w-36"
        value={format.fontFamily ?? ''}
        options={fontOptions}
        disabled={emphasisDisabled}
        disabledReason={disabledReason}
        placeholder="Calibri"
        onChange={(value) => format.onFontFamily(value === '' ? null : value)}
      />
      <EditorSelect
        label="Font size"
        className="scribo-font-size w-20"
        value={format.fontSize == null ? '' : String(format.fontSize)}
        options={sizeOptions}
        disabled={emphasisDisabled}
        disabledReason={disabledReason}
        placeholder="11"
        onChange={(value) =>
          format.onFontSize(value === '' ? null : Number(value))
        }
      />
    </div>,
    <div
      key="character"
      className="flex shrink-0 items-center gap-1"
      data-format-group="character"
    >
      <FormatDivider />
      <EditorIconButton
        label="Bold"
        hint="Bold"
        pressed={format.bold}
        disabled={emphasisDisabled}
        disabledReason={disabledReason}
        onClick={format.onToggleBold}
        icon={<TextB size={16} aria-hidden />}
      />
      <EditorIconButton
        label="Italic"
        hint="Italic"
        pressed={format.italic}
        disabled={emphasisDisabled}
        disabledReason={disabledReason}
        onClick={format.onToggleItalic}
        icon={<TextItalic size={16} aria-hidden />}
      />
      <EditorIconButton
        label="Underline"
        hint="Underline"
        pressed={format.underline}
        disabled={emphasisDisabled}
        disabledReason={disabledReason}
        onClick={format.onToggleUnderline}
        icon={<TextUnderline size={16} aria-hidden />}
      />
      <EditorIconButton
        label="Strikethrough"
        hint="Strikethrough"
        pressed={format.strikethrough}
        disabled={emphasisDisabled}
        disabledReason={disabledReason}
        onClick={format.onToggleStrikethrough}
        icon={<TextStrikethrough size={16} aria-hidden />}
      />
    </div>,
    <div
      key="alignment"
      className="flex shrink-0 items-center gap-1"
      data-format-group="alignment"
    >
      <FormatDivider />
      <EditorIconButton
        label="Align left"
        hint="Align left"
        pressed={format.alignment === 'left'}
        disabled={disabled}
        disabledReason={disabledReason}
        onClick={() => format.onAlignment('left')}
        icon={<TextAlignLeft size={16} aria-hidden />}
      />
      <EditorIconButton
        label="Align centre"
        hint="Align centre"
        pressed={format.alignment === 'center'}
        disabled={disabled}
        disabledReason={disabledReason}
        onClick={() => format.onAlignment('center')}
        icon={<TextAlignCenter size={16} aria-hidden />}
      />
      <EditorIconButton
        label="Align right"
        hint="Align right"
        pressed={format.alignment === 'right'}
        disabled={disabled}
        disabledReason={disabledReason}
        onClick={() => format.onAlignment('right')}
        icon={<TextAlignRight size={16} aria-hidden />}
      />
      <EditorIconButton
        label="Justify"
        hint="Justify"
        pressed={format.alignment === 'both'}
        disabled={disabled}
        disabledReason={disabledReason}
        onClick={() => format.onAlignment('both')}
        icon={<TextAlignJustify size={16} aria-hidden />}
      />
      <FormatDivider />
      {LIST_BUTTONS.map(({ kind, label, canApply, Icon }) => (
        <EditorIconButton
          key={kind}
          label={label}
          hint={label}
          pressed={format.listKind === kind}
          disabled={disabled || !format[canApply]}
          disabledReason={
            editing ? 'This document has no such list style.' : disabledReason
          }
          onClick={() => format.onToggleList(kind)}
          icon={<Icon size={16} aria-hidden />}
        />
      ))}
    </div>,
    <div
      key="colour"
      className="flex shrink-0 items-center gap-1"
      data-format-group="colour"
    >
      <FormatDivider />
      <EditorSelect
        label="Text colour"
        className="scribo-text-colour w-32"
        value={fontColourSelectValue(format.colour)}
        options={colourOptions}
        disabled={emphasisDisabled}
        disabledReason={disabledReason}
        onChange={(value) => format.onColour(value === '' ? null : value)}
      />
    </div>,
    <div
      key="style"
      className="flex shrink-0 items-center gap-1"
      data-format-group="style"
    >
      <FormatDivider />
      <EditorSelect
        label="Paragraph style"
        className="scribo-paragraph-style w-44"
        value={format.paragraphStyleMixed ? '__mixed' : format.paragraphStyleId}
        options={styleOptions}
        disabled={stylesDisabled}
        disabledReason={stylesReason}
        placeholder={format.paragraphStyleMixed ? 'Mixed styles' : 'Style'}
        onChange={(value) =>
          format.onParagraphStyle(value === '' ? null : value)
        }
      />
    </div>,
    <div
      key="more"
      className="flex shrink-0 items-center gap-1"
      data-format-group="more"
    >
      <FormatDivider />
      <EditorIconButton
        label="More formatting"
        hint={`Font, paragraph and page (${formatShortcut(FORMATTING_PANEL_SHORTCUT)})`}
        keyshortcuts={shortcutAttribute(FORMATTING_PANEL_SHORTCUT)}
        expanded={formattingPanel.open}
        buttonRef={formattingPanel.toggleRef}
        onClick={formattingPanel.toggle}
        icon={<TextAa size={16} aria-hidden />}
      />
    </div>,
  ]
}

function FormatDivider() {
  return <span className="scribo-ribbon-divider" aria-hidden />
}

function paragraphStyleLabel(name: string, styleId: string) {
  const label = name.trim() === '' ? styleId : name.trim()
  return label
    .split(/(\s+)/u)
    .map((part) =>
      /^\s+$/u.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join('')
}

function StatusCount({
  className,
  onOpen,
  children,
}: {
  className: string
  onOpen?: () => void
  children: ReactNode
}) {
  if (!onOpen)
    return <span className={`scribo-status-item ${className}`}>{children}</span>
  return (
    <button
      type="button"
      className={`scribo-status-item scribo-status-button ${className}`}
      onClick={onOpen}
    >
      {children}
    </button>
  )
}
