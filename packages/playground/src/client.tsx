import { useEffect, useRef, useState } from 'react'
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
import { ScriboEditor, type ParagraphWordEdit } from '@scribo/react'

import type { DocumentSummary } from './model-summary'

type DocumentVersionMeta = {
  readonly versionId: string
  readonly parentVersionId: string | null
  readonly contentHash: string
  readonly authorId: string
  readonly authorName: string
  readonly createdAt: string
  readonly reason: string | null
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
}

type PanelTab = 'history' | 'compare' | 'info'

type ShadowEditor = {
  model: DocumentModelWire | null
  state: EditorState
}

const DEFAULT_PROFILE_ID = 'numbered-clauses-defined-terms'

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

function formatTimestamp(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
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
  const [showRuler, setShowRuler] = useState(true)
  const [sidePanelOpen, setSidePanelOpen] = useState(true)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [panelTab, setPanelTab] = useState<PanelTab>('history')
  const [reason, setReason] = useState('')
  const [compareLeft, setCompareLeft] = useState('')
  const [compareRight, setCompareRight] = useState('')
  const [compareResult, setCompareResult] = useState<ComparePayload | null>(
    null,
  )
  const [viewedVersion, setViewedVersion] = useState<VersionPayload | null>(
    null,
  )
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null)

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

  function markBusy(value: boolean) {
    busyRef.current = value
    setBusy(value)
  }

  function showError(error: unknown, prefix: string) {
    const apiError = error as ApiError
    const status =
      typeof apiError.status === 'number'
        ? ` (HTTP ${String(apiError.status)})`
        : ''
    const code = apiError.code ? ` [${apiError.code}]` : ''
    setNotice({
      kind: 'error',
      title: `${prefix}${status}`,
      detail: `${apiError.message || String(error)}${code}`,
    })
  }

  function showConflict(error: ApiError, fallbackHead: string) {
    const record =
      typeof error.data === 'object' && error.data !== null
        ? (error.data as Record<string, unknown>)
        : null
    const head =
      typeof record?.headVersionId === 'string'
        ? record.headVersionId
        : fallbackHead
    const code = error.code ?? 'stale_base_version'
    setConflictBanner(`Conflict 409 ${code} — head remains ${head}`)
    setNotice({
      kind: 'error',
      title: 'Stale edit refused — HTTP 409',
      detail: `code: ${code} · ${error.message} · head remains ${head}`,
    })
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
    setCompareLeft(data.versions[0]?.versionId ?? data.version.versionId)
    setCompareRight(data.version.versionId)
    setCompareResult(null)
    setViewedVersion(null)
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
        jsonOptions({ profileId }),
      )
      applyDocumentResponse(data)
      setActiveProfileId(profileId)
      setNotice({
        kind: 'ok',
        title: 'Loaded synthetic corpus profile',
        detail: `${data.title} · ${data.version.versionId} · ${String(data.summary.counts.paragraphs)} paragraphs`,
      })
    } catch (error) {
      showError(error, 'Could not load profile')
    } finally {
      markBusy(false)
    }
  }

  async function uploadFile(file: File) {
    if (busyRef.current) return
    if (!/\.docx$/iu.test(file.name)) {
      setNotice({
        kind: 'warn',
        title: 'Choose a .docx file first',
        detail: 'The playground only accepts Word .docx packages.',
      })
      return
    }
    markBusy(true)
    setNotice(null)
    try {
      const form = new FormData()
      form.append('file', file, file.name)
      const data = await api<DocumentPayload>('/api/documents/upload', {
        method: 'POST',
        body: form,
      })
      applyDocumentResponse(data)
      setActiveProfileId(null)
      setNotice({
        kind: 'ok',
        title: 'Uploaded .docx',
        detail: `${data.title} · ${data.version.versionId}`,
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
      setActiveProfileId(null)
      setNotice({
        kind: 'ok',
        title: 'Document opened',
        detail: `${data.title} · ${data.version.versionId}`,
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
        detail: 'Edit some text or apply formatting in the document first.',
      })
      return
    }
    setSaving(true)
    markBusy(true)
    try {
      const payload: Record<string, unknown> = {
        baseVersionId: doc.version.versionId,
        operations,
      }
      const trimmedReason = reason.trim()
      if (trimmedReason) payload.reason = trimmedReason
      const data = await api<DocumentPayload>(
        documentPath(doc.documentId, '/edits'),
        jsonOptions(payload),
      )
      applyDocumentResponse(data)
      setNotice({
        kind: 'ok',
        title: 'Edit saved',
        detail: `Created version ${data.version.versionId} from ${doc.version.versionId}.`,
      })
    } catch (error) {
      const apiError = error as ApiError
      if (apiError.status === 409 && apiError.code === 'stale_base_version') {
        showConflict(apiError, doc.version.versionId)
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
      const data = await api<DocumentPayload>(
        documentPath(doc.documentId, '/restore'),
        jsonOptions({
          targetVersionId,
          reason: 'Restored from playground UI',
        }),
      )
      applyDocumentResponse(data)
      setNotice({
        kind: 'ok',
        title: 'Restored as new version',
        detail: `${targetVersionId} → ${data.version.versionId} (append-only history).`,
      })
    } catch (error) {
      showError(error, 'Restore failed')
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

  async function compareVersions() {
    const doc = activeDocRef.current
    if (!doc || busyRef.current) return
    if (!compareLeft || !compareRight) {
      setNotice({
        kind: 'warn',
        title: 'Pick two versions',
        detail: 'Choose a left and right version to compare.',
      })
      return
    }
    markBusy(true)
    setNotice(null)
    try {
      const query = `?left=${encodeURIComponent(compareLeft)}&right=${encodeURIComponent(compareRight)}`
      const data = await api<ComparePayload>(
        documentPath(doc.documentId, '/compare') + query,
      )
      setCompareResult(data)
    } catch (error) {
      showError(error, 'Compare failed')
    } finally {
      markBusy(false)
    }
  }

  async function simulateStaleEdit() {
    const doc = activeDocRef.current
    if (!doc || busyRef.current) return
    if (doc.versions.length < 2) {
      setNotice({
        kind: 'warn',
        title: 'No stale version yet',
        detail: 'Create a second version with an edit or restore first.',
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
        const record =
          typeof data === 'object' && data !== null
            ? (data as Record<string, unknown>)
            : null
        const head =
          typeof record?.headVersionId === 'string'
            ? record.headVersionId
            : doc.version.versionId
        const code =
          typeof record?.code === 'string' ? record.code : 'stale_base_version'
        const message =
          typeof record?.error === 'string'
            ? record.error
            : 'Stale base version refused.'
        setConflictBanner(`Conflict 409 ${code} — head remains ${head}`)
        setNotice({
          kind: 'error',
          title: 'Stale edit refused — HTTP 409',
          detail: `code: ${code} · ${message} · head remains ${head}`,
        })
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
            : `HTTP ${String(response.status)}`
        setNotice({
          kind: 'error',
          title: `Unexpected response — HTTP ${String(response.status)}`,
          detail,
        })
        return
      }
      const parsed = data as DocumentPayload
      applyDocumentResponse(parsed)
      setNotice({
        kind: 'warn',
        title: 'Edit was not stale',
        detail: `Version ${parsed.version.versionId} was created; later edits should now be stale.`,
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

  const pendingCount = Object.keys(pendingDrafts).length
  const pendingFormatCount = pendingFormatOps.length
  const hasPending = pendingCount > 0 || pendingFormatCount > 0
  const canSave = activeDoc !== null && hasPending && !saving && !busy
  const statusBarText =
    busy && !saving
      ? 'Working…'
      : conflictBanner
        ? conflictBanner
        : hasPending
          ? `Unsaved changes · ${String(pendingCount)} run edit${pendingCount === 1 ? '' : 's'} · ${String(pendingFormatCount)} format edit${pendingFormatCount === 1 ? '' : 's'}`
          : activeDoc
            ? `Base ${activeDoc.version.versionId} · ${String(activeDoc.versions.length)} immutable version${activeDoc.versions.length === 1 ? '' : 's'}`
            : ''

  function renderHistoryTab(doc: DocumentPayload) {
    return (
      <>
        <div className="pg-panel-intro">
          <div>
            <h3 className="pg-section-title">Append-only history</h3>
            <p className="pg-hint">
              Every save creates a new immutable version. Oldest first.
            </p>
          </div>
          <span className="pg-chip">{doc.versions.length} versions</span>
        </div>
        <label className="pg-field">
          <span>Edit reason (optional)</span>
          <input
            className="pg-input"
            type="text"
            value={reason}
            maxLength={500}
            placeholder="e.g. Tighten clause 2.1"
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <ol className="pg-timeline">
          {doc.versions.map((version, index) => {
            const isHead = version.versionId === doc.version.versionId
            return (
              <li
                key={version.versionId}
                className={isHead ? 'pg-version is-head' : 'pg-version'}
              >
                <span className="pg-version-dot" aria-hidden="true" />
                <div className="pg-version-card">
                  <div className="pg-version-head">
                    <code className="pg-version-id">{version.versionId}</code>
                    {isHead ? (
                      <span className="pg-chip pg-chip--head">HEAD</span>
                    ) : null}
                    <span className="pg-version-index">
                      v{String(index + 1)}
                    </span>
                  </div>
                  <div className="pg-version-meta">
                    <span title={version.contentHash}>
                      hash {shortHash(version.contentHash)}
                    </span>
                    <span>{version.authorName}</span>
                    <span title={version.createdAt}>
                      {formatTimestamp(version.createdAt)}
                    </span>
                  </div>
                  <div className="pg-version-parent">
                    parent {version.parentVersionId ?? '—'}
                  </div>
                  <p className="pg-version-reason">
                    {version.reason ?? 'No reason recorded'}
                  </p>
                  <div className="pg-version-actions">
                    <button
                      type="button"
                      className="pg-small-btn"
                      onClick={() => void viewVersion(version.versionId)}
                    >
                      View
                    </button>
                    <button
                      type="button"
                      className="pg-small-btn"
                      disabled={busy}
                      onClick={() => void restoreVersion(version.versionId)}
                    >
                      Restore as new version
                    </button>
                    <button
                      type="button"
                      className="pg-small-btn"
                      onClick={() => downloadVersion(version.versionId)}
                    >
                      Download
                    </button>
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
      </>
    )
  }

  function renderCompareTab(doc: DocumentPayload) {
    const result = compareResult
    return (
      <>
        <div className="pg-panel-intro">
          <div>
            <h3 className="pg-section-title">Compare versions</h3>
            <p className="pg-hint">
              Runs compareOoxmlPackages over both .docx packages.
            </p>
          </div>
        </div>
        <div className="pg-compare-row">
          <label className="pg-field">
            <span>Left</span>
            <select
              className="pg-select"
              value={compareLeft}
              onChange={(event) => setCompareLeft(event.target.value)}
            >
              {doc.versions.map((version) => (
                <option key={version.versionId} value={version.versionId}>
                  {version.versionId}
                  {version.versionId === doc.version.versionId ? ' (head)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="pg-field">
            <span>Right</span>
            <select
              className="pg-select"
              value={compareRight}
              onChange={(event) => setCompareRight(event.target.value)}
            >
              {doc.versions.map((version) => (
                <option key={version.versionId} value={version.versionId}>
                  {version.versionId}
                  {version.versionId === doc.version.versionId ? ' (head)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="button"
          className="pg-primary-btn"
          disabled={busy}
          onClick={() => void compareVersions()}
        >
          Compare
        </button>
        {!result ? (
          <p className="pg-hint">
            Choose two versions and compare their OOXML packages.
          </p>
        ) : (
          <>
            <div
              className={
                result.equivalent
                  ? 'pg-compare-banner is-equal'
                  : 'pg-compare-banner is-different'
              }
            >
              <strong>{result.equivalent ? 'Equivalent' : 'Different'}</strong>
              <span>
                {result.left.versionId} ↔ {result.right.versionId}
                {!result.equivalent && result.differences[0]
                  ? ` · ${result.differences[0].reason}${result.differences[0].partName ? ` · ${result.differences[0].partName}` : ''}`
                  : ''}
              </span>
            </div>
            {result.differences.length > 0 ? (
              <ul className="pg-diff-list">
                {result.differences.map((difference, index) => (
                  <li key={`${difference.reason}-${String(index)}`}>
                    {difference.reason}
                    {difference.partName ? ` — ${difference.partName}` : ''}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="pg-compare-counts">
              <div className="pg-compare-count">
                <h4 className="pg-section-title">
                  {result.summary.left.versionId}
                </h4>
                <CountGrid counts={result.summary.left.counts} />
              </div>
              <div className="pg-compare-count">
                <h4 className="pg-section-title">
                  {result.summary.right.versionId}
                </h4>
                <CountGrid counts={result.summary.right.counts} />
              </div>
            </div>
          </>
        )}
      </>
    )
  }

  function renderInfoTab(doc: DocumentPayload) {
    return (
      <>
        <div className="pg-panel-intro">
          <div>
            <h3 className="pg-section-title">Document info</h3>
            <p className="pg-hint">Parsed from the current OOXML package.</p>
          </div>
        </div>
        <CountGrid counts={doc.summary.counts} />
        <dl className="pg-info-list">
          <div className="pg-info-row">
            <dt>Document</dt>
            <dd>{doc.documentId}</dd>
          </div>
          <div className="pg-info-row">
            <dt>Title</dt>
            <dd>{doc.title}</dd>
          </div>
          <div className="pg-info-row">
            <dt>Head</dt>
            <dd>{doc.version.versionId}</dd>
          </div>
          <div className="pg-info-row">
            <dt>Parent</dt>
            <dd>{doc.version.parentVersionId ?? '—'}</dd>
          </div>
          <div className="pg-info-row">
            <dt>Hash</dt>
            <dd title={doc.version.contentHash}>
              {shortHash(doc.version.contentHash)}
            </dd>
          </div>
          <div className="pg-info-row">
            <dt>Author</dt>
            <dd>{doc.version.authorName}</dd>
          </div>
          <div className="pg-info-row">
            <dt>Created</dt>
            <dd>{formatTimestamp(doc.version.createdAt)}</dd>
          </div>
          <div className="pg-info-row">
            <dt>Reason</dt>
            <dd>{doc.version.reason ?? '—'}</dd>
          </div>
          <div className="pg-info-row">
            <dt>Stories</dt>
            <dd>{doc.summary.stories.length}</dd>
          </div>
        </dl>
        {doc.summary.stories.length > 0 ? (
          <div className="pg-story-list">
            {doc.summary.stories.map((story) => (
              <div key={story.partName} className="pg-story-row">
                <span className="pg-story-kind">{story.kind}</span>
                <span className="pg-story-part">{story.partName}</span>
                <span className="pg-story-meta">
                  {story.paragraphCount} ¶ · {story.textLength} chars
                </span>
              </div>
            ))}
          </div>
        ) : null}
        {doc.summary.warnings.length > 0 ? (
          <ul className="pg-warning-list">
            {doc.summary.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : null}
      </>
    )
  }

  function renderSidePanel() {
    if (!activeDoc) return undefined
    return (
      <div className="pg-sidepanel">
        <div className="pg-tabs" role="tablist" aria-label="Document panel">
          {(
            [
              ['history', 'History'],
              ['compare', 'Compare'],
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
          {panelTab === 'info' ? renderInfoTab(activeDoc) : null}
        </div>
      </div>
    )
  }

  return (
    <div className="pg-app">
      <aside
        className={sidebarCollapsed ? 'pg-sidebar is-collapsed' : 'pg-sidebar'}
        aria-label="Documents sidebar"
      >
        <div className="pg-brand">
          <span className="pg-brand-mark" aria-hidden="true">
            S
          </span>
          {!sidebarCollapsed ? (
            <span className="pg-brand-text">
              <span className="pg-brand-name">Scribo</span>
              <span className="pg-brand-sub">Editor playground</span>
            </span>
          ) : null}
          <button
            type="button"
            className="pg-sidebar-toggle"
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={
              sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'
            }
            onClick={() => setSidebarCollapsed((value) => !value)}
          >
            {sidebarCollapsed ? '›' : '‹'}
          </button>
        </div>
        {!sidebarCollapsed ? (
          <div className="pg-sidebar-scroll">
            <section aria-labelledby="pg-profiles-heading">
              <h2 id="pg-profiles-heading" className="pg-section-title">
                Open profile
              </h2>
              <div className="pg-profile-list">
                {profiles.length === 0 ? (
                  <p className="pg-hint">Loading corpus profiles…</p>
                ) : null}
                {profiles.map((profile) => (
                  <button
                    key={profile.id}
                    type="button"
                    className={
                      activeProfileId === profile.id
                        ? 'pg-profile-btn is-active'
                        : 'pg-profile-btn'
                    }
                    disabled={busy}
                    title={profile.description}
                    onClick={() => void openProfile(profile.id)}
                  >
                    <span className="pg-profile-title">{profile.title}</span>
                    <span className="pg-profile-id">{profile.id}</span>
                    <span className="pg-profile-features">
                      {profile.features.slice(0, 2).join(' · ')}
                    </span>
                  </button>
                ))}
              </div>
            </section>
            <section aria-labelledby="pg-upload-heading">
              <h2 id="pg-upload-heading" className="pg-section-title">
                Upload .docx
              </h2>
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
              <button
                type="button"
                className="pg-upload-btn"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                Upload .docx
              </button>
              <p className="pg-hint">
                Parsed with parseDocx and stored as version 1 in memory.
              </p>
            </section>
            <section aria-labelledby="pg-documents-heading">
              <h2 id="pg-documents-heading" className="pg-section-title">
                Open documents
              </h2>
              <div className="pg-doc-list">
                {documentsList.length === 0 ? (
                  <p className="pg-hint">No documents opened yet.</p>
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
                    onClick={() => void openDocument(item.documentId)}
                  >
                    <span className="pg-doc-title">{item.title}</span>
                    <span className="pg-doc-meta">
                      {item.documentId} · {item.versionCount}{' '}
                      {item.versionCount === 1 ? 'version' : 'versions'}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        ) : null}
      </aside>

      <main className="pg-main">
        {notice ? (
          <div
            className={`pg-notice pg-notice--${notice.kind}`}
            role="status"
            aria-live="polite"
          >
            <div className="pg-notice-text">
              <strong>{notice.title}</strong>
              {notice.detail ? (
                <span className="pg-notice-detail">{notice.detail}</span>
              ) : null}
            </div>
            <button
              type="button"
              className="pg-notice-close"
              aria-label="Dismiss notice"
              onClick={() => {
                setNotice(null)
                if (notice.kind === 'error') setConflictBanner(null)
              }}
            >
              ×
            </button>
          </div>
        ) : null}

        <div className="pg-editor-wrap">
          {activeDoc && editorModel ? (
            <ScriboEditor
              key={editorKey}
              model={editorModel}
              title={activeDoc.title}
              zoom={zoom}
              onZoomChange={setZoom}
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
              onSimulateStaleEdit={() => void simulateStaleEdit()}
              sidePanelOpen={sidePanelOpen}
              onToggleSidePanel={() => setSidePanelOpen((value) => !value)}
              infoOpen={sidePanelOpen && panelTab === 'info'}
              onToggleInfo={() => {
                setSidePanelOpen(true)
                setPanelTab('info')
              }}
              toolbarExtras={
                <>
                  <span
                    className="pg-version-chip"
                    title="Current base version"
                  >
                    {activeDoc.version.versionId}
                  </span>
                  <button
                    type="button"
                    className="pg-toolbar-btn"
                    aria-pressed={sidePanelOpen}
                    title={
                      sidePanelOpen ? 'Hide side panel' : 'Show side panel'
                    }
                    onClick={() => setSidePanelOpen((value) => !value)}
                  >
                    {sidePanelOpen ? 'Hide panel' : 'Show panel'}
                  </button>
                </>
              }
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
            aria-label={`Version ${viewedVersion.version.versionId} preview`}
          >
            <div className="pg-modal-head">
              <div>
                <p className="pg-eyebrow">{viewedVersion.title}</p>
                <h2 className="pg-modal-title">
                  Version {viewedVersion.version.versionId}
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
              <div className="pg-version-meta">
                <span title={viewedVersion.version.contentHash}>
                  hash {shortHash(viewedVersion.version.contentHash)}
                </span>
                <span>
                  parent {viewedVersion.version.parentVersionId ?? '—'}
                </span>
                <span>{viewedVersion.version.authorName}</span>
                <span title={viewedVersion.version.createdAt}>
                  {formatTimestamp(viewedVersion.version.createdAt)}
                </span>
              </div>
              <p className="pg-hint">
                {viewedVersion.version.reason ?? 'No reason recorded'}
              </p>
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
