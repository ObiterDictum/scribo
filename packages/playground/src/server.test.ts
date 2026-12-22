import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { DocumentModelWire } from '@scribo/contracts'
import type { DocumentVersionMeta } from '@scribo/core'
import { createSyntheticDocx } from '@scribo/ooxml'
import type {
  DocumentBlame,
  HistoryReceipt,
  Milestone,
  CombinedDraft,
  ReturnedDraftReview,
  TrackerRefusal,
  VersionComparison,
} from 'stet'

import { buildConformanceCorpusFixture } from '../../ooxml/conformance/corpus-builder'
import { conformanceCorpusManifest } from '../../ooxml/conformance/corpus-manifest'
import { createPlaygroundApp, type PlaygroundApp } from './app'
import type { DocumentSummary, RunSummary } from './model-summary'

const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

type DocumentPayload = {
  documentId: string
  title: string
  version: DocumentVersionMeta
  versions: DocumentVersionMeta[]
  summary: DocumentSummary
  model: DocumentModelWire
}

type VersionPayload = {
  documentId: string
  title: string
  version: DocumentVersionMeta
  summary: DocumentSummary
  model: DocumentModelWire
}

type ErrorPayload = {
  error: string
  code: string
  headVersionId?: string | null
  issues?: Array<{ path: string; message: string }>
  refusal?: TrackerRefusal
}

type HistoryPayload = {
  documentId: string
  latestVersionId: string | null
  rootVersionId: string | null
  isValid: boolean
  issues: TrackerRefusal[]
  versions: DocumentVersionMeta[]
  milestones: Milestone[]
}

type MilestonePayload = {
  milestone: Milestone
  milestones: Milestone[]
}

type ReceiptPayload = {
  receipt: HistoryReceipt
}

type ReceiptVerifyPayload =
  { valid: true } | { valid: false; refusal: TrackerRefusal }

type RestorePayload = DocumentPayload & {
  restore: {
    targetVersionId: string
    restoredFromVersionId: string
    previousLatestVersionId: string | null
    identical: boolean
    identicalContent: boolean
  }
}

type ProfileListPayload = {
  profiles: Array<{
    id: string
    title: string
    profile: string
    description: string
    features: string[]
    expectedBehavior: string
    sha256: string
  }>
}

type CompareResult =
  | { equivalent: true }
  | { equivalent: false; reason: string; partName?: string }

type ComparePayload = {
  documentId: string
  title: string
  left: DocumentVersionMeta
  right: DocumentVersionMeta
  equivalent: boolean
  result: CompareResult
  differences: Array<{ reason: string; partName?: string }>
  summary: {
    left: { versionId: string; counts: DocumentSummary['counts'] }
    right: { versionId: string; counts: DocumentSummary['counts'] }
  }
}

type DocumentsListPayload = {
  documents: Array<{
    documentId: string
    title: string
    versionCount: number
    headVersion: DocumentVersionMeta | null
  }>
}

function exactBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return buffer
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function localUrl(path: string): string {
  return `http://playground.local${path}`
}

async function fetchJson<T>(
  app: PlaygroundApp,
  path: string,
  init?: RequestInit,
) {
  const response = await app.fetch(new Request(localUrl(path), init))
  const body = (await response.json()) as T
  return { response, body }
}

async function postJson<T>(app: PlaygroundApp, path: string, body: unknown) {
  return fetchJson<T>(app, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function findRun(summary: DocumentSummary, runId: string): RunSummary {
  for (const paragraph of summary.paragraphs) {
    for (const run of paragraph.runs) {
      if (run.id === runId) return run
    }
  }
  throw new Error(`Expected run ${runId} in summary.`)
}

function firstNonEmptyRun(summary: DocumentSummary): RunSummary {
  for (const paragraph of summary.paragraphs) {
    for (const run of paragraph.runs) {
      if (run.text.length > 0) return run
    }
  }
  throw new Error('Expected a non-empty run in summary.')
}

function editBody(baseVersionId: string, runId: string, text: string) {
  return {
    baseVersionId,
    operations: [{ type: 'replace_run_text', runId, text }],
    reason: 'Typed editor test',
  }
}

describe('Scribo playground HTTP app', () => {
  it('serves offline-safe HTML with nosniff and reports six profiles', async () => {
    const app = await createPlaygroundApp()
    const htmlResponse = await app.fetch(new Request(localUrl('/')))
    expect(htmlResponse.status).toBe(200)
    expect(htmlResponse.headers.get('content-type')).toContain('text/html')
    expect(htmlResponse.headers.get('x-content-type-options')).toBe('nosniff')
    const html = await htmlResponse.text()
    expect(html).toContain('Scribo Playground')
    expect(html).toContain('Simulate stale edit')
    expect(html).toContain('replace_run_text')
    expect(html).not.toContain('http://')
    expect(html).not.toContain('https://')

    const health = await fetchJson<{ ok: boolean; profiles: number }>(
      app,
      '/api/health',
    )
    expect(health.response.status).toBe(200)
    expect(health.response.headers.get('x-content-type-options')).toBe(
      'nosniff',
    )
    expect(health.body).toEqual({ ok: true, profiles: 6 })

    const profiles = await fetchJson<ProfileListPayload>(app, '/api/profiles')
    expect(profiles.response.status).toBe(200)
    expect(profiles.body.profiles).toHaveLength(6)
    expect(profiles.body.profiles.map((entry) => entry.id)).toEqual(
      conformanceCorpusManifest.map((entry) => entry.id),
    )
    expect(profiles.body.profiles.map((entry) => entry.sha256)).toEqual(
      conformanceCorpusManifest.map((entry) => entry.sha256),
    )
  })

  it('serves the editor stylesheet and bundles the React client on first request', async () => {
    const app = await createPlaygroundApp()
    const htmlResponse = await app.fetch(new Request(localUrl('/')))
    const html = await htmlResponse.text()
    expect(html).toContain('/assets/editor.css')
    expect(html).toContain('/assets/app.js')
    expect(html).toContain('<div id="root"></div>')

    const css = await app.fetch(new Request(localUrl('/assets/editor.css')))
    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toContain('text/css')
    expect(css.headers.get('x-content-type-options')).toBe('nosniff')
    const cssBody = await css.text()
    expect(cssBody).toContain('--scribo-paper')
    expect(cssBody).toContain('.pg-app')

    const script = await app.fetch(new Request(localUrl('/assets/app.js')))
    expect(script.status).toBe(200)
    expect(script.headers.get('content-type')).toMatch(/javascript|ecmascript/u)
    expect(script.headers.get('x-content-type-options')).toBe('nosniff')
    const scriptBody = await script.text()
    expect(scriptBody.length).toBeGreaterThan(500)
    expect(scriptBody).toContain('Scribo')
  })

  it('returns the parsed document model alongside the legacy summary fields', async () => {
    const app = await createPlaygroundApp()
    const created = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      { profileId: 'numbered-clauses-defined-terms' },
    )
    expect(created.response.status).toBe(200)
    const model = created.body.model
    expect(model.stories.length).toBeGreaterThan(0)
    const documentStory = model.stories.find(
      (story) => story.kind === 'document',
    )
    expect(documentStory).toBeDefined()
    expect(documentStory?.paragraphs.length).toBeGreaterThan(0)
    expect(documentStory?.paragraphs[0]?.id.length).toBeGreaterThan(0)
    expect(Array.isArray(documentStory?.paragraphs[0]?.runs)).toBe(true)

    const fetched = await fetchJson<DocumentPayload>(
      app,
      `/api/documents/${created.body.documentId}`,
    )
    expect(fetched.response.status).toBe(200)
    expect(fetched.body.model.stories.length).toBe(
      created.body.model.stories.length,
    )

    const version = await fetchJson<VersionPayload>(
      app,
      `/api/documents/${created.body.documentId}/versions/${created.body.version.versionId}`,
    )
    expect(version.response.status).toBe(200)
    expect(version.body.model.stories.length).toBeGreaterThan(0)
  })

  it('loads all six synthetic legal .docx profiles and downloads them matching manifest sha256', async () => {
    const app = await createPlaygroundApp()
    for (const entry of conformanceCorpusManifest) {
      const created = await postJson<DocumentPayload>(
        app,
        '/api/documents/from-profile',
        { profileId: entry.id },
      )
      expect(created.response.status).toBe(200)
      const payload = created.body
      expect(payload.title).toBe(entry.title)
      expect(payload.documentId.length).toBeGreaterThan(0)
      expect(payload.version.parentVersionId).toBeNull()
      expect(payload.versions).toHaveLength(1)
      expect(payload.versions[0]?.versionId).toBe(payload.version.versionId)
      expect(payload.summary.counts.paragraphs).toBe(
        payload.summary.paragraphs.length,
      )
      expect(payload.summary.counts.paragraphs).toBeGreaterThan(0)
      expect(
        payload.summary.stories.some((story) => story.kind === 'document'),
      ).toBe(true)
      for (const paragraph of payload.summary.paragraphs) {
        expect(paragraph.id.length).toBeGreaterThan(0)
        expect(Array.isArray(paragraph.runs)).toBe(true)
        for (const run of paragraph.runs) {
          expect(run.id.length).toBeGreaterThan(0)
          expect(typeof run.text).toBe('string')
          expect(Array.isArray(run.emphasis)).toBe(true)
        }
      }
      if (entry.id === 'preexisting-tracked-changes') {
        expect(payload.summary.counts.trackedChanges).toBeGreaterThan(0)
      }
      if (entry.id === 'comments-and-replies') {
        expect(payload.summary.counts.comments).toBeGreaterThan(0)
      }
      if (entry.id === 'sections-notes-headers-footers') {
        expect(payload.summary.counts.footnotes).toBeGreaterThan(0)
        expect(payload.summary.counts.endnotes).toBeGreaterThan(0)
      }
      if (entry.id === 'tables-fields-bundle') {
        expect(payload.summary.counts.tables).toBeGreaterThan(0)
      }

      const download = await app.fetch(
        new Request(
          localUrl(
            `/api/documents/${payload.documentId}/versions/${payload.version.versionId}/download`,
          ),
        ),
      )
      expect(download.status).toBe(200)
      expect(download.headers.get('content-type')).toBe(DOCX_MIME)
      expect(download.headers.get('x-content-type-options')).toBe('nosniff')
      const disposition = download.headers.get('content-disposition') ?? ''
      expect(disposition).toContain('attachment; filename="')
      expect(disposition).toMatch(/filename="[\w.-]+\.docx"$/u)
      const bytes = new Uint8Array(await download.arrayBuffer())
      expect(bytes[0]).toBe(0x50)
      expect(bytes[1]).toBe(0x4b)
      expect(sha256Hex(bytes)).toBe(entry.sha256)
    }
  })

  it('saves insertions in stages, then what was typed after them', async () => {
    const app = await createPlaygroundApp()
    const created = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      { profileId: 'mixed-styles-direct-formatting' },
    )
    const paragraph = created.body.model.stories
      .find((story) => story.kind === 'document')
      ?.paragraphs.find((item) => item.runs.some((run) => run.text.length > 3))
    const run = paragraph?.runs.find((item) => item.text.length > 3)
    if (!paragraph || !run) throw new Error('Sample has no text.')
    const save = (body: Record<string, unknown>) =>
      postJson<DocumentPayload>(
        app,
        `/api/documents/${created.body.documentId}/edits`,
        { baseVersionId: created.body.version.versionId, ...body },
      )
    const footer = { type: 'insert_footer' }
    for (const body of [
      { stages: 'none', operations: [] },
      { stages: [], operations: [] },
      { stages: [[{ type: 'nonsense' }]], operations: [] },
    ]) {
      expect((await save(body)).response.status).toBe(400)
    }

    const typed = { type: 'replace_run_text', runId: run.id, text: 'Typed' }
    const saved = await save({
      stages: [[], [typed], [footer]],
      operations: [],
    })
    expect(saved.response.status).toBe(200)
    expect(
      saved.body.model.stories.some((story) => story.kind === 'footer'),
    ).toBe(true)
    expect(JSON.stringify(saved.body.model)).toContain('Typed')
  })

  it('records edits as tracked changes by their author when asked to', async () => {
    const app = await createPlaygroundApp()
    const created = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      { profileId: 'mixed-styles-direct-formatting' },
    )
    const run = created.body.model.stories
      .find((story) => story.kind === 'document')
      ?.paragraphs.flatMap((paragraph) => paragraph.runs)
      .find((item) => item.text.length > 0)
    if (!run) throw new Error('Sample has no text.')
    const save = (trackChanges: unknown) =>
      postJson<DocumentPayload>(
        app,
        `/api/documents/${created.body.documentId}/edits`,
        {
          baseVersionId: created.body.version.versionId,
          operations: [
            { type: 'replace_run_text', runId: run.id, text: 'Replaced' },
          ],
          author: { id: 'elena', name: 'Elena Vance' },
          trackChanges,
        },
      )
    expect((await save('yes')).response.status).toBe(400)
    const { changes } = (await save(true)).body.model
    expect(new Set(changes.map((change) => change.kind))).toEqual(
      new Set(['insert', 'delete']),
    )
    expect(changes.every((change) => change.author === 'Elena Vance')).toBe(
      true,
    )
  })

  it('applies typed edits, refuses stale writers, restores append-only history and compares versions', async () => {
    const app = await createPlaygroundApp()
    const created = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      { profileId: 'mixed-styles-direct-formatting' },
    )
    expect(created.response.status).toBe(200)
    const v1 = created.body.version
    const originalRun = firstNonEmptyRun(created.body.summary)

    const editedText = 'Edited paragraph text for playground verification'
    const edited = await postJson<DocumentPayload>(
      app,
      `/api/documents/${created.body.documentId}/edits`,
      editBody(v1.versionId, originalRun.id, editedText),
    )
    expect(edited.response.status).toBe(200)
    const v2 = edited.body.version
    expect(v2.versionId).not.toBe(v1.versionId)
    expect(v2.parentVersionId).toBe(v1.versionId)
    expect(v2.reason).toBe('Typed editor test')
    expect(edited.body.versions).toHaveLength(2)
    expect(edited.body.versions[0]?.contentHash).toBe(v1.contentHash)
    expect(edited.body.summary.counts.paragraphs).toBe(
      created.body.summary.counts.paragraphs,
    )
    expect(findRun(edited.body.summary, originalRun.id).text).toBe(editedText)

    const stale = await postJson<ErrorPayload>(
      app,
      `/api/documents/${created.body.documentId}/edits`,
      {
        baseVersionId: v1.versionId,
        operations: [
          {
            type: 'replace_run_text',
            runId: originalRun.id,
            text: 'Stale edit must not be stored',
          },
        ],
        reason: 'Stale attempt',
      },
    )
    expect(stale.response.status).toBe(409)
    expect(stale.body.code).toBe('stale_base_version')
    expect(stale.body.headVersionId).toBe(v2.versionId)
    expect(stale.body.error.length).toBeGreaterThan(0)

    const current = await fetchJson<DocumentPayload>(
      app,
      `/api/documents/${created.body.documentId}`,
    )
    expect(current.response.status).toBe(200)
    expect(current.body.version.versionId).toBe(v2.versionId)
    expect(current.body.versions).toHaveLength(2)
    expect(findRun(current.body.summary, originalRun.id).text).toBe(editedText)
    expect(current.body.versions[0]?.contentHash).toBe(v1.contentHash)

    const restored = await postJson<DocumentPayload>(
      app,
      `/api/documents/${created.body.documentId}/restore`,
      { targetVersionId: v1.versionId, reason: 'Restore baseline' },
    )
    expect(restored.response.status).toBe(200)
    const v3 = restored.body.version
    expect(v3.versionId).not.toBe(v1.versionId)
    expect(v3.versionId).not.toBe(v2.versionId)
    expect(v3.parentVersionId).toBe(v2.versionId)
    expect(v3.contentHash).toBe(v1.contentHash)
    expect(v3.reason).toBe('Restore baseline')
    expect(restored.body.versions.map((version) => version.versionId)).toEqual([
      v1.versionId,
      v2.versionId,
      v3.versionId,
    ])
    expect(restored.body.versions[0]?.contentHash).toBe(v1.contentHash)
    expect(restored.body.versions[1]?.contentHash).toBe(v2.contentHash)
    expect(findRun(restored.body.summary, originalRun.id).text).toBe(
      originalRun.text,
    )

    const v1Read = await fetchJson<VersionPayload>(
      app,
      `/api/documents/${created.body.documentId}/versions/${v1.versionId}`,
    )
    expect(v1Read.response.status).toBe(200)
    expect(findRun(v1Read.body.summary, originalRun.id).text).toBe(
      originalRun.text,
    )
    const v2Read = await fetchJson<VersionPayload>(
      app,
      `/api/documents/${created.body.documentId}/versions/${v2.versionId}`,
    )
    expect(v2Read.response.status).toBe(200)
    expect(findRun(v2Read.body.summary, originalRun.id).text).toBe(editedText)

    const equivalent = await fetchJson<ComparePayload>(
      app,
      `/api/documents/${created.body.documentId}/compare?left=${v1.versionId}&right=${v3.versionId}`,
    )
    expect(equivalent.response.status).toBe(200)
    expect(equivalent.body.equivalent).toBe(true)
    expect(equivalent.body.result).toEqual({ equivalent: true })
    expect(equivalent.body.differences).toEqual([])
    expect(equivalent.body.summary.left.versionId).toBe(v1.versionId)
    expect(equivalent.body.summary.right.versionId).toBe(v3.versionId)

    const different = await fetchJson<ComparePayload>(
      app,
      `/api/documents/${created.body.documentId}/compare?left=${v1.versionId}&right=${v2.versionId}`,
    )
    expect(different.response.status).toBe(200)
    expect(different.body.equivalent).toBe(false)
    expect(different.body.differences.length).toBeGreaterThan(0)
    expect(different.body.differences[0]?.partName).toBe('word/document.xml')
    if (!different.body.result.equivalent) {
      expect(different.body.result.reason.length).toBeGreaterThan(0)
      expect(different.body.result.partName).toBe('word/document.xml')
    }
  })

  it('uploads valid .docx bytes via raw and multipart requests and rejects invalid bytes', async () => {
    const app = await createPlaygroundApp()
    const fixtureBytes = await buildConformanceCorpusFixture(
      'comments-and-replies',
    )

    const rawResponse = await app.fetch(
      new Request(localUrl('/api/documents/upload'), {
        method: 'POST',
        headers: { 'X-Filename': 'Synthetic Upload.docx' },
        body: exactBuffer(fixtureBytes),
      }),
    )
    expect(rawResponse.status).toBe(200)
    const raw = (await rawResponse.json()) as DocumentPayload
    expect(raw.title).toBe('Synthetic Upload')
    expect(raw.version.parentVersionId).toBeNull()
    expect(raw.summary.counts.comments).toBeGreaterThan(0)
    const rawDownload = await app.fetch(
      new Request(
        localUrl(
          `/api/documents/${raw.documentId}/versions/${raw.version.versionId}/download`,
        ),
      ),
    )
    expect(rawDownload.status).toBe(200)
    expect(rawDownload.headers.get('content-disposition')).toBe(
      'attachment; filename="Synthetic-Upload.docx"',
    )

    const form = new FormData()
    form.append(
      'file',
      new File([exactBuffer(fixtureBytes)], 'Browser Upload.docx', {
        type: DOCX_MIME,
      }),
    )
    const multipartResponse = await app.fetch(
      new Request(localUrl('/api/documents/upload'), {
        method: 'POST',
        body: form,
      }),
    )
    expect(multipartResponse.status).toBe(200)
    const multipart = (await multipartResponse.json()) as DocumentPayload
    expect(multipart.title).toBe('Browser Upload')
    expect(multipart.documentId).not.toBe(raw.documentId)
    expect(multipart.summary.counts.paragraphs).toBeGreaterThan(0)

    const invalidResponse = await app.fetch(
      new Request(localUrl('/api/documents/upload'), {
        method: 'POST',
        headers: { 'X-Filename': 'broken.docx' },
        body: exactBuffer(new Uint8Array([1, 2, 3, 4, 5])),
      }),
    )
    expect(invalidResponse.status).toBe(400)
    const invalid = (await invalidResponse.json()) as ErrorPayload
    expect(invalid.code).toBe('invalid_docx')

    const list = await fetchJson<DocumentsListPayload>(app, '/api/documents')
    expect(list.response.status).toBe(200)
    expect(list.body.documents).toHaveLength(2)
    expect(list.body.documents.map((entry) => entry.title)).toEqual([
      'Synthetic Upload',
      'Browser Upload',
    ])
    for (const entry of list.body.documents) {
      expect(entry.versionCount).toBe(1)
      expect(entry.headVersion?.parentVersionId).toBeNull()
    }
  })

  it('returns 400 for invalid edits and 404 for missing documents or versions', async () => {
    const app = await createPlaygroundApp()

    const missingDoc = await fetchJson<ErrorPayload>(
      app,
      '/api/documents/missing',
    )
    expect(missingDoc.response.status).toBe(404)
    expect(missingDoc.body.code).toBe('document_not_found')
    const missingDocVersion = await fetchJson<ErrorPayload>(
      app,
      '/api/documents/missing/versions/ver_1',
    )
    expect(missingDocVersion.response.status).toBe(404)
    expect(missingDocVersion.body.code).toBe('document_not_found')
    const missingDocEdit = await postJson<ErrorPayload>(
      app,
      '/api/documents/missing/edits',
      editBody('ver_1', 'run_1', 'x'),
    )
    expect(missingDocEdit.response.status).toBe(404)
    expect(missingDocEdit.body.code).toBe('document_not_found')
    const missingDocRestore = await postJson<ErrorPayload>(
      app,
      '/api/documents/missing/restore',
      { targetVersionId: 'ver_1' },
    )
    expect(missingDocRestore.response.status).toBe(404)
    const missingDocCompare = await fetchJson<ErrorPayload>(
      app,
      '/api/documents/missing/compare?left=ver_1&right=ver_2',
    )
    expect(missingDocCompare.response.status).toBe(404)

    const created = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      { profileId: 'numbered-clauses-defined-terms' },
    )
    const documentId = created.body.documentId
    const v1 = created.body.version
    const run = firstNonEmptyRun(created.body.summary)

    const missingVersion = await fetchJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/versions/missing`,
    )
    expect(missingVersion.response.status).toBe(404)
    expect(missingVersion.body.code).toBe('version_not_found')

    const emptyOps = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      { baseVersionId: v1.versionId, operations: [] },
    )
    expect(emptyOps.response.status).toBe(400)
    expect(emptyOps.body.code).toBe('invalid_edit_request')
    expect((emptyOps.body.issues ?? []).length).toBeGreaterThan(0)

    const invalidRunOp = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      {
        baseVersionId: v1.versionId,
        operations: [{ type: 'replace_run_text', runId: '', text: 'x' }],
      },
    )
    expect(invalidRunOp.response.status).toBe(400)
    expect(invalidRunOp.body.code).toBe('invalid_edit_request')

    const missingBaseVersion = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      {
        operations: [{ type: 'replace_run_text', runId: run.id, text: 'x' }],
      },
    )
    expect(missingBaseVersion.response.status).toBe(400)
    expect(missingBaseVersion.body.code).toBe('invalid_edit_request')

    const unknownBaseVersion = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      editBody('ver_missing', run.id, 'x'),
    )
    expect(unknownBaseVersion.response.status).toBe(404)
    expect(unknownBaseVersion.body.code).toBe('version_not_found')

    const unknownRestoreTarget = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/restore`,
      { targetVersionId: 'ver_missing' },
    )
    expect(unknownRestoreTarget.response.status).toBe(404)
    expect(unknownRestoreTarget.body.code).toBe('version_not_found')

    const missingCompareQuery = await fetchJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/compare`,
    )
    expect(missingCompareQuery.response.status).toBe(400)
    expect(missingCompareQuery.body.code).toBe('invalid_compare_request')

    const unknownCompareVersion = await fetchJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/compare?left=ver_missing&right=${v1.versionId}`,
    )
    expect(unknownCompareVersion.response.status).toBe(404)
    expect(unknownCompareVersion.body.code).toBe('version_not_found')

    const invalidJsonResponse = await app.fetch(
      new Request(localUrl('/api/documents/from-profile'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{',
      }),
    )
    expect(invalidJsonResponse.status).toBe(400)
    const invalidJson = (await invalidJsonResponse.json()) as ErrorPayload
    expect(invalidJson.code).toBe('invalid_json')

    const unknownRoute = await fetchJson<ErrorPayload>(app, '/api/nope')
    expect(unknownRoute.response.status).toBe(404)
    expect(unknownRoute.body.code).toBe('not_found')
  })

  it('exposes tracked history, semantic compare, and blame with restore provenance', async () => {
    const app = await createPlaygroundApp()
    const bytes = await createSyntheticDocx([
      { text: 'Alpha beta gamma.', paraId: 'AAAAAAAA' },
      { text: 'Stable paragraph.', paraId: 'BBBBBBBB' },
    ])
    const uploadResponse = await app.fetch(
      new Request(localUrl('/api/documents/upload'), {
        method: 'POST',
        headers: { 'X-Filename': 'History Panel.docx' },
        body: exactBuffer(bytes),
      }),
    )
    expect(uploadResponse.status).toBe(200)
    const created = (await uploadResponse.json()) as DocumentPayload
    const documentId = created.documentId
    const v1 = created.version
    const run = firstNonEmptyRun(created.summary)

    const edited = await postJson<DocumentPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      editBody(v1.versionId, run.id, 'Alpha beta delta.'),
    )
    expect(edited.response.status).toBe(200)
    const v2 = edited.body.version
    expect(v2.parentVersionId).toBe(v1.versionId)

    const comparison = await fetchJson<VersionComparison>(
      app,
      `/api/documents/${documentId}/semantic-compare?from=${v1.versionId}&to=${v2.versionId}`,
    )
    expect(comparison.response.status).toBe(200)
    expect(comparison.body.equal).toBe(false)
    const modified = comparison.body.paragraphs.find(
      (paragraph) => paragraph.kind === 'modified',
    )
    expect(modified).toMatchObject({
      kind: 'modified',
      fromText: 'Alpha beta gamma.',
      toText: 'Alpha beta delta.',
      alignment: 'source_para_id',
    })
    expect(modified?.deltas).toEqual([
      { kind: 'unchanged', text: 'Alpha beta ' },
      { kind: 'removed', text: 'gamma' },
      { kind: 'added', text: 'delta' },
      { kind: 'unchanged', text: '.' },
    ])

    const blame = await fetchJson<DocumentBlame>(
      app,
      `/api/documents/${documentId}/blame?versionId=${v2.versionId}`,
    )
    expect(blame.response.status).toBe(200)
    expect(blame.body.latestVersionId).toBe(v2.versionId)
    const editedParagraph = blame.body.paragraphs.find(
      (paragraph) => paragraph.text === 'Alpha beta delta.',
    )
    expect(editedParagraph).toMatchObject({
      resolved: true,
      versionId: v2.versionId,
      changeSource: 'version_save',
    })
    const untouchedParagraph = blame.body.paragraphs.find(
      (paragraph) => paragraph.text === 'Stable paragraph.',
    )
    expect(untouchedParagraph).toMatchObject({
      resolved: true,
      versionId: v1.versionId,
      changeSource: 'initial_version',
    })

    const restored = await postJson<RestorePayload>(
      app,
      `/api/documents/${documentId}/restore`,
      {
        targetVersionId: v1.versionId,
        expectedBaseVersionId: v2.versionId,
        reason: 'Restore baseline',
      },
    )
    expect(restored.response.status).toBe(200)
    const v3 = restored.body.version
    expect(v3.parentVersionId).toBe(v2.versionId)
    expect(v3.restoredFromVersionId).toBe(v1.versionId)
    expect(restored.body.restore).toEqual({
      targetVersionId: v1.versionId,
      restoredFromVersionId: v1.versionId,
      previousLatestVersionId: v2.versionId,
      identical: false,
      identicalContent: false,
    })

    const history = await fetchJson<HistoryPayload>(
      app,
      `/api/documents/${documentId}/history`,
    )
    expect(history.response.status).toBe(200)
    expect(history.body).toMatchObject({
      documentId,
      latestVersionId: v3.versionId,
      rootVersionId: v1.versionId,
      isValid: true,
      issues: [],
    })
    expect(history.body.versions.map((version) => version.versionId)).toEqual([
      v1.versionId,
      v2.versionId,
      v3.versionId,
    ])
    expect(history.body.versions[0]?.parentVersionId).toBeNull()
    expect(history.body.versions[1]?.parentVersionId).toBe(v1.versionId)
    expect(history.body.versions[2]?.parentVersionId).toBe(v2.versionId)
    expect(history.body.versions[2]?.restoredFromVersionId).toBe(v1.versionId)

    const equal = await fetchJson<VersionComparison>(
      app,
      `/api/documents/${documentId}/semantic-compare?from=${v1.versionId}&to=${v3.versionId}`,
    )
    expect(equal.response.status).toBe(200)
    expect(equal.body.equal).toBe(true)
    expect(equal.body.refusals).toEqual([])

    const latestBlame = await fetchJson<DocumentBlame>(
      app,
      `/api/documents/${documentId}/blame`,
    )
    expect(latestBlame.response.status).toBe(200)
    expect(latestBlame.body.latestVersionId).toBe(v3.versionId)
  })

  it('refuses stale restores and invalid history requests without appending versions', async () => {
    const app = await createPlaygroundApp()
    const created = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      { profileId: 'numbered-clauses-defined-terms' },
    )
    expect(created.response.status).toBe(200)
    const documentId = created.body.documentId
    const v1 = created.body.version
    const run = firstNonEmptyRun(created.body.summary)
    const edited = await postJson<DocumentPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      editBody(v1.versionId, run.id, 'Amended heading for restore checks'),
    )
    expect(edited.response.status).toBe(200)
    const v2 = edited.body.version

    const stale = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/restore`,
      {
        targetVersionId: v1.versionId,
        expectedBaseVersionId: v1.versionId,
        reason: 'Stale restore attempt',
      },
    )
    expect(stale.response.status).toBe(409)
    expect(stale.body.code).toBe('stale_base_version')
    expect(stale.body.error.length).toBeGreaterThan(0)
    expect(stale.body.refusal).toMatchObject({ code: 'stale_base_version' })

    const afterStale = await fetchJson<HistoryPayload>(
      app,
      `/api/documents/${documentId}/history`,
    )
    expect(afterStale.response.status).toBe(200)
    expect(afterStale.body.latestVersionId).toBe(v2.versionId)
    expect(afterStale.body.versions).toHaveLength(2)

    const invalidExpectedBase = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/restore`,
      { targetVersionId: v1.versionId, expectedBaseVersionId: 42 },
    )
    expect(invalidExpectedBase.response.status).toBe(400)
    expect(invalidExpectedBase.body.code).toBe('invalid_restore_request')

    const missingCompareParams = await fetchJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/semantic-compare?to=${v2.versionId}`,
    )
    expect(missingCompareParams.response.status).toBe(400)
    expect(missingCompareParams.body.code).toBe('invalid_compare_request')

    const missingCompareBoth = await fetchJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/semantic-compare`,
    )
    expect(missingCompareBoth.response.status).toBe(400)
    expect(missingCompareBoth.body.code).toBe('invalid_compare_request')

    const unknownCompareVersion = await fetchJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/semantic-compare?from=${v1.versionId}&to=ver_missing`,
    )
    expect(unknownCompareVersion.response.status).toBe(404)
    expect(unknownCompareVersion.body.code).toBe('version_not_found')
    expect(unknownCompareVersion.body.refusal).toMatchObject({
      code: 'version_not_found',
    })

    const unknownBlameVersion = await fetchJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/blame?versionId=ver_missing`,
    )
    expect(unknownBlameVersion.response.status).toBe(404)
    expect(unknownBlameVersion.body.code).toBe('version_not_found')

    for (const path of [
      '/api/documents/missing/history',
      '/api/documents/missing/semantic-compare?from=ver_1&to=ver_2',
      '/api/documents/missing/blame',
    ]) {
      const missing = await fetchJson<ErrorPayload>(app, path)
      expect(missing.response.status).toBe(404)
      expect(missing.body.code).toBe('document_not_found')
    }
  })

  it('records the acting author on versions and attributes blame to each author', async () => {
    const app = await createPlaygroundApp()
    const bytes = await createSyntheticDocx([
      { text: 'Alpha beta gamma.', paraId: 'AAAAAAAA' },
      { text: 'Stable paragraph.', paraId: 'BBBBBBBB' },
    ])
    const uploadResponse = await app.fetch(
      new Request(localUrl('/api/documents/upload'), {
        method: 'POST',
        headers: { 'X-Filename': 'Author Picker.docx' },
        body: exactBuffer(bytes),
      }),
    )
    expect(uploadResponse.status).toBe(200)
    const created = (await uploadResponse.json()) as DocumentPayload
    const documentId = created.documentId
    const v1 = created.version
    expect(v1.authorName).toBe('Local user')
    const firstRun = firstNonEmptyRun(created.summary)
    const secondParagraph = created.summary.paragraphs.find(
      (paragraph) => paragraph.text === 'Stable paragraph.',
    )
    const secondRun = secondParagraph?.runs.find((run) => run.text.length > 0)
    expect(secondRun).toBeDefined()

    const elena = { id: 'u-elena', name: 'Elena Vance' }
    const marcus = { id: 'u-marcus', name: 'Marcus Reid' }

    const firstEdit = await postJson<DocumentPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      {
        ...editBody(v1.versionId, firstRun.id, 'Alpha beta delta.'),
        author: elena,
      },
    )
    expect(firstEdit.response.status).toBe(200)
    const v2 = firstEdit.body.version
    expect(v2.authorId).toBe(elena.id)
    expect(v2.authorName).toBe(elena.name)

    const secondEdit = await postJson<DocumentPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      {
        ...editBody(
          v2.versionId,
          secondRun?.id ?? '',
          'Stable paragraph updated.',
        ),
        author: marcus,
      },
    )
    expect(secondEdit.response.status).toBe(200)
    const v3 = secondEdit.body.version
    expect(v3.authorId).toBe(marcus.id)
    expect(v3.authorName).toBe(marcus.name)

    const history = await fetchJson<HistoryPayload>(
      app,
      `/api/documents/${documentId}/history`,
    )
    expect(history.response.status).toBe(200)
    expect(history.body.versions.map((version) => version.authorName)).toEqual([
      'Local user',
      'Elena Vance',
      'Marcus Reid',
    ])

    const blame = await fetchJson<DocumentBlame>(
      app,
      `/api/documents/${documentId}/blame?versionId=${v3.versionId}`,
    )
    expect(blame.response.status).toBe(200)
    expect(
      blame.body.paragraphs.find(
        (paragraph) => paragraph.text === 'Alpha beta delta.',
      ),
    ).toMatchObject({
      resolved: true,
      authorId: elena.id,
      authorName: elena.name,
      versionId: v2.versionId,
    })
    expect(
      blame.body.paragraphs.find(
        (paragraph) => paragraph.text === 'Stable paragraph updated.',
      ),
    ).toMatchObject({
      resolved: true,
      authorId: marcus.id,
      authorName: marcus.name,
      versionId: v3.versionId,
    })

    const priya = { id: 'u-priya', name: 'Priya Nair' }
    const restored = await postJson<RestorePayload>(
      app,
      `/api/documents/${documentId}/restore`,
      {
        targetVersionId: v1.versionId,
        expectedBaseVersionId: v3.versionId,
        reason: 'Restore baseline',
        author: priya,
      },
    )
    expect(restored.response.status).toBe(200)
    expect(restored.body.version.authorId).toBe(priya.id)
    expect(restored.body.version.authorName).toBe(priya.name)

    const profile = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      {
        profileId: 'numbered-clauses-defined-terms',
        author: { id: 'u-smith', name: 'A. Smith' },
      },
    )
    expect(profile.response.status).toBe(200)
    expect(profile.body.version.authorName).toBe('A. Smith')

    const form = new FormData()
    form.append(
      'file',
      new File([exactBuffer(bytes)], 'Multipart Author.docx', {
        type: DOCX_MIME,
      }),
    )
    form.append('authorId', 'u-priya')
    form.append('authorName', 'Priya Nair')
    const multipartResponse = await app.fetch(
      new Request(localUrl('/api/documents/upload'), {
        method: 'POST',
        body: form,
      }),
    )
    expect(multipartResponse.status).toBe(200)
    const multipart = (await multipartResponse.json()) as DocumentPayload
    expect(multipart.version.authorId).toBe('u-priya')
    expect(multipart.version.authorName).toBe('Priya Nair')

    const longName = 'x'.repeat(101)
    const invalidProfile = await postJson<ErrorPayload>(
      app,
      '/api/documents/from-profile',
      {
        profileId: 'numbered-clauses-defined-terms',
        author: { id: '', name: 'Elena Vance' },
      },
    )
    expect(invalidProfile.response.status).toBe(400)
    expect(invalidProfile.body.code).toBe('invalid_author')

    const invalidEdit = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      {
        ...editBody(v1.versionId, firstRun.id, 'x'),
        author: { id: 'u-elena', name: longName },
      },
    )
    expect(invalidEdit.response.status).toBe(400)
    expect(invalidEdit.body.code).toBe('invalid_author')

    const invalidRestore = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/restore`,
      {
        targetVersionId: v1.versionId,
        author: 'u-elena',
      },
    )
    expect(invalidRestore.response.status).toBe(400)
    expect(invalidRestore.body.code).toBe('invalid_author')

    const missingNameForm = new FormData()
    missingNameForm.append(
      'file',
      new File([exactBuffer(bytes)], 'Missing Author.docx', {
        type: DOCX_MIME,
      }),
    )
    missingNameForm.append('authorId', 'u-priya')
    const invalidUpload = await app.fetch(
      new Request(localUrl('/api/documents/upload'), {
        method: 'POST',
        body: missingNameForm,
      }),
    )
    expect(invalidUpload.status).toBe(400)
    const invalidUploadBody = (await invalidUpload.json()) as ErrorPayload
    expect(invalidUploadBody.code).toBe('invalid_author')
  })

  it('records milestones, refuses conflicts and invalid input, and locks the document on a final milestone', async () => {
    const app = await createPlaygroundApp()
    const created = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      { profileId: 'numbered-clauses-defined-terms' },
    )
    expect(created.response.status).toBe(200)
    const documentId = created.body.documentId
    const v1 = created.body.version
    const run = firstNonEmptyRun(created.body.summary)

    const elena = { id: 'u-elena', name: 'Elena Vance' }
    const added = await postJson<MilestonePayload>(
      app,
      `/api/documents/${documentId}/milestones`,
      { label: 'Sent to counterparty', author: elena },
    )
    expect(added.response.status).toBe(200)
    expect(added.body.milestone.versionId).toBe(v1.versionId)
    expect(added.body.milestone.label).toBe('Sent to counterparty')
    expect(added.body.milestone.final).toBe(false)
    expect(added.body.milestone.authorId).toBe(elena.id)
    expect(added.body.milestone.authorName).toBe(elena.name)
    expect(added.body.milestone.receipt.versionId).toBe(v1.versionId)
    expect(added.body.milestones).toHaveLength(1)

    const edited = await postJson<DocumentPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      editBody(v1.versionId, run.id, 'Amended text before milestones'),
    )
    expect(edited.response.status).toBe(200)
    const v2 = edited.body.version

    const explicit = await postJson<MilestonePayload>(
      app,
      `/api/documents/${documentId}/milestones`,
      {
        versionId: v1.versionId,
        label: 'Baseline snapshot',
        note: 'Saved for reference',
      },
    )
    expect(explicit.response.status).toBe(200)
    expect(explicit.body.milestone.versionId).toBe(v1.versionId)
    expect(explicit.body.milestone.note).toBe('Saved for reference')
    expect(explicit.body.milestone.authorId).toBe('local-user')
    expect(explicit.body.milestone.authorName).toBe('Local user')
    expect(explicit.body.milestones).toHaveLength(2)

    const conflict = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/milestones`,
      { label: '  sent to counterparty ' },
    )
    expect(conflict.response.status).toBe(409)
    expect(conflict.body.code).toBe('milestone_conflict')
    expect(conflict.body.refusal).toMatchObject({ code: 'milestone_conflict' })

    const invalidLabel = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/milestones`,
      { label: '   ' },
    )
    expect(invalidLabel.response.status).toBe(400)
    expect(invalidLabel.body.code).toBe('invalid_milestone')
    expect(invalidLabel.body.refusal).toMatchObject({
      code: 'invalid_milestone',
    })

    const invalidFinalTarget = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/milestones`,
      { versionId: v1.versionId, label: 'Too early final', final: true },
    )
    expect(invalidFinalTarget.response.status).toBe(400)
    expect(invalidFinalTarget.body.code).toBe('invalid_milestone')

    const finalAdded = await postJson<MilestonePayload>(
      app,
      `/api/documents/${documentId}/milestones`,
      { label: 'Executed copy', final: true },
    )
    expect(finalAdded.response.status).toBe(200)
    expect(finalAdded.body.milestone.versionId).toBe(v2.versionId)
    expect(finalAdded.body.milestone.final).toBe(true)
    expect(finalAdded.body.milestones).toHaveLength(3)

    const secondFinal = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/milestones`,
      { label: 'Second final', final: true },
    )
    expect(secondFinal.response.status).toBe(409)
    expect(secondFinal.body.code).toBe('document_final')

    const refusedEdit = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      editBody(v2.versionId, run.id, 'Must not be saved after final'),
    )
    expect(refusedEdit.response.status).toBe(409)
    expect(refusedEdit.body.code).toBe('document_final')
    expect(refusedEdit.body.refusal).toMatchObject({ code: 'document_final' })

    const refusedRestore = await postJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/restore`,
      {
        targetVersionId: v1.versionId,
        expectedBaseVersionId: v2.versionId,
        reason: 'Restore after final',
      },
    )
    expect(refusedRestore.response.status).toBe(409)
    expect(refusedRestore.body.code).toBe('document_final')
    expect(refusedRestore.body.refusal).toMatchObject({
      code: 'document_final',
    })

    const history = await fetchJson<HistoryPayload>(
      app,
      `/api/documents/${documentId}/history`,
    )
    expect(history.response.status).toBe(200)
    expect(history.body.latestVersionId).toBe(v2.versionId)
    expect(history.body.versions).toHaveLength(2)
    expect(history.body.isValid).toBe(true)
    expect(history.body.milestones.map((milestone) => milestone.label)).toEqual(
      ['Sent to counterparty', 'Baseline snapshot', 'Executed copy'],
    )
    expect(
      history.body.milestones.map((milestone) => milestone.versionId),
    ).toEqual([v1.versionId, v1.versionId, v2.versionId])
    expect(history.body.milestones[2]?.final).toBe(true)
  })

  it('issues history receipts and verifies them before and after later saves', async () => {
    const app = await createPlaygroundApp()
    const created = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      { profileId: 'numbered-clauses-defined-terms' },
    )
    expect(created.response.status).toBe(200)
    const documentId = created.body.documentId
    const v1 = created.body.version
    const run = firstNonEmptyRun(created.body.summary)

    const issued = await fetchJson<ReceiptPayload>(
      app,
      `/api/documents/${documentId}/receipt`,
    )
    expect(issued.response.status).toBe(200)
    const receipt = issued.body.receipt
    expect(receipt.version).toBe(1)
    expect(receipt.documentId).toBe(documentId)
    expect(receipt.versionId).toBe(v1.versionId)
    expect(receipt.versionCount).toBe(1)
    expect(receipt.contentHash).toBe(v1.contentHash)
    expect(receipt.historyDigest).toMatch(/^[0-9a-f]{64}$/u)
    expect(Number.isNaN(Date.parse(receipt.issuedAt))).toBe(false)

    const verified = await postJson<ReceiptVerifyPayload>(
      app,
      `/api/documents/${documentId}/receipt/verify`,
      { receipt },
    )
    expect(verified.response.status).toBe(200)
    expect(verified.body).toEqual({ valid: true })

    const edited = await postJson<DocumentPayload>(
      app,
      `/api/documents/${documentId}/edits`,
      editBody(v1.versionId, run.id, 'Later version after receipt'),
    )
    expect(edited.response.status).toBe(200)
    const v2 = edited.body.version

    const verifiedAfterSave = await postJson<ReceiptVerifyPayload>(
      app,
      `/api/documents/${documentId}/receipt/verify`,
      { receipt },
    )
    expect(verifiedAfterSave.response.status).toBe(200)
    expect(verifiedAfterSave.body).toEqual({ valid: true })

    const latest = await fetchJson<ReceiptPayload>(
      app,
      `/api/documents/${documentId}/receipt`,
    )
    expect(latest.response.status).toBe(200)
    expect(latest.body.receipt.versionId).toBe(v2.versionId)
    expect(latest.body.receipt.versionCount).toBe(2)
    const verifiedLatest = await postJson<ReceiptVerifyPayload>(
      app,
      `/api/documents/${documentId}/receipt/verify`,
      { receipt: latest.body.receipt },
    )
    expect(verifiedLatest.response.status).toBe(200)
    expect(verifiedLatest.body).toEqual({ valid: true })

    const earlier = await fetchJson<ReceiptPayload>(
      app,
      `/api/documents/${documentId}/receipt?versionId=${v1.versionId}`,
    )
    expect(earlier.response.status).toBe(200)
    expect(earlier.body.receipt.versionId).toBe(v1.versionId)
    expect(earlier.body.receipt.historyDigest).toBe(receipt.historyDigest)

    const otherDocument = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      { profileId: 'numbered-clauses-defined-terms' },
    )
    const wrongDocument = await postJson<ReceiptVerifyPayload>(
      app,
      `/api/documents/${otherDocument.body.documentId}/receipt/verify`,
      { receipt },
    )
    expect(wrongDocument.response.status).toBe(200)
    expect(wrongDocument.body.valid).toBe(false)
    if (!wrongDocument.body.valid) {
      expect(wrongDocument.body.refusal.code).toBe('document_not_found')
    }

    const malformed = await postJson<ReceiptVerifyPayload>(
      app,
      `/api/documents/${documentId}/receipt/verify`,
      { receipt: { version: 1, documentId } },
    )
    expect(malformed.response.status).toBe(200)
    expect(malformed.body.valid).toBe(false)
    if (!malformed.body.valid) {
      expect(malformed.body.refusal.code).toBe('invalid_receipt')
    }

    const missingVersion = await fetchJson<ErrorPayload>(
      app,
      `/api/documents/${documentId}/receipt?versionId=ver_missing`,
    )
    expect(missingVersion.response.status).toBe(404)
    expect(missingVersion.body.code).toBe('version_not_found')

    const malformedBodyResponse = await app.fetch(
      new Request(localUrl(`/api/documents/${documentId}/receipt/verify`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{',
      }),
    )
    expect(malformedBodyResponse.status).toBe(400)
    const malformedBody = (await malformedBodyResponse.json()) as ErrorPayload
    expect(malformedBody.code).toBe('invalid_json')
  })

  it('reviews a returned draft and saves it onto the version it came from', async () => {
    const app = await createPlaygroundApp()
    const send = (
      path: string,
      bytes: Uint8Array<ArrayBuffer>,
      fields: Record<string, string> = {},
    ) => {
      const form = new FormData()
      form.append('file', new File([bytes], 'Their markup.docx'))
      for (const [name, value] of Object.entries(fields)) {
        form.append(name, value)
      }
      return app.fetch(
        new Request(localUrl(path), { method: 'POST', body: form }),
      )
    }
    const docx = async (...paragraphs: string[]) =>
      new Uint8Array(await createSyntheticDocx(paragraphs))
    const terms = 'The term is two years from signature.'
    const sent = await docx('The fee is ten pounds per month.', terms)
    const returned = await docx('The fee is nine pounds per month.', terms)

    const uploaded = (await (
      await send('/api/documents/upload', sent)
    ).json()) as DocumentPayload
    const path = `/api/documents/${uploaded.documentId}/returned-draft`

    const response = await send(path, returned)
    expect(response.status).toBe(200)
    const { review } = (await response.json()) as {
      review: ReturnedDraftReview
    }
    expect(review.base.versionId).toBe(uploaded.version.versionId)
    expect(review.complete).toBe(true)
    expect(review.untrackedChanges.map((change) => change.toText)).toEqual([
      'The fee is nine pounds per month.',
    ])

    const history = await fetchJson<HistoryPayload>(
      app,
      `/api/documents/${uploaded.documentId}/history`,
    )
    expect(history.body.versions).toHaveLength(1)

    expect((await send(`${path}/save`, returned)).status).toBe(400)
    const base = { baseVersionId: uploaded.version.versionId }
    const saveResponse = await send(`${path}/save`, returned, {
      ...base,
      authorId: 'u-priya',
      authorName: 'Priya Nair',
    })
    expect(saveResponse.status).toBe(200)
    const saved = (await saveResponse.json()) as DocumentPayload
    expect(saved.versions).toHaveLength(2)
    expect(saved.version.reason).toBe('Returned draft: Their markup')
    expect(saved.version.authorName).toBe('Priya Nair')

    const stale = await send(`${path}/save`, returned, base)
    expect(stale.status).toBe(409)
    expect(((await stale.json()) as ErrorPayload).code).toBe(
      'stale_base_version',
    )
    const unknownBase = await send(path, returned, { baseVersionId: 'nope' })
    expect(unknownBase.status).toBe(404)
    const notWord = await send(path, new Uint8Array([1, 2, 3]))
    expect(notWord.status).toBe(400)
    expect(
      (await send('/api/documents/doc_9999/returned-draft', returned)).status,
    ).toBe(404)
  })

  it('combines a returned draft with versions saved since', async () => {
    const app = await createPlaygroundApp()
    const send = (
      path: string,
      bytes: Uint8Array<ArrayBuffer>,
      fields: Record<string, string> = {},
    ) => {
      const form = new FormData()
      form.append('file', new File([bytes], 'Their markup.docx'))
      for (const [name, value] of Object.entries(fields)) {
        form.append(name, value)
      }
      return app.fetch(
        new Request(localUrl(path), { method: 'POST', body: form }),
      )
    }
    const docx = async (...paragraphs: string[]) =>
      new Uint8Array(await createSyntheticDocx(paragraphs))
    const fee = 'The fee is ten pounds per month.'
    const term = 'The term is two years from signature.'
    const sent = (await (
      await send('/api/documents/upload', await docx(fee, term))
    ).json()) as DocumentPayload
    const path = `/api/documents/${sent.documentId}/returned-draft`
    const base = { baseVersionId: sent.version.versionId }
    const ours = (await (
      await send(
        `${path}/save`,
        await docx(
          fee.replace('ten', 'twelve'),
          term.replace('signature', 'completion'),
        ),
        base,
      )
    ).json()) as DocumentPayload
    const theirs = await docx(
      fee.replace('ten', 'nine'),
      term.replace('two', 'three'),
    )

    const response = await send(`${path}/combine`, theirs, base)
    expect(response.status).toBe(200)
    const { combined } = (await response.json()) as {
      combined: Omit<CombinedDraft, 'bytes'>
    }
    expect(combined).not.toHaveProperty('bytes')
    expect(combined.undecided).toBe(1)
    expect(combined.items.map(({ choice }) => choice)).toEqual([
      null,
      'combined',
    ])

    const save = (choices: unknown, currentVersionId: string) =>
      send(`${path}/combine/save`, theirs, {
        ...base,
        currentVersionId,
        choices: JSON.stringify(choices),
      })
    const latest = ours.version.versionId
    const undecided = await save({}, latest)
    expect(undecided.status).toBe(409)
    expect(((await undecided.json()) as ErrorPayload).code).toBe(
      'undecided_changes',
    )
    expect((await save({ x: 'both' }, latest)).status).toBe(400)
    const choices = { [combined.items[0]!.id]: 'draft' }
    expect((await save(choices, sent.version.versionId)).status).toBe(409)

    const done = await save(choices, latest)
    expect(done.status).toBe(200)
    const saved = (await done.json()) as DocumentPayload
    expect(saved.versions).toHaveLength(3)
    expect(saved.version.reason).toBe('Combined with Their markup')
    const words = JSON.stringify(saved.model)
    expect(words).toContain('nine')
    expect(words).toContain('The term is three years from completion.')
  })

  it('names a blank document from its first line and saves hundreds of new paragraphs at once', async () => {
    const app = await createPlaygroundApp()
    const blank = await postJson<DocumentPayload>(
      app,
      '/api/documents/blank',
      {},
    )
    expect(blank.response.status).toBe(200)
    expect(blank.body.title).toBe('Untitled document')
    const paragraphId = blank.body.model.stories.find(
      (story) => story.kind === 'document',
    )?.paragraphs[0]?.id
    const saved = await postJson<DocumentPayload>(
      app,
      `/api/documents/${blank.body.documentId}/edits`,
      {
        baseVersionId: blank.body.version.versionId,
        operations: Array.from({ length: 600 }, (_, index) => ({
          type: 'insert_paragraph_after',
          paragraphId,
          intentId: `new-${String(index)}`,
          text: index === 0 ? 'Services Agreement' : `Clause ${String(index)}`,
        })),
      },
    )
    expect(saved.response.status).toBe(200)
    expect(saved.body.title).toBe('Services Agreement')
    const texts = saved.body.model.stories
      .find((story) => story.kind === 'document')
      ?.paragraphs.map((paragraph) =>
        paragraph.runs.map((run) => run.text).join(''),
      )
    expect(texts).toHaveLength(601)
    expect(texts?.slice(1, 3)).toEqual(['Services Agreement', 'Clause 1'])
    expect(texts?.at(-1)).toBe('Clause 599')
  })

  it('keeps edits that can no longer be saved as a separate copy', async () => {
    const app = await createPlaygroundApp()
    const created = await postJson<DocumentPayload>(
      app,
      '/api/documents/from-profile',
      { profileId: 'mixed-styles-direct-formatting' },
    )
    const { documentId, title, version, summary } = created.body
    const run = firstNonEmptyRun(summary)
    const edit = (text: string, asCopy: boolean) =>
      postJson<DocumentPayload>(app, `/api/documents/${documentId}/edits`, {
        baseVersionId: version.versionId,
        operations: [{ type: 'replace_run_text', runId: run.id, text }],
        author: { id: 'u-elena', name: 'Elena Vance' },
        asCopy,
      })
    expect((await edit('Their wording', false)).response.status).toBe(200)
    expect((await edit('My wording', false)).response.status).toBe(409)

    const copy = await edit('My wording', true)
    expect(copy.response.status).toBe(200)
    expect(copy.body.documentId).not.toBe(documentId)
    expect(copy.body.title).toBe(`${title} (Elena Vance’s copy)`)
    expect(copy.body.versions).toHaveLength(1)
    expect(findRun(copy.body.summary, run.id).text).toBe('My wording')

    const original = await fetchJson<DocumentPayload>(
      app,
      `/api/documents/${documentId}`,
    )
    expect(original.body.versions).toHaveLength(2)
    expect(findRun(original.body.summary, run.id).text).toBe('Their wording')
  })

  it('serves the playground over a live ephemeral Bun HTTP server', async () => {
    const app = await createPlaygroundApp()
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: app.fetch,
    })
    try {
      const base = `http://127.0.0.1:${String(server.port)}`

      const htmlResponse = await fetch(`${base}/`)
      expect(htmlResponse.status).toBe(200)
      expect(await htmlResponse.text()).toContain('Scribo Playground')

      const health = (await (await fetch(`${base}/api/health`)).json()) as {
        ok: boolean
        profiles: number
      }
      expect(health).toEqual({ ok: true, profiles: 6 })

      const createdResponse = await fetch(
        `${base}/api/documents/from-profile`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profileId: 'numbered-clauses-defined-terms',
          }),
        },
      )
      expect(createdResponse.status).toBe(200)
      const created = (await createdResponse.json()) as DocumentPayload
      const run = firstNonEmptyRun(created.summary)

      const editResponse = await fetch(
        `${base}/api/documents/${created.documentId}/edits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            editBody(created.version.versionId, run.id, 'Live HTTP edit'),
          ),
        },
      )
      expect(editResponse.status).toBe(200)
      const edited = (await editResponse.json()) as DocumentPayload
      expect(edited.version.parentVersionId).toBe(created.version.versionId)
      expect(findRun(edited.summary, run.id).text).toBe('Live HTTP edit')

      const staleResponse = await fetch(
        `${base}/api/documents/${created.documentId}/edits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            editBody(created.version.versionId, run.id, 'Stale over HTTP'),
          ),
        },
      )
      expect(staleResponse.status).toBe(409)
      const stale = (await staleResponse.json()) as ErrorPayload
      expect(stale.code).toBe('stale_base_version')

      const download = await fetch(
        `${base}/api/documents/${created.documentId}/versions/${edited.version.versionId}/download`,
      )
      expect(download.status).toBe(200)
      const bytes = new Uint8Array(await download.arrayBuffer())
      expect(bytes[0]).toBe(0x50)
      expect(bytes[1]).toBe(0x4b)
    } finally {
      server.stop(true)
    }
  })

  it('remembers who is using it', async () => {
    const app = await createPlaygroundApp()
    const person = async (init?: RequestInit) => {
      const response = await app.fetch(
        new Request('http://localhost/api/person', init),
      )
      return { status: response.status, body: await response.json() }
    }
    const rename = (name: unknown) =>
      person({ method: 'POST', body: JSON.stringify({ name }) })
    expect((await person()).body).toEqual({ person: null })
    expect((await rename(' ')).status).toBe(400)
    expect((await rename('x'.repeat(101))).status).toBe(400)
    const { body } = await rename(' A. Smith ')
    expect(body).toMatchObject({ person: { name: 'A. Smith' } })
    expect((await person()).body).toEqual(body)
  })
})
