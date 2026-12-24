import type { ReactNode } from 'react'

import type { ZoomMode } from './zoom'
import type {
  DocumentCitationsToolbar,
  DocumentClipboardToolbar,
  DocumentFindToolbar,
  DocumentFormatToolbar,
  DocumentMarkingsToolbar,
  DocumentReviewToolbar,
  DocumentStructureToolbar,
  LegalChecksFocus,
} from './ribbon-types'
import type { ToolbarLayout } from './toolbar-layout'

export type EditorMenuId =
  'file' | 'edit' | 'insert' | 'format' | 'review' | 'view'

type EditorCommandHost = 'quick-access' | 'font-panel'

export type EditorCommand = {
  id: string
  label: string
  status?: string
  icon?: ReactNode
  shortcut?: readonly string[]
  hint?: string
  pressed?: boolean
  checked?: boolean
  disabled?: boolean
  disabledReason?: string
  soon?: boolean | string
  stayOpen?: boolean
  opensSurface?: boolean
  hidden?: boolean
  host?: EditorCommandHost
  run?: () => void
}

export type EditorMenuItem = EditorCommand

export const ALL_COMMANDS_SHORTCUT = ['primary', 'K'] as const

export type EditorMenuGroup = {
  label: string
  commands: EditorCommand[]
  select?: { label?: string; placeholder?: string; wide?: boolean }
}

export type EditorMenu = {
  id: EditorMenuId
  label: string
  groups: readonly EditorMenuGroup[]
}

export type CitationStyle = 'oscola' | 'house'

export type InsertRibbonProps = {
  structure?: DocumentStructureToolbar
  breakUnavailable?: string
  onPageBreak?: () => void
  onSectionBreak?: () => void
  citationStyle?: CitationStyle
  onCitationStyle?: (style: CitationStyle) => void
  canInsertAuthority?: boolean
  citations?: DocumentCitationsToolbar
}

export type EditorChromeProps = InsertRibbonProps & {
  canEdit: boolean
  trackChanges: boolean
  zoom: number
  zoomMode?: ZoomMode
  commentsOpen: boolean
  changesOpen: boolean
  authoritiesOpen?: boolean
  infoOpen: boolean
  commentCount: number
  changeCount: number
  canUndo?: boolean
  canRedo?: boolean
  onToggleComments?: () => void
  newComment?: { run: () => void; unavailable?: string }
  onToggleChanges?: () => void
  onToggleAuthorities?: () => void
  onToggleInfo?: () => void
  legalChecks?: {
    open: LegalChecksFocus | null
    onOpen: (focus: LegalChecksFocus) => void
  }
  onOpenVerify?: () => void
  onToggleTrackChanges?: () => void
  changesShown: boolean
  onToggleChangesShown?: () => void
  onZoom: (next: number) => void
  onZoomMode?: (mode: ZoomMode) => void
  onExportText?: () => void
  onExportShareSafe?: () => void
  onRedact?: () => void
  onOpen?: () => void
  onSaveAs?: () => void
  onDownload?: () => void
  onPrint: () => void
  onUndo: () => void
  onRedo: () => void
  onInsertParagraph?: () => void
  onDeleteParagraph?: () => void
  deleteParagraphReason?: string
  format?: DocumentFormatToolbar
  clipboard?: DocumentClipboardToolbar
  find?: DocumentFindToolbar
  review?: DocumentReviewToolbar
  markings?: DocumentMarkingsToolbar
  view: 'print' | 'web'
  onView: (view: 'print' | 'web') => void
  rulerOn: boolean
  onToggleRuler: () => void
  navOpen: boolean
  onToggleNavPane: () => void
  spelling: boolean
  onToggleSpelling: () => void
  onOpenCompare?: () => void
  verify?: {
    available: boolean
    reason: string
    pending: boolean
    label?: string
    detail?: string
    onCheck?: () => void
  }
  onSave: () => void
  canSave: boolean
  saveReason?: string
}

export type EditorChromeActions = {
  openFormatting: () => void
  openFind: () => void
  openPalette: () => void
  openTable: () => void
  openLink: () => void
  openCrossReference: () => void
  openAuthority: () => void
  closeStory: () => void
  toolbarLayout?: ToolbarLayout
  onToolbarLayout?: (layout: ToolbarLayout) => void
}

export const FORMATTING_PANEL_SHORTCUT = ['primary', 'D'] as const

export const EDITING_HINT = 'Requires an editable document.'
