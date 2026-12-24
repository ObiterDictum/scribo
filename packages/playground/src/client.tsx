import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SVGProps,
} from 'react'
import { createRoot } from 'react-dom/client'

import type {
  DocumentEditOperation,
  DocumentModelWire,
} from '@scribo/contracts'
import {
  ScriboEditor,
  clampSidePanelWidth,
  useLatestCallback,
  useWorkingCopy,
  type EditorDraft,
  SIDE_PANEL_DEFAULT_WIDTH,
  type ZoomMode,
} from '@scribo/react'
import type {
  CombineChoice,
  CombinedDraft,
  CombinedSeparateDraft,
  DocumentBlame,
  HistoryReceipt,
  Milestone,
  TrackerRefusal,
  VersionComparison,
} from 'stet'

import {
  AuthorshipView,
  SemanticCompareView,
  createAuthorPalette,
  formatTimestamp,
  relativeTime,
} from './history-panel'
import { CombineDraftView } from './combine-draft-view'
import {
  canUseLocalFiles,
  chooseFileToOpen,
  chooseFileToSave,
  documentOf,
  fileOf,
  forgetFile,
  mayWrite,
  rememberFile,
  writeFile,
  type LocalFile,
} from './local-file'
import type { DocumentSummary } from './model-summary'
import type { ReturnedCheck } from './returned-copies'
import { FilePassword, MaybeReturned } from './returned-dialogs'
import { ReturnedDraftView } from './returned-draft-view'
import { SendDialog, SentMarks, type Sending } from './send-dialog'
import type { SentSummary } from './sent-copies'
import { DraftOf, SeparateDrafts, type DraftSummary } from './separate-drafts'
import { BackupDialog, BackupInfo, RestoreDialog } from './library-backup'
import {
  EncryptionDialog,
  EncryptionInfo,
  LibraryBar,
  UnlockLibrary,
  type LibraryState,
} from './library-encryption'
import {
  ChangedAfterConfirming,
  ConfirmedInfo,
  ConfirmedMark,
} from './confirmed-label'
import type { ConfirmedVersions } from './confirmed-versions'
import { YourName } from './your-name'
import {
  encryptUnsavedEdits,
  keepUnsavedEdits,
  unsavedEditsOf,
  type UnsavedEdits,
} from './unsaved-edits'

type DocumentVersionMeta = {
  readonly versionId: string
  readonly parentVersionId: string | null
  readonly contentHash: string
  readonly authorId: string
  readonly authorName: string
  readonly createdAt: string
  readonly reason: string | null
  readonly restoredFromVersionId?: string
}

type DocumentPayload = {
  readonly documentId: string
  readonly title: string
  readonly version: DocumentVersionMeta
  readonly versions: readonly DocumentVersionMeta[]
  readonly summary: DocumentSummary
  readonly model: DocumentModelWire
}

type VersionPayload = {
  readonly documentId: string
  readonly title: string
  readonly version: DocumentVersionMeta
  readonly summary: DocumentSummary
  readonly model: DocumentModelWire
}

type HistoryPayload = {
  readonly documentId: string
  readonly latestVersionId: string | null
  readonly rootVersionId: string | null
  readonly isValid: boolean
  readonly issues: readonly TrackerRefusal[]
  readonly versions: readonly DocumentVersionMeta[]
  readonly milestones: readonly Milestone[]
  readonly sent: readonly SentSummary[]
  readonly drafts: readonly DraftSummary[]
  readonly draftOf: DraftSummary | null
  readonly confirmed: ConfirmedVersions
}

type MilestonePayload = {
  readonly milestone: Milestone
  readonly milestones: readonly Milestone[]
}

/** The document itself stays on the server until it is saved. */
type CombinedPreview = Omit<CombinedDraft, 'bytes'>

type CombiningDraft = {
  readonly title: string
  readonly combined: Omit<CombinedSeparateDraft, 'bytes'>
}

type ReturnedDraft = {
  readonly file: File
  readonly password: string | null
  readonly check: ReturnedCheck
  readonly matchedByScribo: boolean
}

type FileCheck =
  | { readonly result: 'new' }
  | {
      readonly result: 'maybe'
      readonly documentId: string
      readonly title: string
      readonly sendings: readonly SentSummary[]
    }
  | {
      readonly result: 'returned'
      readonly documentId: string
      readonly check: ReturnedCheck
    }

type MaybeReturnedFile = {
  readonly file: File
  readonly handle: FileSystemFileHandle | undefined
  readonly found: Extract<FileCheck, { result: 'maybe' }>
  readonly versions: readonly DocumentVersionMeta[]
}

type ProtectedFile = {
  readonly file: File
  readonly wasWrong: boolean
  readonly open: (password: string) => void
}

type ReceiptPayload = { readonly receipt: HistoryReceipt }

type ReceiptVerifyPayload =
  | { readonly valid: true }
  | { readonly valid: false; readonly refusal: TrackerRefusal }

type RestorePayload = DocumentPayload & {
  readonly restore: {
    readonly targetVersionId: string
    readonly restoredFromVersionId: string
    readonly previousLatestVersionId: string | null
    readonly identical: boolean
    readonly identicalContent: boolean
  }
}

type ProfileInfo = {
  readonly id: string
  readonly title: string
  readonly profile: string
  readonly description: string
  readonly features: readonly string[]
  readonly expectedBehavior: string
  readonly sha256: string
}

type ProfilesPayload = { readonly profiles: readonly ProfileInfo[] }

type DocumentListItem = {
  readonly documentId: string
  readonly title: string
  readonly versionCount: number
  readonly headVersion: DocumentVersionMeta | null
}

type DocumentsListPayload = { readonly documents: readonly DocumentListItem[] }

type ComparePayload = {
  readonly documentId: string
  readonly title: string
  readonly left: DocumentVersionMeta
  readonly right: DocumentVersionMeta
  readonly equivalent: boolean
  readonly result:
    | { readonly equivalent: true }
    | {
        readonly equivalent: false
        readonly reason: string
        readonly partName?: string
      }
  readonly differences: readonly {
    readonly reason: string
    readonly partName?: string
  }[]
  readonly summary: {
    readonly left: {
      readonly versionId: string
      readonly counts: DocumentSummary['counts']
    }
    readonly right: {
      readonly versionId: string
      readonly counts: DocumentSummary['counts']
    }
  }
}

type ApiError = Error & {
  status?: number
  code?: string | null
  data?: unknown
}

type Notice = {
  readonly kind: 'ok' | 'warn' | 'error' | 'info'
  readonly title: string
  readonly detail?: string
  readonly actions?: readonly NoticeAction[]
}

type NoticeAction = { readonly label: string; readonly run: () => void }

type PanelTab = 'history' | 'compare' | 'authorship' | 'info'

const SIDEBAR_STORAGE_KEY = 'scribo.playground.sidebarExpanded'
const SIDE_PANEL_STORAGE_KEY = 'scribo.playground.sidePanelOpen'
const SIDE_PANEL_WIDTH_STORAGE_KEY = 'scribo.playground.sidePanelWidth'
const SIDE_PANEL_WIDE_VIEWPORT = 1440

type Person = { readonly id: string; readonly name: string }

function readStoredFlag(key: string): boolean | null {
  try {
    const stored = window.localStorage.getItem(key)
    if (stored === 'true') return true
    if (stored === 'false') return false
  } catch {
    // Ignore storage failures (private mode, disabled storage).
  }
  return null
}

function writeStoredFlag(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, String(value))
  } catch {
    // Ignore storage failures (private mode, disabled storage).
  }
}

function readStoredPanelWidth(): number {
  try {
    const stored = window.localStorage.getItem(SIDE_PANEL_WIDTH_STORAGE_KEY)
    if (stored !== null) {
      const value = Number(stored)
      if (Number.isFinite(value)) return clampSidePanelWidth(value)
    }
  } catch {
    // Ignore storage failures (private mode, disabled storage).
  }
  return SIDE_PANEL_DEFAULT_WIDTH
}

function writeStoredPanelWidth(value: number) {
  try {
    window.localStorage.setItem(SIDE_PANEL_WIDTH_STORAGE_KEY, String(value))
  } catch {
    // Ignore storage failures (private mode, disabled storage).
  }
}

function defaultPanelOpen() {
  return (
    typeof window !== 'undefined' &&
    window.innerWidth >= SIDE_PANEL_WIDE_VIEWPORT
  )
}

function documentPath(documentId: string, suffix = '') {
  return `/api/documents/${encodeURIComponent(documentId)}${suffix}`
}

function jsonOptions(payload: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }
}

async function readResponse(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? ''
  let data: unknown = null
  if (contentType.includes('application/json')) {
    data = await response.json().catch(() => null)
  } else {
    data = await response.text().catch(() => '')
  }
  if (!response.ok) {
    const record =
      typeof data === 'object' && data !== null
        ? (data as Record<string, unknown>)
        : null
    const message =
      typeof record?.error === 'string'
        ? record.error
        : `Request failed with HTTP ${String(response.status)}`
    const error = new Error(message) as ApiError
    error.status = response.status
    error.code = typeof record?.code === 'string' ? record.code : null
    error.data = data
    throw error
  }
  return data
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  return (await readResponse(response)) as T
}

function firstRun(summary: DocumentSummary) {
  for (const paragraph of summary.paragraphs) {
    for (const run of paragraph.runs) {
      if (run.text.length > 0) return run
    }
  }
  for (const paragraph of summary.paragraphs) {
    const run = paragraph.runs[0]
    if (run) return run
  }
  return null
}

function shortHash(hash: string) {
  return hash.slice(0, 12)
}

function versionNumber(
  versions: readonly DocumentVersionMeta[],
  versionId: string | null | undefined,
) {
  if (!versionId) return null
  const index = versions.findIndex((version) => version.versionId === versionId)
  return index >= 0 ? index + 1 : null
}

function versionIndexLabel(
  versions: readonly DocumentVersionMeta[],
  versionId: string | null | undefined,
) {
  if (!versionId) return '—'
  const index = versions.findIndex((version) => version.versionId === versionId)
  return index >= 0 ? `Version ${String(index + 1)}` : 'Version'
}

function errorMessage(error: unknown) {
  const apiError = error as ApiError
  return apiError.message || String(error)
}

function milestoneRefusalMessage(error: unknown) {
  const apiError = error as ApiError
  switch (apiError.code) {
    case 'milestone_conflict':
      return 'That name is already used in this document.'
    case 'invalid_milestone':
      return 'That milestone is not valid. Use a name of up to 120 characters.'
    case 'document_final':
      return 'This document is final. No further milestones can be added.'
    case 'version_not_found':
      return 'That version is no longer available.'
    case 'invalid_author':
      return 'The selected author is not valid.'
    case 'milestones_unavailable':
      return 'Milestones are not available for this document.'
    default:
      return 'The milestone could not be saved.'
  }
}

function describeReceiptCheck(result: ReceiptVerifyPayload) {
  if (result.valid) {
    return { ok: true, text: 'This receipt matches the current history.' }
  }
  switch (result.refusal.code) {
    case 'history_rewritten':
      return {
        ok: false,
        text: 'The history has changed since this receipt was issued.',
      }
    case 'integrity_mismatch':
      return {
        ok: false,
        text: 'A stored version no longer matches its recorded content.',
      }
    case 'invalid_receipt':
      return { ok: false, text: "That doesn't look like a receipt." }
    case 'document_not_found':
    case 'version_not_found':
      return {
        ok: false,
        text: 'This receipt is for a different document or version.',
      }
    default:
      return { ok: false, text: 'This receipt could not be checked.' }
  }
}

function PgIcon({
  size = 16,
  children,
  ...rest
}: Omit<SVGProps<SVGSVGElement>, 'children'> & {
  readonly size?: number
  readonly children: ReactNode
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  )
}

function IconPlus({ size = 16 }: { readonly size?: number }) {
  return (
    <PgIcon size={size}>
      <path d="M12 5v14M5 12h14" />
    </PgIcon>
  )
}

function IconPanelLeft({ size = 16 }: { readonly size?: number }) {
  return (
    <PgIcon size={size}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </PgIcon>
  )
}

function IconRestore({ size = 16 }: { readonly size?: number }) {
  return (
    <PgIcon size={size}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </PgIcon>
  )
}

function IconFolder({ size = 16 }: { readonly size?: number }) {
  return (
    <PgIcon size={size}>
      <path d="M3 19V6a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
    </PgIcon>
  )
}

function IconX({ size = 14 }: { readonly size?: number }) {
  return (
    <PgIcon size={size}>
      <path d="M6 6l12 12M18 6L6 18" />
    </PgIcon>
  )
}

function IconCheckCircle({ size = 16 }: { readonly size?: number }) {
  return (
    <PgIcon size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12l3 3 5-6" />
    </PgIcon>
  )
}

function IconAlert({ size = 16 }: { readonly size?: number }) {
  return (
    <PgIcon size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16h.01" />
    </PgIcon>
  )
}

function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return `${String(count)} ${count === 1 ? singular : pluralForm}`
}

function describeCounts(counts: DocumentSummary['counts']) {
  const items = [
    plural(counts.paragraphs, 'paragraph'),
    counts.tables > 0 ? plural(counts.tables, 'table') : null,
    counts.comments > 0 ? plural(counts.comments, 'comment') : null,
    counts.footnotes > 0 ? plural(counts.footnotes, 'footnote') : null,
    counts.endnotes > 0 ? plural(counts.endnotes, 'endnote') : null,
    counts.trackedChanges > 0
      ? plural(counts.trackedChanges, 'tracked change')
      : null,
  ].filter((item): item is string => item !== null)
  return items.join(' · ')
}

const STORY_NAMES: Record<string, readonly [string, string]> = {
  header: ['header', 'headers'],
  footer: ['footer', 'footers'],
}

function describeStories(stories: DocumentSummary['stories']) {
  const counts = new Map<string, number>()
  for (const story of stories) {
    if (!(story.kind in STORY_NAMES)) continue
    counts.set(story.kind, (counts.get(story.kind) ?? 0) + 1)
  }
  const items = [...counts].map(([kind, count]) => {
    const [one, many] = STORY_NAMES[kind] ?? [kind, kind]
    return count === 1 ? `1 ${one}` : `${String(count)} ${many}`
  })
  return items.length > 0 ? `Also has ${items.join(' and ')}` : null
}

function CountGrid({ counts }: { counts: DocumentSummary['counts'] }) {
  const items: readonly (readonly [string, number])[] = [
    ['Paragraphs', counts.paragraphs],
    ['Tables', counts.tables],
    ['Comments', counts.comments],
    ['Footnotes', counts.footnotes],
    ['Endnotes', counts.endnotes],
    ['Tracked', counts.trackedChanges],
  ]
  return (
    <div className="pg-counts">
      {items.map(([label, value]) => (
        <div key={label} className="pg-count">
          <span className="pg-count-value">{value}</span>
          <span className="pg-count-label">{label}</span>
        </div>
      ))}
    </div>
  )
}

function App({
  library,
  onLibraryChange,
}: {
  readonly library: LibraryState
  onLibraryChange(): Promise<void>
}) {
  const [libraryDialog, setLibraryDialog] = useState<
    'encryption' | 'backup' | 'restore' | null
  >(null)
  const [profiles, setProfiles] = useState<readonly ProfileInfo[]>([])
  const [documentsList, setDocumentsList] = useState<
    readonly DocumentListItem[]
  >([])
  const [activeDoc, setActiveDoc] = useState<DocumentPayload | null>(null)
  const [editorKey, setEditorKey] = useState(0)
  const [pendingOps, setPendingOps] = useState<
    readonly DocumentEditOperation[]
  >([])
  const [notice, setNotice] = useState<Notice | null>(null)
  const [conflictBanner, setConflictBanner] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [trackChanges, setTrackChanges] = useState(false)
  const [zoom, setZoom] = useState(100)
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit-width')
  const [showRuler, setShowRuler] = useState(true)
  const [sidePanelPreference, setSidePanelPreference] = useState<
    boolean | null
  >(() => readStoredFlag(SIDE_PANEL_STORAGE_KEY))
  const [sidePanelWidth, setSidePanelWidth] = useState(() =>
    readStoredPanelWidth(),
  )
  const [sidebarPreference, setSidebarPreference] = useState<boolean | null>(
    () => readStoredFlag(SIDEBAR_STORAGE_KEY),
  )
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const [newMenuAnchor, setNewMenuAnchor] = useState<{
    readonly top: number
    readonly left: number
    readonly width: number
    readonly side: 'inline' | 'rail'
  } | null>(null)
  const [panelTab, setPanelTab] = useState<PanelTab>('history')
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    null,
  )
  const [reason, setReason] = useState('')
  const [compareLeft, setCompareLeft] = useState('')
  const [compareRight, setCompareRight] = useState('')
  const [packageCompare, setPackageCompare] = useState<ComparePayload | null>(
    null,
  )
  const [semanticCompare, setSemanticCompare] =
    useState<VersionComparison | null>(null)
  const [compareLoading, setCompareLoading] = useState(false)
  const [compareError, setCompareError] = useState<string | null>(null)
  const [compareNonce, setCompareNonce] = useState(0)
  const [historyData, setHistoryData] = useState<HistoryPayload | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [historyNonce, setHistoryNonce] = useState(0)
  const [blameData, setBlameData] = useState<DocumentBlame | null>(null)
  const [blameLoading, setBlameLoading] = useState(false)
  const [blameError, setBlameError] = useState<string | null>(null)
  const [blameNonce, setBlameNonce] = useState(0)
  const [technicalOpen, setTechnicalOpen] = useState(false)
  const [viewedVersion, setViewedVersion] = useState<VersionPayload | null>(
    null,
  )
  const [person, setPerson] = useState<Person | null>(null)
  const [milestoneVersionId, setMilestoneVersionId] = useState<string | null>(
    null,
  )
  const [milestoneLabel, setMilestoneLabel] = useState('')
  const [milestoneNote, setMilestoneNote] = useState('')
  const [milestoneFinal, setMilestoneFinal] = useState(false)
  const [milestoneError, setMilestoneError] = useState<string | null>(null)
  const [milestoneSaving, setMilestoneSaving] = useState(false)
  const [receipt, setReceipt] = useState<HistoryReceipt | null>(null)
  const [receiptError, setReceiptError] = useState<string | null>(null)
  const [receiptNonce, setReceiptNonce] = useState(0)
  const [receiptCheckOpen, setReceiptCheckOpen] = useState(false)
  const [receiptInput, setReceiptInput] = useState('')
  const [receiptCheckResult, setReceiptCheckResult] = useState<{
    readonly ok: boolean
    readonly text: string
  } | null>(null)
  const [receiptChecking, setReceiptChecking] = useState(false)
  const [returnedDraft, setReturnedDraft] = useState<ReturnedDraft | null>(null)
  const [combinedDraft, setCombinedDraft] = useState<CombinedPreview | null>(
    null,
  )
  const [combiningDraft, setCombiningDraft] = useState<CombiningDraft | null>(
    null,
  )
  const [sendingVersionId, setSendingVersionId] = useState<string | null>(null)
  const [maybeReturned, setMaybeReturned] = useState<MaybeReturnedFile | null>(
    null,
  )
  const [protectedFile, setProtectedFile] = useState<ProtectedFile | null>(null)
  const [openFileOf, setOpenFileOf] = useState<{
    readonly documentId: string
    readonly file: LocalFile
  } | null>(null)
  const openFileRef = useRef(openFileOf)
  const [initialDraft, setInitialDraft] = useState<EditorDraft>()
  const editorDraftRef = useRef<EditorDraft | null>(null)
  // The document whose edits are being kept, once any kept before are back.
  const [keepingFor, setKeepingFor] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [editsKept, setEditsKept] = useState<'yes' | 'soon' | 'failed'>('yes')

  const activeDocRef = useRef<DocumentPayload | null>(null)
  const pendingOpsRef = useRef<readonly DocumentEditOperation[]>([])
  // The document as it is with insertions that are not saved yet.
  const copy = useWorkingCopy(activeDoc?.model, async () => {
    const doc = activeDocRef.current
    if (!doc) throw new Error('No document is open.')
    const response = await fetch(
      documentPath(
        doc.documentId,
        `/versions/${encodeURIComponent(doc.version.versionId)}/download`,
      ),
    )
    if (!response.ok) throw new Error('The document could not be read.')
    return new Uint8Array(await response.arrayBuffer())
  })
  const batchesRef = useRef(copy.batches)
  batchesRef.current = copy.batches
  const hasEdits = () =>
    pendingOpsRef.current.length > 0 || batchesRef.current.length > 0
  const busyRef = useRef(false)
  const initialLoadRef = useRef(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const returnedInputRef = useRef<HTMLInputElement | null>(null)
  const newMenuRef = useRef<HTMLDivElement | null>(null)
  const newButtonRef = useRef<HTMLButtonElement | null>(null)

  const sidebarExpanded = sidebarPreference ?? activeDoc === null
  const sidePanelOpen = sidePanelPreference ?? defaultPanelOpen()

  function markBusy(value: boolean) {
    busyRef.current = value
    setBusy(value)
  }

  function toggleSidebar() {
    const next = !sidebarExpanded
    setSidebarPreference(next)
    writeStoredFlag(SIDEBAR_STORAGE_KEY, next)
    setNewMenuOpen(false)
  }

  function setSidePanelOpen(next: boolean) {
    setSidePanelPreference(next)
    writeStoredFlag(SIDE_PANEL_STORAGE_KEY, next)
  }

  function toggleSidePanel() {
    setSidePanelOpen(!sidePanelOpen)
  }

  function handleSidePanelWidthChange(width: number) {
    const clamped = clampSidePanelWidth(width)
    setSidePanelWidth(clamped)
    writeStoredPanelWidth(clamped)
  }

  function showError(error: unknown, prefix: string) {
    const apiError = error as ApiError
    setNotice({
      kind: 'error',
      title: prefix,
      detail: apiError.message || String(error),
    })
  }

  const keepCopyAction: NoticeAction = {
    label: 'Save mine as a copy',
    run: () => void saveCopy(),
  }

  function conflictNotice(): Notice {
    return {
      kind: 'error',
      title: 'Someone saved a newer version',
      ...(hasEdits() ? { detail: 'Your edits are not saved yet.' } : {}),
      actions: [
        ...(hasEdits() ? [keepCopyAction] : []),
        { label: 'Open the newer version', run: () => void reloadLatest() },
      ],
    }
  }

  function showConflict() {
    setConflictBanner('Someone saved a newer version')
    setNotice(conflictNotice())
  }

  async function reloadAfterFinalRefusal() {
    const doc = activeDocRef.current
    if (doc) {
      try {
        const fresh = await api<DocumentPayload>(documentPath(doc.documentId))
        applyDocumentResponse(fresh)
        setHistoryNonce((value) => value + 1)
      } catch {
        // Keep the current document state when reloading fails.
      }
    }
    setNotice({
      kind: 'warn',
      title: "This document is final. Changes can't be saved.",
    })
  }

  async function reloadLatest() {
    const doc = activeDocRef.current
    if (!doc || busyRef.current || !confirmDiscard()) return
    markBusy(true)
    try {
      const data = await api<DocumentPayload>(documentPath(doc.documentId))
      applyDocumentResponse(data)
      setNotice(null)
    } catch (error) {
      showError(error, 'Could not reload document')
    } finally {
      markBusy(false)
    }
  }

  function dismissNotice() {
    if (notice?.kind === 'error') setConflictBanner(null)
    setNotice(null)
  }

  async function changeName(name: string) {
    try {
      const saved = await api<{ person: Person }>(
        '/api/person',
        jsonOptions({ name }),
      )
      setPerson(saved.person)
    } catch (error) {
      showError(error, 'Could not save your name')
    }
  }

  function authorFields() {
    return person ? { author: person } : {}
  }

  function refreshDocumentsList() {
    return api<DocumentsListPayload>('/api/documents')
      .then((data) => setDocumentsList(data.documents))
      .catch(() => undefined)
  }

  function applyDocumentResponse(
    data: DocumentPayload,
    options: { readonly keepEditor?: boolean } = {},
  ) {
    activeDocRef.current = data
    pendingOpsRef.current = []
    setActiveDoc(data)
    if (!options.keepEditor) {
      setEditorKey((key) => key + 1)
      setTrackChanges(data.model.trackRevisions)
    }
    setPendingOps([])
    setInitialDraft(undefined)
    setConflictBanner(null)
    setReason('')
    setSelectedVersionId(data.version.versionId)
    const headIndex = data.versions.findIndex(
      (version) => version.versionId === data.version.versionId,
    )
    const previous =
      headIndex > 0
        ? data.versions[headIndex - 1]
        : (data.versions[0] ?? data.version)
    setCompareLeft(previous.versionId)
    setCompareRight(data.version.versionId)
    setPackageCompare(null)
    setSemanticCompare(null)
    setCompareError(null)
    setHistoryData(null)
    setHistoryError(null)
    setBlameData(null)
    setBlameError(null)
    setViewedVersion(null)
    setMilestoneVersionId(null)
    setMilestoneLabel('')
    setMilestoneNote('')
    setMilestoneFinal(false)
    setMilestoneError(null)
    setReceipt(null)
    setReceiptError(null)
    setReceiptCheckOpen(false)
    setReceiptInput('')
    setReceiptCheckResult(null)
    setReturnedDraft(null)
    setCombinedDraft(null)
    setCombiningDraft(null)
    setSendingVersionId(null)
    void refreshDocumentsList()
  }

  const unsaved = pendingOps.length > 0 || copy.batches.length > 0
  useEffect(() => {
    if (!unsaved || editsKept === 'yes') return undefined
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved, editsKept])

  /** Stores the unsaved edits, or clears them when there are none. */
  const keepEdits = useLatestCallback(async () => {
    const doc = activeDocRef.current
    if (!doc || keepingFor !== doc.documentId) {
      if (hasEdits()) throw new Error('These edits are not being kept.')
      return
    }
    const draft = editorDraftRef.current
    await keepUnsavedEdits(
      doc.documentId,
      draft && hasEdits()
        ? {
            baseVersionId: doc.version.versionId,
            trackChanges,
            batches: batchesRef.current,
            operations: pendingOpsRef.current,
            draft,
          }
        : null,
    )
  })

  useEffect(() => {
    if (keepingFor === null || keepingFor !== activeDoc?.documentId) {
      setEditsKept('failed')
      return undefined
    }
    let current = true
    const keep = () => {
      keepEdits().then(
        () => current && setEditsKept('yes'),
        () => current && setEditsKept('failed'),
      )
    }
    setEditsKept('soon')
    // Edits just saved as a version must not come back as unsaved ones.
    const timer = window.setTimeout(keep, unsaved ? 400 : 0)
    const onHide = () => {
      if (document.visibilityState === 'hidden') keep()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      current = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [pendingOps, copy.batches, trackChanges, activeDoc, keepingFor])

  function handleApplyOperations(
    operations: DocumentEditOperation[],
    draft: EditorDraft,
  ) {
    editorDraftRef.current = draft
    pendingOpsRef.current = operations
    setPendingOps(operations)
  }

  function confirmDiscard() {
    return (
      !hasEdits() ||
      window.confirm('You have unsaved changes. Continue without saving them?')
    )
  }

  /** Before another document opens. Its edits will be there on coming back. */
  async function leaveDocument() {
    try {
      await keepEdits()
      return true
    } catch {
      return confirmDiscard()
    }
  }

  async function restoreEdits(
    doc: DocumentPayload,
    edits: UnsavedEdits,
    isCurrent: () => boolean,
  ) {
    if (edits.baseVersionId !== doc.version.versionId) {
      // The document has moved on, so the edits get a document of their own.
      const saved = await api<DocumentPayload>(
        documentPath(doc.documentId, '/edits'),
        jsonOptions({
          baseVersionId: edits.baseVersionId,
          stages: edits.batches,
          operations: edits.operations,
          trackChanges: edits.trackChanges,
          asCopy: true,
          ...authorFields(),
        }),
      )
      await keepUnsavedEdits(doc.documentId, null)
      void refreshDocumentsList()
      if (!isCurrent()) return
      setNotice({
        kind: 'warn',
        title: 'This document changed after your last edits',
        detail: `Your unsaved edits are in “${saved.title}”.`,
        actions: [
          { label: 'Open it', run: () => void openDocument(saved.documentId) },
        ],
      })
      return
    }
    let { model } = doc
    for (const batch of edits.batches) model = await copy.stage(model, batch)
    if (!isCurrent()) return
    copy.show(model)
    setInitialDraft(edits.draft)
    setTrackChanges(edits.trackChanges)
    setEditorKey((key) => key + 1)
    setNotice({ kind: 'ok', title: 'Your unsaved edits are back' })
  }

  const openProfile = (profileId: string) =>
    openNew('/api/documents/from-profile', { profileId })

  async function openNew(path: string, body: Record<string, unknown> = {}) {
    if (busyRef.current) return
    markBusy(true)
    setNotice(null)
    try {
      if (!(await leaveDocument())) return
      const data = await api<DocumentPayload>(
        path,
        jsonOptions({ ...body, ...authorFields() }),
      )
      applyDocumentResponse(data)
      setNotice({
        kind: 'ok',
        title: `Opened ${data.title}`,
      })
    } catch (error) {
      showError(error, 'Could not open the document')
    } finally {
      markBusy(false)
    }
  }

  function uploadForm(file: File, password: string | null = null) {
    const form = new FormData()
    form.append('file', file, file.name)
    if (password) form.append('password', password)
    if (person) {
      form.append('authorId', person.id)
      form.append('authorName', person.name)
    }
    return form
  }

  const isHistoryFile = (file: File) => /\.stet$/iu.test(file.name)

  function canOpen(file: File) {
    if (/\.docx$/iu.test(file.name) || isHistoryFile(file)) return true
    setNotice({
      kind: 'warn',
      title: 'Scribo can’t open that file',
      detail: 'It opens Word documents (.docx) and history files (.stet).',
    })
    return false
  }

  function showFileProblem(
    error: unknown,
    prefix: string,
    file: File,
    password: string | null,
    open: (password: string) => void,
  ) {
    const { code } = error as ApiError
    if (code === 'password_needed' || code === 'wrong_password') {
      setProtectedFile({ file, wasWrong: password !== null, open })
    } else if (
      code === 'history_rewritten' ||
      code === 'integrity_mismatch' ||
      code === 'confirmation_mismatch'
    ) {
      setNotice({
        kind: 'error',
        title: 'The history in this file was altered',
        detail:
          'Something in it was changed after it was saved, so Scribo hasn’t opened it. Ask whoever sent it for another copy.',
      })
    } else showError(error, prefix)
  }

  async function reviewReturnedDraft(
    file: File,
    options: {
      readonly baseVersionId?: string
      readonly password?: string | null
      readonly matchedByScribo?: boolean
    } = {},
  ) {
    const doc = activeDocRef.current
    if (!doc || busyRef.current || !canOpen(file)) return
    const { baseVersionId, password = null, matchedByScribo = false } = options
    markBusy(true)
    setNotice(null)
    try {
      const form = uploadForm(file, password)
      if (baseVersionId) form.append('baseVersionId', baseVersionId)
      const check = await api<ReturnedCheck>(
        documentPath(doc.documentId, '/returned-draft'),
        { method: 'POST', body: form },
      )
      setReturnedDraft({ file, password, check, matchedByScribo })
    } catch (error) {
      showFileProblem(
        error,
        'Could not review this draft',
        file,
        password,
        (typed) =>
          void reviewReturnedDraft(file, { ...options, password: typed }),
      )
    } finally {
      if (returnedInputRef.current) returnedInputRef.current.value = ''
      markBusy(false)
    }
  }

  async function showReturned(
    documentId: string,
    file: File,
    password: string | null,
    check: ReturnedCheck,
  ) {
    if (documentId !== activeDocRef.current?.documentId) {
      if (!(await leaveDocument())) return
      applyDocumentResponse(
        await api<DocumentPayload>(documentPath(documentId)),
      )
    }
    setCombinedDraft(null)
    setCombiningDraft(null)
    setPanelTab('history')
    setSidePanelOpen(true)
    setReturnedDraft({ file, password, check, matchedByScribo: true })
  }

  async function checkMaybeReturned({ file, found }: MaybeReturnedFile) {
    if (busyRef.current) return
    setMaybeReturned(null)
    markBusy(true)
    try {
      const form = uploadForm(file)
      form.append('baseVersionId', found.sendings[0]!.versionId)
      const check = await api<ReturnedCheck>(
        documentPath(found.documentId, '/returned-draft'),
        { method: 'POST', body: form },
      )
      await showReturned(found.documentId, file, null, check)
    } catch (error) {
      showError(error, 'Could not check the file')
    } finally {
      markBusy(false)
    }
  }

  async function sendCopy(sending: Sending) {
    const doc = activeDocRef.current
    if (!doc) return
    const response = await fetch(
      documentPath(doc.documentId, '/send'),
      jsonOptions({ ...sending, ...authorFields() }),
    )
    if (!response.ok || sending.alreadySent) await readResponse(response)
    const to = sending.recipients.join(' and ')
    const label = versionIndexLabel(
      doc.versions,
      sending.versionIds.at(-1),
    ).toLowerCase()
    if (sending.alreadySent) {
      setNotice({ kind: 'ok', title: `Marked ${label} as sent to ${to}` })
    } else {
      const name = decodeURIComponent(
        response.headers.get('X-File-Name') ?? 'Document',
      )
      const href = URL.createObjectURL(await response.blob())
      const anchor = document.createElement('a')
      anchor.href = href
      anchor.download = name
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(href), 60_000)
      setNotice({
        kind: 'ok',
        title: `Downloaded ${name}`,
        detail: `Marked ${label} as sent to ${to}. Attach the file to your email, and open it in Scribo when it comes back.`,
      })
    }
    setSendingVersionId(null)
    setHistoryNonce((value) => value + 1)
  }

  async function saveReturnedDraft({ file, password, check }: ReturnedDraft) {
    const doc = activeDocRef.current
    if (!doc || busyRef.current || !confirmDiscard()) return
    markBusy(true)
    setNotice(null)
    try {
      const form = uploadForm(file, password)
      form.append('baseVersionId', check.review.base.versionId)
      const data = await api<DocumentPayload>(
        documentPath(doc.documentId, '/returned-draft/save'),
        { method: 'POST', body: form },
      )
      applyDocumentResponse(data)
      setHistoryNonce((value) => value + 1)
      setNotice({
        kind: 'ok',
        title: `Saved as ${versionIndexLabel(data.versions, data.version.versionId).toLowerCase()}`,
      })
    } catch (error) {
      const { code } = error as ApiError
      if (code === 'document_final') await reloadAfterFinalRefusal()
      else if (code === 'stale_base_version') showConflict()
      else showError(error, 'Could not save this draft')
    } finally {
      markBusy(false)
    }
  }

  async function combineReturnedDraft({
    file,
    password,
    check,
  }: ReturnedDraft) {
    const doc = activeDocRef.current
    if (!doc || busyRef.current) return
    markBusy(true)
    setNotice(null)
    try {
      const form = uploadForm(file, password)
      form.append('baseVersionId', check.review.base.versionId)
      const { combined } = await api<{ readonly combined: CombinedPreview }>(
        documentPath(doc.documentId, '/returned-draft/combine'),
        { method: 'POST', body: form },
      )
      setCombinedDraft(combined)
    } catch (error) {
      showError(error, 'Could not combine this draft')
    } finally {
      markBusy(false)
    }
  }

  async function saveCombinedDraft(
    { file, password }: ReturnedDraft,
    combined: CombinedPreview,
    choices: Readonly<Record<string, CombineChoice>>,
  ) {
    const doc = activeDocRef.current
    if (!doc || busyRef.current || !confirmDiscard()) return
    markBusy(true)
    setNotice(null)
    try {
      const form = uploadForm(file, password)
      form.append('baseVersionId', combined.base.versionId)
      form.append('currentVersionId', combined.currentVersionId)
      form.append('choices', JSON.stringify(choices))
      const data = await api<DocumentPayload>(
        documentPath(doc.documentId, '/returned-draft/combine/save'),
        { method: 'POST', body: form },
      )
      applyDocumentResponse(data)
      setHistoryNonce((value) => value + 1)
      setNotice({
        kind: 'ok',
        title: `Saved as ${versionIndexLabel(data.versions, data.version.versionId).toLowerCase()}`,
      })
    } catch (error) {
      const { code } = error as ApiError
      if (code === 'document_final') await reloadAfterFinalRefusal()
      else if (code === 'stale_base_version') showConflict()
      else showError(error, 'Could not save the combined document')
    } finally {
      markBusy(false)
    }
  }

  async function startDraft() {
    const doc = activeDocRef.current
    if (!doc || busyRef.current) return
    markBusy(true)
    setNotice(null)
    try {
      if (!(await leaveDocument())) return
      const data = await api<DocumentPayload>(
        documentPath(doc.documentId, '/drafts'),
        jsonOptions(authorFields()),
      )
      applyDocumentResponse(data)
      setNotice({
        kind: 'ok',
        title: 'Started a separate draft',
        detail: `Changes here don’t affect ${doc.title} until you combine them.`,
      })
    } catch (error) {
      showError(error, 'Could not start a draft')
    } finally {
      markBusy(false)
    }
  }

  /** Shown in the document the draft is of, as that is what will change. */
  async function combineSeparateDraft(draft: DraftSummary) {
    if (busyRef.current) return
    markBusy(true)
    setNotice(null)
    try {
      const isOpen = activeDocRef.current?.documentId === draft.draftId
      const edits = isOpen
        ? null
        : await unsavedEditsOf(draft.draftId).catch(() => null)
      if (edits) {
        setNotice({
          kind: 'warn',
          title: 'This draft has unsaved edits',
          detail: 'Save them first, so that they are combined too.',
          actions: [
            {
              label: 'Open the draft',
              run: () => void openDocument(draft.draftId),
            },
          ],
        })
        return
      }
      const { combined } = await api<Pick<CombiningDraft, 'combined'>>(
        documentPath(draft.draftId, '/combine'),
        { method: 'POST' },
      )
      const shown = activeDocRef.current
      if (
        shown?.documentId !== draft.documentId ||
        shown.version.versionId !== combined.currentVersionId
      ) {
        if (!(await leaveDocument())) return
        applyDocumentResponse(
          await api<DocumentPayload>(documentPath(draft.documentId)),
        )
      }
      setCombiningDraft({ title: draft.title, combined })
      setPanelTab('history')
      setSidePanelOpen(true)
    } catch (error) {
      if ((error as ApiError).code === 'document_final') {
        setNotice({
          kind: 'warn',
          title: `${draft.documentTitle} is final`,
          detail: 'Nothing more can be added to it.',
        })
      } else showError(error, 'Could not combine this draft')
    } finally {
      markBusy(false)
    }
  }

  async function saveSeparateDraft(
    { combined }: CombiningDraft,
    choices: Readonly<Record<string, CombineChoice>>,
  ) {
    if (busyRef.current || !confirmDiscard()) return
    markBusy(true)
    setNotice(null)
    try {
      const data = await api<DocumentPayload>(
        documentPath(combined.draftId, '/combine/save'),
        jsonOptions({
          draftVersionId: combined.draftVersionId,
          currentVersionId: combined.currentVersionId,
          choices,
          ...authorFields(),
        }),
      )
      applyDocumentResponse(data)
      setHistoryNonce((value) => value + 1)
      setNotice({
        kind: 'ok',
        title: `Saved as ${versionIndexLabel(data.versions, data.version.versionId).toLowerCase()}`,
      })
    } catch (error) {
      const { code } = error as ApiError
      if (code === 'document_final') await reloadAfterFinalRefusal()
      else if (code === 'stale_base_version') {
        setCombiningDraft(null)
        setNotice({
          kind: 'warn',
          title: 'The document or the draft has changed',
          detail: 'Combine them again to see the latest changes.',
        })
      } else showError(error, 'Could not save the combined document')
    } finally {
      markBusy(false)
    }
  }

  async function openFile() {
    if (busyRef.current) return
    if (!canUseLocalFiles()) {
      fileInputRef.current?.click()
      return
    }
    try {
      const handle = await chooseFileToOpen()
      if (handle) await uploadFile(await handle.getFile(), handle)
    } catch (error) {
      showError(error, 'Could not open the file')
    }
  }

  /** A file opened before goes back to its document, history and all. */
  async function reopenFile(
    file: File,
    known: { readonly documentId: string; readonly file: LocalFile },
  ) {
    const { documentId } = known
    try {
      if (known.file.modified === file.lastModified) {
        const data = await api<DocumentPayload>(documentPath(documentId))
        return { data, versionId: known.file.versionId }
      }
      const data = await api<DocumentPayload>(
        documentPath(documentId, '/file'),
        { method: 'POST', body: uploadForm(file) },
      )
      return { data, versionId: data.version.versionId }
    } catch (error) {
      // Removed from Scribo, or final and since changed by someone else.
      const { code } = error as ApiError
      if (code === 'document_not_found' || code === 'document_final')
        return null
      throw error
    }
  }

  async function uploadFile(
    file: File,
    handle?: FileSystemFileHandle,
    options: {
      readonly separately?: boolean
      readonly password?: string | null
    } = {},
  ) {
    if (busyRef.current || !canOpen(file)) return
    const { separately = false, password = null } = options
    markBusy(true)
    setNotice(null)
    try {
      const known =
        handle && !separately
          ? await documentOf(handle).catch(() => null)
          : null
      if (!known && !separately) {
        const found = await api<FileCheck>('/api/documents/check', {
          method: 'POST',
          body: uploadForm(file, password),
        })
        if (found.result === 'returned') {
          await showReturned(found.documentId, file, password, found.check)
          return
        }
        if (found.result === 'maybe') {
          const { versions } = await api<DocumentPayload>(
            documentPath(found.documentId),
          )
          setMaybeReturned({ file, handle, found, versions })
          return
        }
      }
      const alreadyOpen =
        known !== null && known.documentId === activeDocRef.current?.documentId
      if (!(alreadyOpen ? confirmDiscard() : await leaveDocument())) return
      const reopened = known ? await reopenFile(file, known) : null
      const data =
        reopened?.data ??
        (await api<DocumentPayload>('/api/documents/upload', {
          method: 'POST',
          body: uploadForm(file, password),
        }))
      applyDocumentResponse(data)
      if (handle && !isHistoryFile(file)) {
        keepFile(data.documentId, {
          handle,
          versionId: reopened?.versionId ?? data.version.versionId,
          modified: file.lastModified,
        })
      }
      setNotice({
        kind: 'ok',
        title: `Opened ${data.title}`,
      })
    } catch (error) {
      showFileProblem(
        error,
        'Could not open the file',
        file,
        password,
        (typed) =>
          void uploadFile(file, handle, { ...options, password: typed }),
      )
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
      markBusy(false)
    }
  }

  function localFileOf(doc: DocumentPayload) {
    const open = openFileRef.current
    return open?.documentId === doc.documentId ? open.file : null
  }

  function keepFile(documentId: string, file: LocalFile) {
    openFileRef.current = { documentId, file }
    setOpenFileOf(openFileRef.current)
    // Without this the file still saves, until the page is closed.
    rememberFile(documentId, file).catch(() => undefined)
  }

  async function removeDocument(item: DocumentListItem) {
    if (busyRef.current) return
    const sure = window.confirm(
      `Remove “${item.title}” and its version history from Scribo?\n\nA file you saved it to stays where it is.${
        !library.isLocked && library.backup
          ? ' You can bring it back from your backup for 30 days.'
          : ''
      }`,
    )
    if (!sure) return
    markBusy(true)
    try {
      await api(documentPath(item.documentId), { method: 'DELETE' })
      forgetFile(item.documentId).catch(() => undefined)
      keepUnsavedEdits(item.documentId, null).catch(() => undefined)
      if (activeDocRef.current?.documentId === item.documentId) {
        activeDocRef.current = null
        pendingOpsRef.current = []
        setPendingOps([])
        setActiveDoc(null)
        setConflictBanner(null)
        setNotice(null)
      }
      await refreshDocumentsList()
    } catch (error) {
      showError(error, 'Could not remove the document')
    } finally {
      markBusy(false)
    }
  }

  async function openDocument(documentId: string) {
    if (busyRef.current) return
    if (documentId === activeDocRef.current?.documentId && hasEdits()) return
    markBusy(true)
    setNotice(null)
    try {
      if (!(await leaveDocument())) return
      const data = await api<DocumentPayload>(documentPath(documentId))
      applyDocumentResponse(data)
      setNotice({
        kind: 'ok',
        title: `Opened ${data.title}`,
      })
    } catch (error) {
      showError(error, 'Could not open document')
    } finally {
      markBusy(false)
    }
  }

  async function editPayload(doc: DocumentPayload) {
    const trimmedReason = reason.trim()
    const pending = pendingOpsRef.current
    const batches = batchesRef.current
    // Typing can move or remove a footnote that a citation refers back to.
    const refresh = trackChanges ? [] : await copy.refreshCitations(pending)
    return {
      baseVersionId: doc.version.versionId,
      ...(refresh.length > 0
        ? {
            stages: [...batches, pending, ...refresh.slice(0, -1)],
            operations: refresh.at(-1),
          }
        : { stages: batches, operations: pending }),
      trackChanges,
      ...authorFields(),
      ...(trimmedReason ? { reason: trimmedReason } : {}),
    }
  }

  /** Keeps edits that can't be saved here as a document of their own. */
  async function saveCopy() {
    const doc = activeDocRef.current
    if (!doc || busyRef.current || !hasEdits()) return
    markBusy(true)
    try {
      const data = await api<DocumentPayload>(
        documentPath(doc.documentId, '/edits'),
        jsonOptions({ ...(await editPayload(doc)), asCopy: true }),
      )
      keepUnsavedEdits(doc.documentId, null).catch(() => undefined)
      applyDocumentResponse(data)
      void refreshDocumentsList()
      setNotice({
        kind: 'ok',
        title: 'Saved as a copy',
        detail: 'You are now editing the copy.',
      })
    } catch (error) {
      showError(error, 'Couldn’t save a copy')
    } finally {
      markBusy(false)
    }
  }

  const saveAsAction: NoticeAction = {
    label: 'Save as…',
    run: () => void saveEdit({ elsewhere: true }),
  }

  /**
   * The file to save to, asking for one the first time. This comes before
   * anything slow, as browsers only ask just after a click or key press.
   */
  async function fileToSaveTo(
    doc: DocumentPayload,
    { elsewhere = false, replace = false },
  ): Promise<FileSystemFileHandle | null> {
    const localFile = localFileOf(doc)
    try {
      if (!localFile || elsewhere) return await chooseFileToSave(doc.title)
      const { handle, modified } = localFile
      if (!(await mayWrite(handle))) {
        setNotice({
          kind: 'warn',
          title: `Scribo isn’t allowed to change ${handle.name}`,
          detail: 'Save again and allow it, or choose another file.',
          actions: [saveAsAction],
        })
        return null
      }
      if (!replace && (await handle.getFile()).lastModified !== modified) {
        setNotice({
          kind: 'error',
          title: `${handle.name} was changed outside Scribo`,
          detail: 'Saving now would replace those changes.',
          actions: [
            saveAsAction,
            {
              label: 'Replace the file',
              run: () => void saveEdit({ replace: true }),
            },
          ],
        })
        return null
      }
      return handle
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') {
        setNotice({
          kind: 'error',
          title: `${localFile?.handle.name ?? 'The file'} has been moved or deleted`,
          actions: [saveAsAction],
        })
      } else {
        showError(error, 'Could not save to a file')
      }
      return null
    }
  }

  /** Puts the latest version in the file. Says whether it worked. */
  async function saveToFile(
    doc: DocumentPayload,
    handle: FileSystemFileHandle,
  ) {
    const { versionId } = doc.version
    try {
      const response = await fetch(
        documentPath(
          doc.documentId,
          `/versions/${encodeURIComponent(versionId)}/download`,
        ),
      )
      if (!response.ok) throw new Error('The document could not be read.')
      const modified = await writeFile(handle, await response.blob())
      keepFile(doc.documentId, { handle, versionId, modified })
      return true
    } catch {
      setNotice({
        kind: 'error',
        title: `Couldn’t save to ${handle.name}`,
        detail:
          'Scribo has kept your changes. The file may be open in another program.',
        actions: [
          { label: 'Try again', run: () => void saveEdit() },
          saveAsAction,
        ],
      })
      return false
    }
  }

  /** A document takes the name of the file it is saved as. */
  async function takeNameOf(doc: DocumentPayload, filename: string) {
    try {
      const { title } = await api<{ readonly title: string }>(
        documentPath(doc.documentId, '/name'),
        jsonOptions({ filename }),
      )
      const current = activeDocRef.current
      if (current?.documentId === doc.documentId) {
        activeDocRef.current = { ...current, title }
        setActiveDoc(activeDocRef.current)
      }
      void refreshDocumentsList()
    } catch {
      // Only the name shown in Scribo; the file itself is saved.
    }
  }

  async function saveEdit(
    options: { readonly elsewhere?: boolean; readonly replace?: boolean } = {},
  ) {
    const doc = activeDocRef.current
    if (!doc || saving || busyRef.current) return
    if (!canUseLocalFiles()) {
      if (hasEdits()) await saveVersion(doc)
      return
    }
    markBusy(true)
    const handle = await fileToSaveTo(doc, options)
    markBusy(false)
    if (!handle) return
    const newlyChosen = handle !== localFileOf(doc)?.handle
    const saved = hasEdits() ? await saveVersion(doc) : doc
    if (!saved) return
    markBusy(true)
    try {
      if (!(await saveToFile(saved, handle))) return
      if (newlyChosen) await takeNameOf(saved, handle.name)
      setNotice({ kind: 'ok', title: `Saved to ${handle.name}` })
    } finally {
      markBusy(false)
    }
  }

  /** Adds the edits to the document's history as a new version. */
  async function saveVersion(
    doc: DocumentPayload,
  ): Promise<DocumentPayload | null> {
    setSaving(true)
    markBusy(true)
    try {
      const data = await api<DocumentPayload>(
        documentPath(doc.documentId, '/edits'),
        jsonOptions(await editPayload(doc)),
      )
      applyDocumentResponse(data, { keepEditor: true })
      if (data.title !== doc.title) void refreshDocumentsList()
      const savedVersion =
        versionNumber(data.versions, data.version.versionId) ??
        data.versions.length
      setNotice({
        kind: 'ok',
        title: `Saved as version ${String(savedVersion)}`,
      })
      return data
    } catch (error) {
      const apiError = error as ApiError
      if (apiError.status === 409 && apiError.code === 'document_final') {
        setNotice({
          kind: 'warn',
          title: 'This document is final',
          detail: 'Your edits can’t be saved to it.',
          actions: [
            keepCopyAction,
            {
              label: 'Discard my edits',
              run: () => void reloadLatest(),
            },
          ],
        })
      } else if (
        apiError.status === 409 &&
        apiError.code === 'stale_base_version'
      ) {
        showConflict()
      } else {
        showError(error, 'Save failed')
      }
      return null
    } finally {
      setSaving(false)
      markBusy(false)
    }
  }

  function downloadVersion(versionId?: string) {
    const doc = activeDocRef.current
    if (!doc) return
    const version = versionId ?? doc.version.versionId
    const href = documentPath(
      doc.documentId,
      `/versions/${encodeURIComponent(version)}/download`,
    )
    const anchor = document.createElement('a')
    anchor.href = href
    anchor.download = ''
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  }

  async function restoreVersion(targetVersionId: string) {
    const doc = activeDocRef.current
    if (!doc || busyRef.current || !confirmDiscard()) return
    markBusy(true)
    setNotice(null)
    try {
      const data = await api<RestorePayload>(
        documentPath(doc.documentId, '/restore'),
        jsonOptions({
          targetVersionId,
          expectedBaseVersionId: doc.version.versionId,
          ...authorFields(),
        }),
      )
      const restoredVersion = versionNumber(data.versions, targetVersionId) ?? 1
      const newVersion =
        versionNumber(data.versions, data.version.versionId) ??
        data.versions.length
      applyDocumentResponse(data)
      setHistoryNonce((value) => value + 1)
      setNotice({
        kind: 'ok',
        title: `Restored version ${String(restoredVersion)} as version ${String(newVersion)}`,
      })
    } catch (error) {
      const apiError = error as ApiError
      if (apiError.status === 409 && apiError.code === 'document_final') {
        await reloadAfterFinalRefusal()
      } else if (apiError.status === 409) {
        showConflict()
        setHistoryNonce((value) => value + 1)
        if (!hasEdits()) {
          try {
            const fresh = await api<DocumentPayload>(
              documentPath(doc.documentId),
            )
            applyDocumentResponse(fresh)
            setHistoryNonce((value) => value + 1)
            showConflict()
          } catch {
            // Keep the conflict notice from the original 409 response.
          }
        }
      } else {
        showError(error, 'Restore failed')
      }
    } finally {
      markBusy(false)
    }
  }

  async function viewVersion(versionId: string) {
    const doc = activeDocRef.current
    if (!doc) return
    try {
      const data = await api<VersionPayload>(
        documentPath(
          doc.documentId,
          `/versions/${encodeURIComponent(versionId)}`,
        ),
      )
      setViewedVersion(data)
    } catch (error) {
      showError(error, 'Could not load version')
    }
  }

  function openMilestoneForm(versionId: string) {
    setSelectedVersionId(versionId)
    setMilestoneVersionId(versionId)
    setMilestoneLabel('')
    setMilestoneNote('')
    setMilestoneFinal(false)
    setMilestoneError(null)
  }

  function closeMilestoneForm() {
    setMilestoneVersionId(null)
    setMilestoneError(null)
  }

  async function submitMilestone(versionId: string) {
    const doc = activeDocRef.current
    if (!doc || milestoneSaving) return
    const label = milestoneLabel.trim()
    if (label.length === 0) {
      setMilestoneError('Enter a name for this milestone.')
      return
    }
    if (milestoneFinal && hasPending) {
      setMilestoneError(
        'Save or undo your changes before marking this version final.',
      )
      return
    }
    setMilestoneSaving(true)
    setMilestoneError(null)
    try {
      const note = milestoneNote.trim()
      const data = await api<MilestonePayload>(
        documentPath(doc.documentId, '/milestones'),
        jsonOptions({
          versionId,
          label,
          ...(note.length > 0 ? { note } : {}),
          ...(milestoneFinal ? { final: true } : {}),
          ...authorFields(),
        }),
      )
      setMilestoneVersionId(null)
      setMilestoneLabel('')
      setMilestoneNote('')
      setMilestoneFinal(false)
      setHistoryData((current) =>
        current === null
          ? current
          : { ...current, milestones: data.milestones },
      )
    } catch (error) {
      setMilestoneError(milestoneRefusalMessage(error))
    } finally {
      setMilestoneSaving(false)
    }
  }

  async function copyReceipt() {
    if (!receipt) return
    try {
      await navigator.clipboard.writeText(JSON.stringify(receipt))
      setNotice({ kind: 'ok', title: 'Receipt copied' })
    } catch {
      setNotice({ kind: 'error', title: 'Could not copy receipt' })
    }
  }

  async function checkReceipt() {
    const doc = activeDocRef.current
    if (!doc || receiptChecking) return
    const trimmed = receiptInput.trim()
    if (trimmed.length === 0) {
      setReceiptCheckResult({
        ok: false,
        text: "That doesn't look like a receipt.",
      })
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      setReceiptCheckResult({
        ok: false,
        text: "That doesn't look like a receipt.",
      })
      return
    }
    setReceiptChecking(true)
    try {
      const result = await api<ReceiptVerifyPayload>(
        documentPath(doc.documentId, '/receipt/verify'),
        jsonOptions({ receipt: parsed }),
      )
      setReceiptCheckResult(describeReceiptCheck(result))
    } catch {
      setReceiptCheckResult({
        ok: false,
        text: 'This receipt could not be checked.',
      })
    } finally {
      setReceiptChecking(false)
    }
  }

  async function simulateStaleEdit() {
    const doc = activeDocRef.current
    if (!doc || busyRef.current) return
    if (doc.versions.length < 2) {
      setNotice({
        kind: 'warn',
        title: 'No stale version yet',
        detail: 'Create a second version first.',
      })
      return
    }
    const oldest = doc.versions[0]
    if (!oldest) return
    markBusy(true)
    setNotice(null)
    try {
      const base = await api<VersionPayload>(
        documentPath(
          doc.documentId,
          `/versions/${encodeURIComponent(oldest.versionId)}`,
        ),
      )
      const target = firstRun(base.summary)
      if (!target) {
        setNotice({
          kind: 'error',
          title: 'No run to edit',
          detail: 'The oldest version has no runs.',
        })
        return
      }
      const payload = {
        baseVersionId: oldest.versionId,
        operations: [
          {
            type: 'replace_run_text',
            runId: target.id,
            text: `${target.text} (stale edit)`,
          },
        ],
        reason: `Simulated stale edit against ${oldest.versionId}`,
        ...authorFields(),
      }
      const response = await fetch(
        documentPath(doc.documentId, '/edits'),
        jsonOptions(payload),
      )
      const data: unknown = (
        response.headers.get('content-type') ?? ''
      ).includes('application/json')
        ? await response.json().catch(() => null)
        : await response.text().catch(() => '')
      if (response.status === 409) {
        showConflict()
        return
      }
      if (!response.ok) {
        const record =
          typeof data === 'object' && data !== null
            ? (data as Record<string, unknown>)
            : null
        const detail =
          typeof record?.error === 'string'
            ? record.error
            : 'The request did not succeed.'
        setNotice({
          kind: 'error',
          title: 'Could not simulate a stale edit',
          detail,
        })
        return
      }
      const parsed = data as DocumentPayload
      const createdVersion =
        versionNumber(parsed.versions, parsed.version.versionId) ??
        parsed.versions.length
      applyDocumentResponse(parsed)
      setNotice({
        kind: 'warn',
        title: 'Edit was not stale',
        detail: `Created version ${String(createdVersion)}. Later edits should now conflict.`,
      })
    } catch (error) {
      showError(error, 'Stale simulation failed')
    } finally {
      markBusy(false)
    }
  }

  useEffect(() => {
    if (initialLoadRef.current) return
    initialLoadRef.current = true
    void (async () => {
      let latest: DocumentListItem | undefined
      try {
        const [profileData, documentData, personData] = await Promise.all([
          api<ProfilesPayload>('/api/profiles'),
          api<DocumentsListPayload>('/api/documents'),
          api<{ person: Person | null }>('/api/person'),
        ])
        setPerson(personData.person)
        setProfiles(profileData.profiles)
        setDocumentsList(documentData.documents)
        for (const item of documentData.documents) {
          const edited = item.headVersion?.createdAt ?? ''
          if (edited > (latest?.headVersion?.createdAt ?? '')) latest = item
        }
      } catch (error) {
        showError(error, 'Could not load playground data')
      }
      if (latest) await openDocument(latest.documentId)
    })()
  }, [])

  useEffect(() => {
    if (!notice || notice.kind === 'error') return undefined
    const delay = notice.kind === 'warn' ? 4500 : 3000
    const timer = window.setTimeout(() => {
      setNotice((current) => (current === notice ? null : current))
    }, delay)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!newMenuOpen) return undefined
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (newMenuRef.current?.contains(target)) return
      if (newButtonRef.current?.contains(target)) return
      setNewMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setNewMenuOpen(false)
      newButtonRef.current?.focus()
    }
    const closeMenu = () => setNewMenuOpen(false)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', closeMenu)
    window.addEventListener('scroll', closeMenu, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', closeMenu)
      window.removeEventListener('scroll', closeMenu, true)
    }
  }, [newMenuOpen])

  const activeDocumentId = activeDoc?.documentId ?? null
  const activeHeadVersionId = activeDoc?.version.versionId ?? null

  useEffect(() => {
    if (!activeDocumentId) {
      setHistoryData(null)
      setHistoryError(null)
      return
    }
    let cancelled = false
    setHistoryLoading(true)
    setHistoryError(null)
    api<HistoryPayload>(documentPath(activeDocumentId, '/history'))
      .then((data) => {
        if (cancelled) return
        setHistoryData(data)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setHistoryData(null)
        setHistoryError(errorMessage(error))
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [activeDocumentId, activeHeadVersionId, historyNonce])

  useEffect(() => {
    if (!technicalOpen || !activeDocumentId || !activeHeadVersionId) {
      setReceipt(null)
      setReceiptError(null)
      return
    }
    let cancelled = false
    setReceiptError(null)
    api<ReceiptPayload>(
      `${documentPath(activeDocumentId, '/receipt')}?versionId=${encodeURIComponent(activeHeadVersionId)}`,
    )
      .then((data) => {
        if (!cancelled) setReceipt(data.receipt)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setReceipt(null)
        setReceiptError(errorMessage(error))
      })
    return () => {
      cancelled = true
    }
  }, [technicalOpen, activeDocumentId, activeHeadVersionId, receiptNonce])

  const compareActive = panelTab === 'compare' && activeDocumentId !== null

  useEffect(() => {
    if (!compareActive || !activeDocumentId || !compareLeft || !compareRight) {
      return
    }
    let cancelled = false
    setCompareLoading(true)
    setCompareError(null)
    setSemanticCompare(null)
    setPackageCompare(null)
    const semanticPath = `${documentPath(activeDocumentId, '/semantic-compare')}?from=${encodeURIComponent(compareLeft)}&to=${encodeURIComponent(compareRight)}`
    const packagePath = `${documentPath(activeDocumentId, '/compare')}?left=${encodeURIComponent(compareLeft)}&right=${encodeURIComponent(compareRight)}`
    void Promise.allSettled([
      api<VersionComparison>(semanticPath),
      api<ComparePayload>(packagePath),
    ]).then(([semantic, pkg]) => {
      if (cancelled) return
      if (semantic.status === 'fulfilled') {
        setSemanticCompare(semantic.value)
      } else {
        setCompareError(errorMessage(semantic.reason))
      }
      if (pkg.status === 'fulfilled') setPackageCompare(pkg.value)
      setCompareLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [compareActive, activeDocumentId, compareLeft, compareRight, compareNonce])

  const blameActive = panelTab === 'authorship' && activeDocumentId !== null

  useEffect(() => {
    if (!blameActive || !activeDocumentId || !activeHeadVersionId) return
    let cancelled = false
    setBlameLoading(true)
    setBlameError(null)
    api<DocumentBlame>(
      `${documentPath(activeDocumentId, '/blame')}?versionId=${encodeURIComponent(activeHeadVersionId)}`,
    )
      .then((data) => {
        if (cancelled) return
        setBlameData(data)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setBlameData(null)
        setBlameError(errorMessage(error))
      })
      .finally(() => {
        if (!cancelled) setBlameLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [blameActive, activeDocumentId, activeHeadVersionId, blameNonce])

  useEffect(() => {
    if (!activeDocumentId || !canUseLocalFiles()) return undefined
    let cancelled = false
    fileOf(activeDocumentId)
      .then((file) => {
        // A file chosen in the meantime is the newer answer.
        const known = openFileRef.current?.documentId === activeDocumentId
        if (cancelled || known || !file) return
        openFileRef.current = { documentId: activeDocumentId, file }
        setOpenFileOf(openFileRef.current)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [activeDocumentId])

  useEffect(() => {
    const doc = activeDocRef.current
    setKeepingFor(null)
    if (!doc || !activeDocumentId) return undefined
    let current = true
    setRestoring(true)
    void (async () => {
      let edits: UnsavedEdits | null = null
      try {
        edits = await unsavedEditsOf(activeDocumentId).catch(() => null)
        if (edits && current) await restoreEdits(doc, edits, () => current)
        if (current) setKeepingFor(activeDocumentId)
      } catch {
        if (!current) return
        setNotice({
          kind: 'error',
          title: 'Couldn’t bring back your unsaved edits',
          actions: [
            {
              label: 'Discard them',
              run: () => {
                setNotice(null)
                setKeepingFor(activeDocumentId)
              },
            },
          ],
        })
      } finally {
        if (current) setRestoring(false)
      }
    })()
    return () => {
      current = false
    }
  }, [activeDocumentId])

  const localFile =
    openFileOf?.documentId === activeDocumentId ? openFileOf.file : null
  const hasPending = unsaved
  const milestones = historyData?.milestones ?? []
  const documentFinal = milestones.some((milestone) => milestone.final)
  const fileBehind =
    canUseLocalFiles() && localFile?.versionId !== activeHeadVersionId
  const canSave =
    activeDoc !== null &&
    !saving &&
    !busy &&
    (hasPending ? !documentFinal : fileBehind)
  const statusBarText =
    busy && !saving
      ? 'Working…'
      : conflictBanner
        ? conflictBanner
        : hasPending
          ? editsKept === 'failed'
            ? 'Unsaved changes · Save before closing'
            : 'Unsaved changes'
          : activeDoc
            ? `${versionIndexLabel(activeDoc.versions, activeDoc.version.versionId)}${
                !canUseLocalFiles()
                  ? ''
                  : !localFile
                    ? ' · Not saved to a file'
                    : fileBehind
                      ? ` · ${localFile.handle.name} is out of date`
                      : ` · Saved to ${localFile.handle.name}`
              }`
            : ''

  function renderHistoryTab(doc: DocumentPayload) {
    const versions = historyData?.versions ?? doc.versions
    const newestFirst = [...versions].reverse()
    const authorPalette = createAuthorPalette(
      versions.map((version) => version.authorName),
    )
    const formOpenVersionId = milestoneVersionId
    if (combiningDraft) {
      return (
        <CombineDraftView
          combined={combiningDraft.combined}
          name={combiningDraft.title}
          draft="separate draft"
          backLabel="Back to history"
          versions={versions}
          busy={busy}
          hasUnsavedEdits={hasPending}
          onSave={(choices) => void saveSeparateDraft(combiningDraft, choices)}
          onClose={() => setCombiningDraft(null)}
        />
      )
    }
    if (returnedDraft && combinedDraft) {
      return (
        <CombineDraftView
          combined={combinedDraft}
          name={returnedDraft.file.name}
          draft="returned draft"
          backLabel="Back to the draft"
          versions={versions}
          busy={busy}
          hasUnsavedEdits={hasPending}
          onSave={(choices) =>
            void saveCombinedDraft(returnedDraft, combinedDraft, choices)
          }
          onClose={() => setCombinedDraft(null)}
        />
      )
    }
    if (returnedDraft) {
      return (
        <ReturnedDraftView
          check={returnedDraft.check}
          filename={returnedDraft.file.name}
          versions={versions}
          busy={busy}
          documentFinal={documentFinal}
          hasUnsavedEdits={hasPending}
          onChooseVersion={(versionId) =>
            void reviewReturnedDraft(returnedDraft.file, {
              ...returnedDraft,
              baseVersionId: versionId,
            })
          }
          onSave={() => void saveReturnedDraft(returnedDraft)}
          onCombine={() => void combineReturnedDraft(returnedDraft)}
          onOpenSeparately={
            returnedDraft.matchedByScribo && !isHistoryFile(returnedDraft.file)
              ? () =>
                  void uploadFile(returnedDraft.file, undefined, {
                    separately: true,
                  })
              : null
          }
          onClose={() => setReturnedDraft(null)}
        />
      )
    }
    return (
      <>
        {historyData?.draftOf ? (
          <DraftOf
            draft={historyData.draftOf}
            busy={busy}
            hasUnsavedEdits={hasPending}
            onOpen={() => void openDocument(historyData.draftOf!.documentId)}
            onCombine={() => void combineSeparateDraft(historyData.draftOf!)}
          />
        ) : null}
        {documentFinal ? (
          <p className="pg-muted-line">
            Final version · no further changes can be saved.
          </p>
        ) : (
          <label className="pg-field">
            <span>Note for next save</span>
            <input
              className="pg-input"
              type="text"
              value={reason}
              maxLength={500}
              placeholder="Optional"
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        )}
        {historyError ? (
          <p className="pg-error-line" role="alert" title={historyError}>
            <span>Couldn&apos;t load history.</span>
            <button
              type="button"
              className="pg-text-btn"
              disabled={busy}
              onClick={() => setHistoryNonce((value) => value + 1)}
            >
              Retry
            </button>
          </p>
        ) : null}
        <div className="pg-draft-actions">
          <button
            type="button"
            className="pg-text-btn"
            disabled={busy || historyData === null}
            onClick={() => setSendingVersionId(doc.version.versionId)}
          >
            Send…
          </button>
          <button
            type="button"
            className="pg-text-btn"
            disabled={busy}
            onClick={() => void startDraft()}
          >
            Start a separate draft
          </button>
          <button
            type="button"
            className="pg-text-btn"
            disabled={busy}
            onClick={() => returnedInputRef.current?.click()}
          >
            Review a returned draft…
          </button>
        </div>
        <SeparateDrafts
          drafts={historyData?.drafts ?? []}
          busy={busy}
          documentFinal={documentFinal}
          onOpen={(draft) => void openDocument(draft.draftId)}
          onCombine={(draft) => void combineSeparateDraft(draft)}
        />
        <ol className="pg-version-list" aria-label="Version history">
          {newestFirst.map((version) => {
            const chronologicalIndex = versions.findIndex(
              (entry) => entry.versionId === version.versionId,
            )
            const isHead = version.versionId === doc.version.versionId
            const isSelected = selectedVersionId === version.versionId
            const restoredIndex = version.restoredFromVersionId
              ? versions.findIndex(
                  (entry) => entry.versionId === version.restoredFromVersionId,
                )
              : -1
            const detailsTitle = `Version ID: ${version.versionId}\nParent: ${version.parentVersionId ?? 'none'}\nHash: ${version.contentHash}`
            const versionMilestones = milestones.filter(
              (milestone) => milestone.versionId === version.versionId,
            )
            return (
              <li
                key={version.versionId}
                className={[
                  'pg-version-item',
                  isHead ? 'is-head' : '',
                  isSelected ? 'is-selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <button
                  type="button"
                  className="pg-version-row"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedVersionId(version.versionId)
                    if (
                      milestoneVersionId !== null &&
                      milestoneVersionId !== version.versionId
                    ) {
                      closeMilestoneForm()
                    }
                  }}
                >
                  <span className="pg-version-row-top">
                    <span className="pg-version-name" title={detailsTitle}>
                      Version {String(chronologicalIndex + 1)}
                    </span>
                    {isHead ? (
                      <span className="pg-version-current">Current</span>
                    ) : null}
                    <span
                      className="pg-version-time"
                      title={formatTimestamp(version.createdAt)}
                    >
                      {relativeTime(version.createdAt)}
                    </span>
                  </span>
                  <span className="pg-version-author">
                    <span
                      className="pg-author-dot"
                      aria-hidden="true"
                      style={{
                        background: authorPalette.ink(version.authorName),
                      }}
                    />
                    {version.authorName}
                    <ConfirmedMark
                      as={historyData?.confirmed.versions[version.versionId]}
                    />
                  </span>
                  {restoredIndex >= 0 ? (
                    <span className="pg-version-note">
                      Restored from version {String(restoredIndex + 1)}
                    </span>
                  ) : null}
                  {version.reason ? (
                    <span className="pg-version-note">{version.reason}</span>
                  ) : null}
                </button>
                {versionMilestones.length > 0 ? (
                  <ul className="pg-version-milestones">
                    {versionMilestones.map((milestone) => (
                      <li
                        key={milestone.id}
                        className="pg-milestone-line"
                        title={milestone.note ?? undefined}
                      >
                        {milestone.final ? 'Final · ' : ''}
                        {milestone.label}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <SentMarks
                  sent={(historyData?.sent ?? []).filter(
                    (sending) => sending.versionId === version.versionId,
                  )}
                />
                <div className="pg-version-row-actions">
                  <button
                    type="button"
                    className="pg-text-btn"
                    onClick={() => void viewVersion(version.versionId)}
                  >
                    Preview
                  </button>
                  {!documentFinal ? (
                    <button
                      type="button"
                      className="pg-text-btn"
                      disabled={busy}
                      onClick={() => openMilestoneForm(version.versionId)}
                    >
                      Mark milestone
                    </button>
                  ) : null}
                  {!isHead && !documentFinal ? (
                    <button
                      type="button"
                      className="pg-text-btn"
                      disabled={busy}
                      onClick={() => void restoreVersion(version.versionId)}
                    >
                      Restore
                    </button>
                  ) : null}
                  {!isHead ? (
                    <button
                      type="button"
                      className="pg-text-btn"
                      disabled={busy}
                      onClick={() => {
                        setCompareLeft(version.versionId)
                        setCompareRight(doc.version.versionId)
                        setPanelTab('compare')
                      }}
                    >
                      Compare with current
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="pg-text-btn"
                    onClick={() => downloadVersion(version.versionId)}
                  >
                    Download
                  </button>
                  <button
                    type="button"
                    className="pg-text-btn"
                    disabled={busy || historyData === null}
                    onClick={() => setSendingVersionId(version.versionId)}
                  >
                    Send…
                  </button>
                </div>
                {isSelected && formOpenVersionId === version.versionId ? (
                  <form
                    className="pg-milestone-form"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void submitMilestone(version.versionId)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.preventDefault()
                        closeMilestoneForm()
                      }
                    }}
                  >
                    <label className="pg-field">
                      <span>Label</span>
                      <input
                        className="pg-input"
                        type="text"
                        value={milestoneLabel}
                        maxLength={120}
                        required
                        autoFocus
                        onChange={(event) =>
                          setMilestoneLabel(event.target.value)
                        }
                      />
                    </label>
                    <label className="pg-field">
                      <span>Note</span>
                      <input
                        className="pg-input"
                        type="text"
                        value={milestoneNote}
                        maxLength={2000}
                        placeholder="Optional"
                        onChange={(event) =>
                          setMilestoneNote(event.target.value)
                        }
                      />
                    </label>
                    {isHead ? (
                      <label className="pg-milestone-check">
                        <input
                          type="checkbox"
                          checked={milestoneFinal}
                          onChange={(event) =>
                            setMilestoneFinal(event.target.checked)
                          }
                        />
                        <span>Final version, no further changes</span>
                      </label>
                    ) : null}
                    {milestoneError ? (
                      <p className="pg-warning-line" role="alert">
                        {milestoneError}
                      </p>
                    ) : null}
                    <div className="pg-milestone-buttons">
                      <button
                        type="submit"
                        className="pg-text-btn"
                        disabled={milestoneSaving || busy}
                      >
                        Save milestone
                      </button>
                      <button
                        type="button"
                        className="pg-text-btn"
                        disabled={milestoneSaving}
                        onClick={closeMilestoneForm}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : null}
              </li>
            )
          })}
        </ol>
        {historyLoading ? (
          <p className="pg-footnote">Checking history…</p>
        ) : null}
        {historyData && historyData.confirmed.changedVersionId !== null ? (
          <ChangedAfterConfirming
            version={versionIndexLabel(
              versions,
              historyData.confirmed.changedVersionId,
            )}
          />
        ) : historyData?.isValid ? (
          <p className="pg-footnote" title="No version is missing">
            History complete
          </p>
        ) : null}
        {historyData && !historyData.isValid ? (
          <p
            className="pg-warning-line"
            role="alert"
            title={historyData.issues.map((issue) => issue.code).join(', ')}
          >
            Version chain has {String(historyData.issues.length)} integrity{' '}
            {historyData.issues.length === 1 ? 'issue' : 'issues'}:{' '}
            {historyData.issues.map((issue) => issue.message).join('; ')}
          </p>
        ) : null}
      </>
    )
  }

  function renderCompareTab(doc: DocumentPayload) {
    const versions = historyData?.versions ?? doc.versions
    const packageNote = packageCompare
      ? packageCompare.equivalent
        ? 'Package equivalence (OOXML): equivalent'
        : `Package equivalence (OOXML): different${
            packageCompare.differences.length > 0
              ? ` — ${packageCompare.differences
                  .map(
                    (difference) =>
                      `${difference.reason}${difference.partName ? ` (${difference.partName})` : ''}`,
                  )
                  .join('; ')}`
              : ''
          }`
      : null
    return (
      <>
        <div className="pg-compare-controls">
          <select
            className="pg-compare-select"
            aria-label="From version"
            value={compareLeft}
            onChange={(event) => setCompareLeft(event.target.value)}
          >
            {versions.map((version, index) => (
              <option key={version.versionId} value={version.versionId}>
                Version {String(index + 1)}
              </option>
            ))}
          </select>
          <span className="pg-compare-arrow" aria-hidden="true">
            →
          </span>
          <select
            className="pg-compare-select"
            aria-label="To version"
            value={compareRight}
            onChange={(event) => setCompareRight(event.target.value)}
          >
            {versions.map((version, index) => (
              <option key={version.versionId} value={version.versionId}>
                Version {String(index + 1)}
              </option>
            ))}
          </select>
        </div>
        {compareLoading ? <p className="pg-footnote">Comparing…</p> : null}
        {compareError ? (
          <p className="pg-error-line" role="alert" title={compareError}>
            <span>Couldn&apos;t compare versions.</span>
            <button
              type="button"
              className="pg-text-btn"
              disabled={busy}
              onClick={() => setCompareNonce((value) => value + 1)}
            >
              Retry
            </button>
          </p>
        ) : null}
        {semanticCompare ? (
          <SemanticCompareView
            comparison={semanticCompare}
            packageNote={packageNote}
          />
        ) : !compareLoading && !compareError ? (
          <p className="pg-footnote">Choose two versions to compare.</p>
        ) : null}
      </>
    )
  }

  function renderAuthorshipTab() {
    return (
      <AuthorshipView
        blame={blameData}
        loading={blameLoading}
        error={blameError}
        busy={busy}
        onRetry={() => setBlameNonce((value) => value + 1)}
      />
    )
  }

  function renderInfoTab(doc: DocumentPayload) {
    const { version, summary, versions } = doc
    const restoredFrom = version.restoredFromVersionId
      ? versionIndexLabel(versions, version.restoredFromVersionId)
      : null
    const contents = describeCounts(summary.counts)
    const parts = describeStories(summary.stories)
    const versionMilestones = milestones.filter(
      (milestone) => milestone.versionId === version.versionId,
    )
    return (
      <>
        <section className="pg-info-block">
          <p className="pg-info-lead">
            {versionIndexLabel(versions, version.versionId)} of{' '}
            {String(versions.length)}
          </p>
          <p className="pg-info-line">
            Saved by {version.authorName}{' '}
            <span title={formatTimestamp(version.createdAt)}>
              {relativeTime(version.createdAt)}
            </span>
          </p>
          <ConfirmedInfo
            confirmed={historyData?.confirmed}
            versionId={version.versionId}
          />
          {restoredFrom ? (
            <p className="pg-info-line">Restored from {restoredFrom}</p>
          ) : null}
          {versionMilestones.length > 0 ? (
            <p className="pg-info-line">
              {versionMilestones.length === 1 ? 'Milestone' : 'Milestones'}:{' '}
              {versionMilestones
                .map((milestone) =>
                  milestone.final
                    ? `Final · ${milestone.label}`
                    : milestone.label,
                )
                .join(', ')}
            </p>
          ) : null}
          {version.reason ? (
            <p className="pg-info-note">{version.reason}</p>
          ) : null}
        </section>

        <section className="pg-info-block">
          <h4 className="pg-subhead">Contents</h4>
          <p className="pg-info-line">{contents}</p>
          {parts ? <p className="pg-info-line pg-info-muted">{parts}</p> : null}
        </section>

        {summary.warnings.length > 0 ? (
          <section className="pg-info-block">
            <h4 className="pg-subhead">Import notes</h4>
            <ul className="pg-warning-list">
              {summary.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <EncryptionInfo
          library={library}
          onOpen={() => setLibraryDialog('encryption')}
        />
        <BackupInfo
          library={library}
          onOpen={() => setLibraryDialog('backup')}
        />

        <div className="pg-details pg-info-technical">
          <button
            type="button"
            className="pg-disclosure"
            aria-expanded={technicalOpen}
            aria-controls="pg-info-technical"
            onClick={() => setTechnicalOpen((value) => !value)}
          >
            Technical details
          </button>
          {technicalOpen ? (
            <div id="pg-info-technical" className="pg-details-body">
              <dl className="pg-info-list">
                <div className="pg-info-row">
                  <dt>Document ID</dt>
                  <dd>{doc.documentId}</dd>
                </div>
                <div className="pg-info-row">
                  <dt>Version ID</dt>
                  <dd>{version.versionId}</dd>
                </div>
                <div className="pg-info-row">
                  <dt>Previous version ID</dt>
                  <dd>{version.parentVersionId ?? 'None'}</dd>
                </div>
                <div className="pg-info-row">
                  <dt>Content hash</dt>
                  <dd title={version.contentHash}>
                    {shortHash(version.contentHash)}
                  </dd>
                </div>
                {summary.stories.map((story) => (
                  <div key={story.partName} className="pg-info-row">
                    <dt>{story.partName}</dt>
                    <dd>
                      {String(story.paragraphCount)} ¶ ·{' '}
                      {String(story.textLength)} chars
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="pg-receipt-group">
                <h4 className="pg-subhead">History receipt</h4>
                {receiptError ? (
                  <p
                    className="pg-error-line"
                    role="alert"
                    title={receiptError}
                  >
                    <span>Couldn&apos;t load the receipt.</span>
                    <button
                      type="button"
                      className="pg-text-btn"
                      disabled={busy}
                      onClick={() => setReceiptNonce((value) => value + 1)}
                    >
                      Retry
                    </button>
                  </p>
                ) : receipt ? (
                  <>
                    <dl className="pg-info-list">
                      <div className="pg-info-row">
                        <dt>History digest</dt>
                        <dd title={receipt.historyDigest}>
                          {shortHash(receipt.historyDigest)}
                        </dd>
                      </div>
                    </dl>
                    <div className="pg-receipt-actions">
                      <button
                        type="button"
                        className="pg-text-btn"
                        onClick={() => void copyReceipt()}
                      >
                        Copy receipt
                      </button>
                      <button
                        type="button"
                        className="pg-text-btn"
                        aria-expanded={receiptCheckOpen}
                        onClick={() => {
                          setReceiptCheckOpen((value) => !value)
                          setReceiptCheckResult(null)
                        }}
                      >
                        Check a receipt…
                      </button>
                    </div>
                    {receiptCheckOpen ? (
                      <div className="pg-receipt-check">
                        <textarea
                          className="pg-input pg-receipt-input"
                          rows={3}
                          value={receiptInput}
                          aria-label="Receipt to check"
                          placeholder="Paste a receipt"
                          onChange={(event) => {
                            setReceiptInput(event.target.value)
                            setReceiptCheckResult(null)
                          }}
                        />
                        <div className="pg-receipt-actions">
                          <button
                            type="button"
                            className="pg-text-btn"
                            disabled={
                              receiptChecking ||
                              busy ||
                              receiptInput.trim().length === 0
                            }
                            onClick={() => void checkReceipt()}
                          >
                            Check
                          </button>
                        </div>
                        {receiptCheckResult ? (
                          <p
                            className={
                              receiptCheckResult.ok
                                ? 'pg-footnote'
                                : 'pg-warning-line'
                            }
                            role="status"
                          >
                            {receiptCheckResult.text}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="pg-footnote">Loading receipt…</p>
                )}
              </div>
              <button
                type="button"
                className="pg-text-btn"
                disabled={busy}
                title="Send an edit from the oldest version to check that stale saves are refused."
                onClick={() => void simulateStaleEdit()}
              >
                Simulate stale edit
              </button>
            </div>
          ) : null}
        </div>
      </>
    )
  }

  function toggleNewMenu() {
    if (newMenuOpen) {
      setNewMenuOpen(false)
      return
    }
    const button = newButtonRef.current
    if (!button) return
    const rect = button.getBoundingClientRect()
    const width = 276
    const rawLeft = sidebarExpanded ? rect.left : rect.right + 8
    const left = Math.max(8, Math.min(rawLeft, window.innerWidth - width - 8))
    const top = sidebarExpanded ? rect.bottom + 6 : rect.top
    setNewMenuAnchor({
      top,
      left,
      width,
      side: sidebarExpanded ? 'inline' : 'rail',
    })
    setNewMenuOpen(true)
  }

  function renderNewMenu() {
    if (!newMenuOpen || !newMenuAnchor) return null
    return (
      <div
        ref={newMenuRef}
        className={`pg-new-menu pg-new-menu--${newMenuAnchor.side}`}
        role="menu"
        aria-label="New document"
        style={{
          top: newMenuAnchor.top,
          left: newMenuAnchor.left,
          width: newMenuAnchor.width,
        }}
      >
        <button
          type="button"
          role="menuitem"
          className="pg-menu-item pg-menu-item-row"
          disabled={busy}
          onClick={() => {
            setNewMenuOpen(false)
            void openNew('/api/documents/blank')
          }}
        >
          <IconPlus size={15} />
          <span className="pg-menu-title">Blank document</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="pg-menu-item pg-menu-item-row"
          disabled={busy}
          onClick={() => {
            setNewMenuOpen(false)
            void openFile()
          }}
        >
          <IconFolder size={15} />
          <span className="pg-menu-title">Open a file…</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="pg-menu-item pg-menu-item-row"
          disabled={busy}
          onClick={() => {
            setNewMenuOpen(false)
            setLibraryDialog('restore')
          }}
        >
          <IconRestore size={15} />
          <span className="pg-menu-title">Restore a backup…</span>
        </button>
        <div className="pg-menu-divider" role="separator" />
        <p className="pg-menu-label">From a sample</p>
        {profiles.length === 0 ? (
          <p className="pg-hint pg-menu-empty">Loading samples…</p>
        ) : null}
        {profiles.map((profile) => (
          <button
            key={profile.id}
            type="button"
            role="menuitem"
            className="pg-menu-item"
            disabled={busy}
            title={`${profile.description}\n${profile.features.join(' · ')}`}
            onClick={() => {
              setNewMenuOpen(false)
              void openProfile(profile.id)
            }}
          >
            <span className="pg-menu-title">{profile.title}</span>
            <span className="pg-menu-desc">{profile.description}</span>
          </button>
        ))}
      </div>
    )
  }

  function renderSidePanel() {
    if (!activeDoc) return undefined
    return (
      <div className="pg-sidepanel">
        <div className="pg-author-bar">
          <YourName person={person} onChange={changeName} />
        </div>
        <LibraryBar
          library={library}
          onEncryption={() => setLibraryDialog('encryption')}
          onBackup={() => setLibraryDialog('backup')}
        />
        <div className="pg-tabs" role="tablist" aria-label="Document panel">
          {(
            [
              ['history', 'History'],
              ['compare', 'Compare'],
              ['authorship', 'Authorship'],
              ['info', 'Info'],
            ] as const
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={panelTab === tab}
              className={panelTab === tab ? 'pg-tab is-active' : 'pg-tab'}
              onClick={() => setPanelTab(tab)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="pg-panel-body">
          {panelTab === 'history' ? renderHistoryTab(activeDoc) : null}
          {panelTab === 'compare' ? renderCompareTab(activeDoc) : null}
          {panelTab === 'authorship' ? renderAuthorshipTab() : null}
          {panelTab === 'info' ? renderInfoTab(activeDoc) : null}
        </div>
      </div>
    )
  }

  return (
    <div className="pg-app" data-scribo-theme>
      <aside
        className={sidebarExpanded ? 'pg-sidebar' : 'pg-sidebar is-collapsed'}
        aria-label="Documents sidebar"
      >
        {sidebarExpanded ? (
          <>
            <div className="pg-brand">
              <span className="pg-brand-mark" aria-hidden="true">
                S
              </span>
              <span className="pg-brand-text">
                <span className="pg-brand-name">Scribo</span>
                <span className="pg-brand-sub">Playground</span>
              </span>
              <button
                type="button"
                className="pg-sidebar-toggle"
                title="Collapse documents sidebar"
                aria-label="Collapse documents sidebar"
                aria-expanded={sidebarExpanded}
                onClick={toggleSidebar}
              >
                <IconPanelLeft size={16} />
              </button>
            </div>
            <div className="pg-sidebar-scroll">
              <button
                ref={newButtonRef}
                type="button"
                className="pg-new-btn"
                aria-haspopup="menu"
                aria-expanded={newMenuOpen}
                disabled={busy}
                onClick={toggleNewMenu}
              >
                <IconPlus size={15} />
                <span>New document</span>
              </button>
              <section aria-labelledby="pg-documents-heading">
                <h2 id="pg-documents-heading" className="pg-section-title">
                  Documents
                </h2>
                <div className="pg-doc-list">
                  {documentsList.length === 0 ? (
                    <p className="pg-hint">No documents yet.</p>
                  ) : null}
                  {documentsList.map((item) => (
                    <div key={item.documentId} className="pg-doc-row">
                      <button
                        type="button"
                        className={
                          activeDoc?.documentId === item.documentId
                            ? 'pg-doc-btn is-active'
                            : 'pg-doc-btn'
                        }
                        disabled={busy}
                        onClick={() => void openDocument(item.documentId)}
                      >
                        <span className="pg-doc-title">{item.title}</span>
                        <span className="pg-doc-meta">
                          {item.versionCount}
                          {item.versionCount === 1 ? ' version' : ' versions'}
                          {item.headVersion
                            ? ` · edited ${relativeTime(item.headVersion.createdAt)}`
                            : ''}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="pg-doc-remove"
                        aria-label={`Remove ${item.title}`}
                        title="Remove from Scribo"
                        disabled={busy}
                        onClick={() => void removeDocument(item)}
                      >
                        <IconX size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </>
        ) : (
          <div className="pg-rail">
            <span className="pg-brand-mark" aria-hidden="true">
              S
            </span>
            <button
              ref={newButtonRef}
              type="button"
              className="pg-rail-btn"
              title="New document"
              aria-label="New document"
              aria-haspopup="menu"
              aria-expanded={newMenuOpen}
              disabled={busy}
              onClick={toggleNewMenu}
            >
              <IconPlus size={18} />
            </button>
            <button
              type="button"
              className="pg-rail-btn"
              title="Documents"
              aria-label="Expand documents sidebar"
              aria-expanded={sidebarExpanded}
              onClick={toggleSidebar}
            >
              <IconPanelLeft size={18} />
            </button>
          </div>
        )}
        <input
          ref={fileInputRef}
          className="pg-file-input"
          type="file"
          accept=".docx,.stet,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void uploadFile(file)
          }}
        />
        <input
          ref={returnedInputRef}
          className="pg-file-input"
          type="file"
          aria-label="Returned draft"
          accept=".docx,.stet,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void reviewReturnedDraft(file)
          }}
        />
        {renderNewMenu()}
      </aside>

      <main className="pg-main">
        <div className="pg-editor-wrap">
          {activeDoc ? (
            <ScriboEditor
              key={editorKey}
              model={copy.model ?? activeDoc.model}
              workingCopy={copy}
              title={activeDoc.title}
              zoom={zoom}
              onZoomChange={setZoom}
              zoomMode={zoomMode}
              onZoomModeChange={setZoomMode}
              showRuler={showRuler}
              onToggleRuler={() => setShowRuler((value) => !value)}
              onApplyOperations={handleApplyOperations}
              initialDraft={initialDraft}
              trackChanges={trackChanges}
              onTrackChangesChange={setTrackChanges}
              author={person?.name ?? 'Local user'}
              onSave={() => void saveEdit()}
              canSave={canSave}
              saving={saving}
              onOpen={() => void openFile()}
              onSaveAs={
                canUseLocalFiles()
                  ? () => void saveEdit({ elsewhere: true })
                  : undefined
              }
              onDownload={() => downloadVersion()}
              sidePanelOpen={sidePanelOpen}
              onToggleSidePanel={toggleSidePanel}
              sidePanelWidth={sidePanelWidth}
              onSidePanelWidthChange={handleSidePanelWidthChange}
              readOnly={documentFinal || saving || restoring}
              infoOpen={sidePanelOpen && panelTab === 'info'}
              onToggleInfo={() => {
                setSidePanelOpen(true)
                setPanelTab('info')
              }}
              sidePanel={renderSidePanel()}
              statusBarText={statusBarText}
            />
          ) : (
            <div className="pg-empty">
              <div className="pg-empty-card">
                <span className="pg-empty-mark" aria-hidden="true">
                  S
                </span>
                <h1>Scribo</h1>
                <div className="pg-empty-actions">
                  <button
                    type="button"
                    className="pg-new-btn"
                    disabled={busy}
                    onClick={() => void openNew('/api/documents/blank')}
                  >
                    <IconPlus size={15} />
                    <span>Blank document</span>
                  </button>
                  <button
                    type="button"
                    className="pg-new-btn"
                    disabled={busy}
                    onClick={() => void openFile()}
                  >
                    <IconFolder size={15} />
                    <span>Open a file…</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
        {notice ? (
          <div
            className={`pg-toast pg-toast--${notice.kind}`}
            role={notice.kind === 'error' ? 'alert' : 'status'}
            aria-live={notice.kind === 'error' ? 'assertive' : 'polite'}
          >
            <span className="pg-toast-icon" aria-hidden="true">
              {notice.kind === 'error' || notice.kind === 'warn' ? (
                <IconAlert size={16} />
              ) : (
                <IconCheckCircle size={16} />
              )}
            </span>
            <div className="pg-toast-text">
              <span className="pg-toast-title">{notice.title}</span>
              {notice.detail ? (
                <span className="pg-toast-detail">{notice.detail}</span>
              ) : null}
              {notice.actions?.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  className="pg-toast-action"
                  onClick={action.run}
                >
                  {action.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="pg-toast-close"
              aria-label="Dismiss notification"
              onClick={dismissNotice}
            >
              <IconX size={14} />
            </button>
          </div>
        ) : null}
      </main>

      {sendingVersionId && activeDoc && historyData ? (
        <SendDialog
          path={documentPath(activeDoc.documentId, '/send')}
          title={activeDoc.title}
          versions={historyData.versions}
          startWith={sendingVersionId}
          milestones={milestones}
          sent={historyData.sent}
          hasUnsavedEdits={hasPending}
          onSend={sendCopy}
          onClose={() => setSendingVersionId(null)}
        />
      ) : null}
      {maybeReturned ? (
        <MaybeReturned
          filename={maybeReturned.file.name}
          title={maybeReturned.found.title}
          sendings={maybeReturned.found.sendings}
          versions={maybeReturned.versions}
          onCheck={() => void checkMaybeReturned(maybeReturned)}
          onOpen={() => {
            setMaybeReturned(null)
            void uploadFile(maybeReturned.file, maybeReturned.handle, {
              separately: true,
            })
          }}
          onClose={() => setMaybeReturned(null)}
        />
      ) : null}
      {protectedFile ? (
        <FilePassword
          key={String(protectedFile.wasWrong)}
          filename={protectedFile.file.name}
          wasWrong={protectedFile.wasWrong}
          onSubmit={(password) => {
            setProtectedFile(null)
            protectedFile.open(password)
          }}
          onClose={() => setProtectedFile(null)}
        />
      ) : null}

      {libraryDialog === 'encryption' ? (
        <EncryptionDialog
          library={library}
          onChange={onLibraryChange}
          onClose={() => setLibraryDialog(null)}
        />
      ) : null}
      {libraryDialog === 'backup' && !library.isLocked ? (
        <BackupDialog
          library={library}
          onChange={async () => {
            await onLibraryChange()
            await refreshDocumentsList()
          }}
          onRestore={() => setLibraryDialog('restore')}
          onClose={() => setLibraryDialog(null)}
        />
      ) : null}
      {libraryDialog === 'restore' ? (
        <RestoreDialog
          onChange={async () => {
            await onLibraryChange()
            await refreshDocumentsList()
          }}
          onClose={() => setLibraryDialog(null)}
        />
      ) : null}

      {viewedVersion ? (
        <div
          className="pg-modal-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setViewedVersion(null)
          }}
        >
          <div
            className="pg-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`${versionIndexLabel(
              activeDoc?.versions ?? [viewedVersion.version],
              viewedVersion.version.versionId,
            )} preview`}
          >
            <div className="pg-modal-head">
              <div>
                <p className="pg-eyebrow">{viewedVersion.title}</p>
                <h2 className="pg-modal-title">
                  {versionIndexLabel(
                    activeDoc?.versions ?? [viewedVersion.version],
                    viewedVersion.version.versionId,
                  )}
                </h2>
              </div>
              <button
                type="button"
                className="pg-icon-btn"
                aria-label="Close version preview"
                onClick={() => setViewedVersion(null)}
              >
                ×
              </button>
            </div>
            <div className="pg-modal-body">
              <div
                className="pg-modal-meta"
                title={`Version ID: ${viewedVersion.version.versionId}\nParent: ${viewedVersion.version.parentVersionId ?? 'none'}\nHash: ${viewedVersion.version.contentHash}`}
              >
                <span>{viewedVersion.version.authorName}</span>
                <span title={viewedVersion.version.createdAt}>
                  {formatTimestamp(viewedVersion.version.createdAt)}
                </span>
                {viewedVersion.version.reason ? (
                  <span>{viewedVersion.version.reason}</span>
                ) : null}
              </div>
              <CountGrid counts={viewedVersion.summary.counts} />
              <div className="pg-preview-paragraphs">
                {viewedVersion.summary.paragraphs
                  .slice(0, 80)
                  .map((paragraph, index) => (
                    <div
                      key={`${paragraph.id}-${String(index)}`}
                      className="pg-preview-paragraph"
                    >
                      <span className="pg-preview-label">
                        P{String(index + 1)}
                        {paragraph.styleId ? ` · ${paragraph.styleId}` : ''}
                      </span>
                      <p>
                        {paragraph.text.length > 0
                          ? paragraph.text
                          : '(empty paragraph)'}
                      </p>
                    </div>
                  ))}
              </div>
              {viewedVersion.summary.paragraphs.length > 80 ? (
                <p className="pg-hint">
                  Showing first 80 of {viewedVersion.summary.paragraphs.length}{' '}
                  paragraphs.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

const REFRESH_EVERY = 60_000

/** Shows the documents once the library that holds them is open. */
function Root() {
  const [library, setLibrary] = useState<LibraryState | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const refresh = useLatestCallback(async () => {
    const next = await api<LibraryState>('/api/library')
    if (!next.isLocked) await encryptUnsavedEdits(next.unsavedEditsKey)
    setLibrary(next)
  })
  useEffect(() => {
    refresh().catch((error: unknown) => setProblem(errorMessage(error)))
    // Backups go on by themselves, and other apps use the library too.
    const timer = window.setInterval(() => {
      refresh().catch(() => undefined)
    }, REFRESH_EVERY)
    return () => window.clearInterval(timer)
  }, [])

  if (problem) return <p className="pg-start-problem">{problem}</p>
  if (!library) return null
  if (library.isLocked) return <UnlockLibrary onUnlock={refresh} />
  return <App library={library} onLibraryChange={refresh} />
}

const rootElement = document.getElementById('root')
if (rootElement) {
  createRoot(rootElement).render(<Root />)
}
