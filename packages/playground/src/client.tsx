import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SVGProps,
} from 'react'
import { createRoot } from 'react-dom/client'

import {
  normaliseEditText,
  type DocumentEditOperation,
  type DocumentModelWire,
} from '@scribo/contracts'
import {
  applyWordEdit,
  collectEditOperations,
  editableStories,
  emptyEditorState,
  type EditorState,
} from '@scribo/core'
import {
  ScriboEditor,
  clampSidePanelWidth,
  SIDE_PANEL_DEFAULT_WIDTH,
  type ParagraphWordEdit,
  type ZoomMode,
} from '@scribo/react'
import type {
  DocumentBlame,
  HistoryReceipt,
  Milestone,
  ReturnedDraftReview,
  TrackerRefusal,
  VersionComparison,
} from '@scribo/tracker'

import {
  AuthorshipView,
  SemanticCompareView,
  authorColor,
  createAuthorPalette,
  formatTimestamp,
  relativeTime,
} from './history-panel'
import type { DocumentSummary } from './model-summary'
import { ReturnedDraftView } from './returned-draft-view'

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
}

type MilestonePayload = {
  readonly milestone: Milestone
  readonly milestones: readonly Milestone[]
}

type ReturnedDraft = {
  readonly file: File
  readonly review: ReturnedDraftReview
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
  readonly action?: { readonly label: string; readonly run: () => void }
}

type PanelTab = 'history' | 'compare' | 'authorship' | 'info'

type ShadowEditor = {
  model: DocumentModelWire | null
  state: EditorState
}

const DEFAULT_PROFILE_ID = 'numbered-clauses-defined-terms'
const AUTHOR_STORAGE_KEY = 'scribo.playground.author'
const SIDEBAR_STORAGE_KEY = 'scribo.playground.sidebarExpanded'
const SIDE_PANEL_STORAGE_KEY = 'scribo.playground.sidePanelOpen'
const SIDE_PANEL_WIDTH_STORAGE_KEY = 'scribo.playground.sidePanelWidth'
const SIDE_PANEL_WIDE_VIEWPORT = 1440

type AuthorPersona = {
  readonly id: string
  readonly name: string
  readonly role: string | null
}

const LOCAL_AUTHOR: AuthorPersona = {
  id: 'local-user',
  name: 'Local user',
  role: null,
}

const AUTHOR_PERSONAS: readonly AuthorPersona[] = [
  LOCAL_AUTHOR,
  { id: 'u-elena', name: 'Elena Vance', role: 'Associate' },
  { id: 'u-marcus', name: 'Marcus Reid', role: 'Partner' },
  { id: 'u-smith', name: 'A. Smith', role: 'Opposing counsel' },
  { id: 'u-priya', name: 'Priya Nair', role: 'Paralegal' },
]

function personaFor(id: string) {
  return AUTHOR_PERSONAS.find((persona) => persona.id === id) ?? LOCAL_AUTHOR
}

function readStoredAuthorId() {
  try {
    const stored = window.localStorage.getItem(AUTHOR_STORAGE_KEY)
    if (stored && AUTHOR_PERSONAS.some((persona) => persona.id === stored)) {
      return stored
    }
  } catch {
    // Ignore storage failures (private mode, disabled storage).
  }
  return LOCAL_AUTHOR.id
}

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

function buildBaselineTexts(model: DocumentModelWire) {
  const texts = new Map<string, string>()
  for (const story of editableStories(model)) {
    for (const paragraph of story.paragraphs) {
      for (const run of paragraph.runs) texts.set(run.id, run.text)
    }
  }
  return texts
}

function pendingFromShadow(
  model: DocumentModelWire,
  state: EditorState,
  baseline: ReadonlyMap<string, string>,
) {
  const pending: Record<string, string> = {}
  for (const story of editableStories(model)) {
    for (const paragraph of story.paragraphs) {
      for (const run of paragraph.runs) {
        const original = baseline.get(run.id)
        if (original === undefined) continue
        const text = state.drafts[run.id] ?? run.text
        if (text !== original) pending[run.id] = text
      }
    }
  }
  return pending
}

function cloneDrafts(drafts: Record<string, string>): Record<string, string> {
  return { ...drafts }
}

function sameDrafts(a: Record<string, string>, b: Record<string, string>) {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => a[key] === b[key])
}

function applyRunDrafts(
  model: DocumentModelWire,
  drafts: Record<string, string>,
): DocumentModelWire {
  let modelChanged = false
  const stories = model.stories.map((story) => {
    let storyChanged = false
    const paragraphs = story.paragraphs.map((paragraph) => {
      let paragraphChanged = false
      const runs = paragraph.runs.map((run) => {
        const text = drafts[run.id]
        if (text === undefined || text === run.text) return run
        paragraphChanged = true
        return { ...run, text }
      })
      if (!paragraphChanged) return paragraph
      storyChanged = true
      return { ...paragraph, runs }
    })
    if (!storyChanged) return story
    modelChanged = true
    return { ...story, paragraphs }
  })
  return modelChanged ? { ...model, stories } : model
}

function replaceRunOperations(
  model: DocumentModelWire,
  drafts: Record<string, string>,
) {
  return collectEditOperations(model, drafts, [], [], {}).filter(
    (operation) => operation.type === 'replace_run_text',
  )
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

function IconUpload({ size = 16 }: { readonly size?: number }) {
  return (
    <PgIcon size={size}>
      <path d="M12 16V4M8 8l4-4 4 4" />
      <path d="M4 20h16" />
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

function App() {
  const [profiles, setProfiles] = useState<readonly ProfileInfo[]>([])
  const [documentsList, setDocumentsList] = useState<
    readonly DocumentListItem[]
  >([])
  const [activeDoc, setActiveDoc] = useState<DocumentPayload | null>(null)
  const [editorModel, setEditorModel] = useState<DocumentModelWire | null>(null)
  const [editorKey, setEditorKey] = useState(0)
  const [pendingDrafts, setPendingDrafts] = useState<Record<string, string>>({})
  const [pendingFormatOps, setPendingFormatOps] = useState<
    readonly DocumentEditOperation[]
  >([])
  const [historyPast, setHistoryPast] = useState<
    readonly Record<string, string>[]
  >([])
  const [historyFuture, setHistoryFuture] = useState<
    readonly Record<string, string>[]
  >([])
  const [notice, setNotice] = useState<Notice | null>(null)
  const [conflictBanner, setConflictBanner] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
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
  const [authorId, setAuthorId] = useState<string>(() => readStoredAuthorId())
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

  const activeDocRef = useRef<DocumentPayload | null>(null)
  const editorModelRef = useRef<DocumentModelWire | null>(null)
  const baselineRef = useRef<ReadonlyMap<string, string>>(new Map())
  const shadowRef = useRef<ShadowEditor>({
    model: null,
    state: emptyEditorState(),
  })
  const pendingRef = useRef<Record<string, string>>({})
  const pendingFormatOpsRef = useRef<readonly DocumentEditOperation[]>([])
  const pastRef = useRef<Record<string, string>[]>([])
  const futureRef = useRef<Record<string, string>[]>([])
  const lastPushAtRef = useRef(0)
  const draftSequenceRef = useRef(0)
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

  function conflictNotice(): Notice {
    return {
      kind: 'error',
      title: 'Someone saved a newer version',
      detail: 'Reload to continue.',
      action: { label: 'Reload', run: () => void reloadLatest() },
    }
  }

  function showConflict() {
    setConflictBanner('Someone saved a newer version — reload to continue')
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
    if (!doc || busyRef.current) return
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

  function selectAuthor(nextId: string) {
    setAuthorId(nextId)
    try {
      window.localStorage.setItem(AUTHOR_STORAGE_KEY, nextId)
    } catch {
      // Ignore storage failures (private mode, disabled storage).
    }
  }

  function authorFields() {
    const persona = personaFor(authorId)
    if (persona.id === LOCAL_AUTHOR.id) return {}
    return { author: { id: persona.id, name: persona.name } }
  }

  function refreshDocumentsList() {
    return api<DocumentsListPayload>('/api/documents')
      .then((data) => setDocumentsList(data.documents))
      .catch(() => undefined)
  }

  function applyDocumentResponse(data: DocumentPayload) {
    activeDocRef.current = data
    editorModelRef.current = data.model
    baselineRef.current = buildBaselineTexts(data.model)
    shadowRef.current = { model: data.model, state: emptyEditorState() }
    pendingRef.current = {}
    pendingFormatOpsRef.current = []
    pastRef.current = []
    futureRef.current = []
    lastPushAtRef.current = 0
    setActiveDoc(data)
    setEditorModel(data.model)
    setEditorKey((key) => key + 1)
    setPendingDrafts({})
    setPendingFormatOps([])
    setHistoryPast([])
    setHistoryFuture([])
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
    void refreshDocumentsList()
  }

  function shadowStateFor(model: DocumentModelWire) {
    if (shadowRef.current.model !== model) {
      shadowRef.current = { model, state: emptyEditorState() }
    }
    return shadowRef.current
  }

  function recordPending(next: Record<string, string>) {
    const previous = pendingRef.current
    if (sameDrafts(previous, next)) return
    const now = Date.now()
    if (now - lastPushAtRef.current > 800) {
      const past = [...pastRef.current, cloneDrafts(previous)].slice(-50)
      pastRef.current = past
      setHistoryPast(past)
      futureRef.current = []
      setHistoryFuture([])
    }
    lastPushAtRef.current = now
    pendingRef.current = next
    setPendingDrafts(next)
  }

  function handleWordEdit(edit: ParagraphWordEdit) {
    const model = editorModelRef.current
    if (!model) return
    const shadow = shadowStateFor(model)
    draftSequenceRef.current += 1
    const result = applyWordEdit(
      model,
      shadow.state,
      edit,
      `pg-draft-${String(draftSequenceRef.current)}`,
    )
    if (!result) return
    shadowRef.current = { model, state: result.state }
    recordPending(pendingFromShadow(model, result.state, baselineRef.current))
  }

  function handleRunTextChange(runId: string, text: string) {
    const model = editorModelRef.current
    if (!model) return
    const shadow = shadowStateFor(model)
    const nextText = normaliseEditText(text)
    const nextState: EditorState = {
      ...shadow.state,
      drafts: { ...shadow.state.drafts, [runId]: nextText },
    }
    shadowRef.current = { model, state: nextState }
    recordPending(pendingFromShadow(model, nextState, baselineRef.current))
  }

  function handleApplyOperations(operations: DocumentEditOperation[]) {
    pendingFormatOpsRef.current = operations
    setPendingFormatOps(operations)
  }

  function stepHistory(direction: 'undo' | 'redo') {
    const current = cloneDrafts(pendingRef.current)
    let target: Record<string, string> | undefined
    if (direction === 'undo') {
      const past = pastRef.current
      target = past[past.length - 1]
      if (!target) return
      const nextPast = past.slice(0, -1)
      const nextFuture = [...futureRef.current, current].slice(-50)
      pastRef.current = nextPast
      futureRef.current = nextFuture
      setHistoryPast(nextPast)
      setHistoryFuture(nextFuture)
    } else {
      const future = futureRef.current
      target = future[future.length - 1]
      if (!target) return
      const nextFuture = future.slice(0, -1)
      const nextPast = [...pastRef.current, current].slice(-50)
      pastRef.current = nextPast
      futureRef.current = nextFuture
      setHistoryPast(nextPast)
      setHistoryFuture(nextFuture)
    }
    const restored = cloneDrafts(target)
    pendingRef.current = restored
    setPendingDrafts(restored)
    pendingFormatOpsRef.current = []
    setPendingFormatOps([])
    const doc = activeDocRef.current
    if (!doc) return
    const nextModel = applyRunDrafts(doc.model, restored)
    editorModelRef.current = nextModel
    shadowRef.current = { model: nextModel, state: emptyEditorState() }
    setEditorModel(nextModel)
    setEditorKey((key) => key + 1)
    lastPushAtRef.current = 0
    setConflictBanner(null)
  }

  async function openProfile(profileId: string) {
    if (busyRef.current) return
    markBusy(true)
    setNotice(null)
    try {
      const data = await api<DocumentPayload>(
        '/api/documents/from-profile',
        jsonOptions({ profileId, ...authorFields() }),
      )
      applyDocumentResponse(data)
      setNotice({
        kind: 'ok',
        title: `Opened ${data.title}`,
      })
    } catch (error) {
      showError(error, 'Could not load profile')
    } finally {
      markBusy(false)
    }
  }

  function uploadForm(file: File) {
    const form = new FormData()
    form.append('file', file, file.name)
    const persona = personaFor(authorId)
    if (persona.id !== LOCAL_AUTHOR.id) {
      form.append('authorId', persona.id)
      form.append('authorName', persona.name)
    }
    return form
  }

  function isWordFile(file: File) {
    if (/\.docx$/iu.test(file.name)) return true
    setNotice({
      kind: 'warn',
      title: 'Choose a .docx file first',
      detail: 'Only Word .docx files can be opened.',
    })
    return false
  }

  async function reviewReturnedDraft(file: File, baseVersionId?: string) {
    const doc = activeDocRef.current
    if (!doc || busyRef.current || !isWordFile(file)) return
    markBusy(true)
    setNotice(null)
    try {
      const form = uploadForm(file)
      if (baseVersionId) form.append('baseVersionId', baseVersionId)
      const { review } = await api<{ readonly review: ReturnedDraftReview }>(
        documentPath(doc.documentId, '/returned-draft'),
        { method: 'POST', body: form },
      )
      setReturnedDraft({ file, review })
    } catch (error) {
      showError(error, 'Could not review this draft')
    } finally {
      if (returnedInputRef.current) returnedInputRef.current.value = ''
      markBusy(false)
    }
  }

  async function saveReturnedDraft({ file, review }: ReturnedDraft) {
    const doc = activeDocRef.current
    if (!doc || busyRef.current) return
    markBusy(true)
    setNotice(null)
    try {
      const form = uploadForm(file)
      form.append('baseVersionId', review.base.versionId)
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

  async function uploadFile(file: File) {
    if (busyRef.current || !isWordFile(file)) return
    markBusy(true)
    setNotice(null)
    try {
      const data = await api<DocumentPayload>('/api/documents/upload', {
        method: 'POST',
        body: uploadForm(file),
      })
      applyDocumentResponse(data)
      setNotice({
        kind: 'ok',
        title: `Opened ${data.title}`,
      })
    } catch (error) {
      showError(error, 'Upload failed')
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
      markBusy(false)
    }
  }

  async function openDocument(documentId: string) {
    if (busyRef.current) return
    markBusy(true)
    setNotice(null)
    try {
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

  async function saveEdit() {
    const doc = activeDocRef.current
    if (!doc || saving || busyRef.current) return
    const formatOperations = pendingFormatOpsRef.current
    const textOperations = replaceRunOperations(doc.model, pendingRef.current)
    const operations: DocumentEditOperation[] = [
      ...textOperations,
      ...formatOperations,
    ]
    if (operations.length === 0) {
      setNotice({
        kind: 'warn',
        title: 'Nothing to save',
        detail: 'Edit the document first.',
      })
      return
    }
    setSaving(true)
    markBusy(true)
    try {
      const payload: Record<string, unknown> = {
        baseVersionId: doc.version.versionId,
        operations,
        ...authorFields(),
      }
      const trimmedReason = reason.trim()
      if (trimmedReason) payload.reason = trimmedReason
      const data = await api<DocumentPayload>(
        documentPath(doc.documentId, '/edits'),
        jsonOptions(payload),
      )
      applyDocumentResponse(data)
      const savedVersion =
        versionNumber(data.versions, data.version.versionId) ??
        data.versions.length
      setNotice({
        kind: 'ok',
        title: `Saved as version ${String(savedVersion)}`,
      })
    } catch (error) {
      const apiError = error as ApiError
      if (apiError.status === 409 && apiError.code === 'document_final') {
        await reloadAfterFinalRefusal()
      } else if (
        apiError.status === 409 &&
        apiError.code === 'stale_base_version'
      ) {
        showConflict()
      } else {
        showError(error, 'Save failed')
      }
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
    if (!doc || busyRef.current) return
    markBusy(true)
    setNotice(null)
    try {
      const data = await api<RestorePayload>(
        documentPath(doc.documentId, '/restore'),
        jsonOptions({
          targetVersionId,
          reason: 'Restored from playground UI',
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
        if (Object.keys(pendingRef.current).length === 0) {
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
      try {
        const [profileData, documentData] = await Promise.all([
          api<ProfilesPayload>('/api/profiles'),
          api<DocumentsListPayload>('/api/documents'),
        ])
        setProfiles(profileData.profiles)
        setDocumentsList(documentData.documents)
      } catch (error) {
        showError(error, 'Could not load playground data')
      }
      await openProfile(DEFAULT_PROFILE_ID)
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

  const pendingCount = Object.keys(pendingDrafts).length
  const pendingFormatCount = pendingFormatOps.length
  const hasPending = pendingCount > 0 || pendingFormatCount > 0
  const milestones = historyData?.milestones ?? []
  const documentFinal = milestones.some((milestone) => milestone.final)
  const canSave =
    activeDoc !== null && hasPending && !saving && !busy && !documentFinal
  const statusBarText =
    busy && !saving
      ? 'Working…'
      : conflictBanner
        ? conflictBanner
        : hasPending
          ? `Unsaved changes · ${String(pendingCount)} run edit${pendingCount === 1 ? '' : 's'} · ${String(pendingFormatCount)} format edit${pendingFormatCount === 1 ? '' : 's'}`
          : activeDoc
            ? `On ${versionIndexLabel(activeDoc.versions, activeDoc.version.versionId)} · ${String(activeDoc.versions.length)} version${activeDoc.versions.length === 1 ? '' : 's'}`
            : ''

  function renderHistoryTab(doc: DocumentPayload) {
    const versions = historyData?.versions ?? doc.versions
    const newestFirst = [...versions].reverse()
    const authorPalette = createAuthorPalette(
      versions.map((version) => version.authorName),
    )
    const formOpenVersionId = milestoneVersionId
    if (returnedDraft) {
      return (
        <ReturnedDraftView
          review={returnedDraft.review}
          filename={returnedDraft.file.name}
          versions={versions}
          busy={busy}
          documentFinal={documentFinal}
          hasUnsavedEdits={hasPending}
          onChooseVersion={(versionId) =>
            void reviewReturnedDraft(returnedDraft.file, versionId)
          }
          onSave={() => void saveReturnedDraft(returnedDraft)}
          onClose={() => setReturnedDraft(null)}
        />
      )
    }
    return (
      <>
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
        <div>
          <button
            type="button"
            className="pg-text-btn"
            disabled={busy}
            onClick={() => returnedInputRef.current?.click()}
          >
            Review a returned draft…
          </button>
        </div>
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
        {historyData && historyData.isValid ? (
          <p className="pg-footnote" title="Version chain verified">
            Verified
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
        <div className="pg-menu-divider" role="separator" />
        <button
          type="button"
          role="menuitem"
          className="pg-menu-item pg-menu-item-row"
          disabled={busy}
          onClick={() => {
            setNewMenuOpen(false)
            fileInputRef.current?.click()
          }}
        >
          <IconUpload size={15} />
          <span className="pg-menu-title">Upload .docx…</span>
        </button>
      </div>
    )
  }

  function renderSidePanel() {
    if (!activeDoc) return undefined
    const persona = personaFor(authorId)
    return (
      <div className="pg-sidepanel">
        <div className="pg-author-bar">
          <label className="pg-author-picker">
            <span className="pg-author-label">Acting as</span>
            <span
              className="pg-author-dot"
              aria-hidden="true"
              style={{ background: authorColor(persona.name) }}
            />
            <select
              className="pg-author-select"
              aria-label="Acting as author"
              title={persona.role ?? undefined}
              value={persona.id}
              onChange={(event) => selectAuthor(event.target.value)}
            >
              {AUTHOR_PERSONAS.map((option) => (
                <option
                  key={option.id}
                  value={option.id}
                  title={option.role ?? undefined}
                >
                  {option.name}
                </option>
              ))}
            </select>
          </label>
        </div>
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
    <div className="pg-app">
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
                <span>New from sample…</span>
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
                    <button
                      key={item.documentId}
                      type="button"
                      className={
                        activeDoc?.documentId === item.documentId
                          ? 'pg-doc-btn is-active'
                          : 'pg-doc-btn'
                      }
                      disabled={busy}
                      title={item.documentId}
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
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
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
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void reviewReturnedDraft(file)
          }}
        />
        {renderNewMenu()}
      </aside>

      <main className="pg-main">
        <div className="pg-editor-wrap">
          {activeDoc && editorModel ? (
            <ScriboEditor
              key={editorKey}
              model={editorModel}
              title={activeDoc.title}
              zoom={zoom}
              onZoomChange={setZoom}
              zoomMode={zoomMode}
              onZoomModeChange={setZoomMode}
              showRuler={showRuler}
              onToggleRuler={() => setShowRuler((value) => !value)}
              onWordEdit={handleWordEdit}
              onRunTextChange={handleRunTextChange}
              onApplyOperations={handleApplyOperations}
              onSave={() => void saveEdit()}
              canSave={canSave}
              saving={saving}
              onUndo={() => stepHistory('undo')}
              canUndo={historyPast.length > 0}
              onRedo={() => stepHistory('redo')}
              canRedo={historyFuture.length > 0}
              onDownload={() => downloadVersion()}
              sidePanelOpen={sidePanelOpen}
              onToggleSidePanel={toggleSidePanel}
              sidePanelWidth={sidePanelWidth}
              onSidePanelWidthChange={handleSidePanelWidthChange}
              readOnly={documentFinal}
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
                <h1>Scribo Playground</h1>
                <p>
                  {busy
                    ? 'Loading a synthetic legal .docx into the editor…'
                    : 'Open a corpus profile or upload a .docx to begin editing.'}
                </p>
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
              {notice.action ? (
                <button
                  type="button"
                  className="pg-toast-action"
                  onClick={() => notice.action?.run()}
                >
                  {notice.action.label}
                </button>
              ) : null}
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

const rootElement = document.getElementById('root')
if (rootElement) {
  createRoot(rootElement).render(<App />)
}
