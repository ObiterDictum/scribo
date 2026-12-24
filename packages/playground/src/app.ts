import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import {
  documentEditBatchSchema,
  documentEditOperationsSchema,
  type DocumentEditOperation,
  type DocumentModelWire,
} from '@scribo/contracts'
import { applyEditBatch, type EditBatch } from '@scribo/core'
import {
  HISTORY_FILE_EXTENSION,
  HISTORY_FILE_MEDIA_TYPE,
  TrackerRefusalError,
  createFilePassword,
  createHistoryTracker,
  createMemoryFiles,
  isTrackerRefusalError,
  isVersionStoreErrorLike,
  openLibrary,
  readHistoryFile,
  sha256Hex,
  type CombineChoice,
  type DocumentHistory,
  type HistoryReceipt,
  type LibraryDocument,
  type OwnLibrary,
  type SeparateDraft,
  type VersionMeta as DocumentVersionMeta,
  type VersionStoreErrorLike,
} from 'stet'
import { docxFormat } from 'stet/docx'
import {
  OoxmlError,
  applyDocumentEdits,
  compareOoxmlPackages,
  createBlankDocx,
  dropLostComments,
  loadOoxmlZipEntries,
  parseDocx,
  serialiseDocx,
  type ComparableOoxmlPackage,
  type OoxmlDocument,
} from '@scribo/ooxml'

import { buildConformanceCorpusFixture } from '../../ooxml/conformance/corpus-builder'
import { conformanceCorpusManifest } from '../../ooxml/conformance/corpus-manifest'
import { findConfirmedVersions } from './confirmed-versions'
import { summariseDocument, type DocumentSummary } from './model-summary'
import {
  checkReturned,
  findLookalike,
  matchReturned,
  type ReturnedFile,
} from './returned-copies'
import { makeCopyToSend, summariseSent, type Included } from './sent-copies'
import { PLAYGROUND_HTML } from './ui'

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
const MAX_HISTORY_BYTES = 100 * 1024 * 1024
const MAX_RECIPIENTS = 100
const MAX_RECIPIENT_LENGTH = 200
const MAX_NOTE_LENGTH = 2000
// Pictures added to a document are sent inside its edits.
const MAX_JSON_BYTES = 40 * 1024 * 1024
const MAX_EDIT_STAGES = 1000
const UNTITLED = 'Untitled document'
const MAX_REASON_LENGTH = 500
const LOCAL_AUTHOR_NAME = 'Local user'
const MAX_AUTHOR_FIELD_LENGTH = 100
const DOCX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const decoder = new TextDecoder('utf-8', { fatal: false })
const strictDecoder = new TextDecoder('utf-8', { fatal: true })

const editorCssPath = fileURLToPath(
  new URL('../../react/src/ui/editor.css', import.meta.url),
)
const clientCssPath = fileURLToPath(new URL('./client.css', import.meta.url))
const clientEntryPath = fileURLToPath(new URL('./client.tsx', import.meta.url))

let cachedEditorCss: string | null = null
let cachedClientScript: string | null = null
let pendingClientScript: Promise<string> | null = null

function editorStylesheet() {
  if (cachedEditorCss === null) {
    cachedEditorCss = `${readFileSync(editorCssPath, 'utf8')}\n${readFileSync(clientCssPath, 'utf8')}`
  }
  return cachedEditorCss
}

async function clientScript() {
  if (cachedClientScript !== null) return cachedClientScript
  pendingClientScript ??= (async () => {
    const buildConfig: Bun.BuildConfig & { write?: boolean } = {
      entrypoints: [clientEntryPath],
      target: 'browser',
      format: 'esm',
      minify: false,
      write: false,
      define: { 'process.env.NODE_ENV': '"production"' },
    }
    const result = await Bun.build(buildConfig)
    if (!result.success) {
      const details = result.logs
        .map((log) => log.message)
        .filter((message) => message.length > 0)
        .join('; ')
      throw new Error(
        `Could not bundle the playground client${details ? `: ${details}` : '.'}`,
      )
    }
    const entry = result.outputs.find((output) => output.kind === 'entry-point')
    const output = entry ?? result.outputs[0]
    if (!output) {
      throw new Error('The playground client bundle produced no output.')
    }
    cachedClientScript = await output.text()
    return cachedClientScript
  })()
  try {
    return await pendingClientScript
  } catch (error) {
    pendingClientScript = null
    throw error
  }
}

type ReadBytesResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly tooLarge: boolean }

type UploadResult =
  | (ReturnedFile & {
      readonly ok: true
      readonly filename: string | null
      readonly author: AuthorIdentity | null
      readonly baseVersionId: string | null
      /** Anything else that was sent with the file. */
      readonly fields: Readonly<Record<string, string>>
    })
  | { readonly ok: false; readonly response: Response }

function parseJson(json: string | undefined): unknown {
  try {
    return JSON.parse(json ?? '')
  } catch {
    return undefined
  }
}

function readChoices(
  value: unknown,
): Record<string, CombineChoice> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined
  }
  const known = new Set<unknown>(['current', 'draft', 'combined'])
  return Object.values(value).every((choice) => known.has(choice))
    ? (value as Record<string, CombineChoice>)
    : undefined
}

type JsonObjectResult =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly response: Response }

type ReasonResult =
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly error: string }

type AuthorIdentity = {
  readonly id: string
  readonly name: string
}

type AuthorResult =
  | { readonly ok: true; readonly value: AuthorIdentity | null }
  | { readonly ok: false; readonly error: string }

export type PlaygroundApp = {
  fetch(request: Request): Promise<Response>
}

/** Documents are kept in `library`, or only until the app stops without one. */
export async function createPlaygroundApp(
  given?: OwnLibrary,
): Promise<PlaygroundApp> {
  const library = given ?? (await openLibrary(createMemoryFiles()))
  const { store } = library
  const tracker = createHistoryTracker(store, {
    format: docxFormat,
    milestones: library.milestones,
    drafts: library.drafts,
  })

  function jsonResponse(
    body: unknown,
    status = 200,
    extraHeaders: Record<string, string> = {},
  ) {
    return new Response(JSON.stringify(body), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...extraHeaders,
      },
    })
  }

  function errorResponse(
    status: number,
    error: string,
    code: string,
    extra: Record<string, unknown> = {},
  ) {
    return jsonResponse({ error, code, ...extra }, status)
  }

  function persistenceErrorResponse(error: VersionStoreErrorLike) {
    const status = error.code === 'stale_base_version' ? 409 : 404
    return errorResponse(status, error.message, error.code)
  }

  function trackerRefusalStatus(error: TrackerRefusalError) {
    switch (error.code) {
      case 'stale_base_version':
      case 'version_id_conflict':
      case 'document_final':
      case 'milestone_conflict':
      case 'undecided_changes':
      case 'document_exists':
        return 409
      case 'document_not_found':
      case 'version_not_found':
        return 404
      case 'invalid_milestone':
      case 'invalid_receipt':
        return 400
      default:
        return 422
    }
  }

  function trackerRefusalResponse(error: TrackerRefusalError) {
    return errorResponse(
      trackerRefusalStatus(error),
      error.message,
      error.code,
      { refusal: error.toRefusal() },
    )
  }

  function htmlResponse() {
    return new Response(PLAYGROUND_HTML, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; base-uri 'none'; form-action 'none'",
      },
    })
  }

  function stylesheetResponse() {
    return new Response(editorStylesheet(), {
      status: 200,
      headers: {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  async function scriptResponse() {
    const script = await clientScript()
    return new Response(script, {
      status: 200,
      headers: {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  async function readLimitedBytes(
    request: Request,
    limit: number,
  ): Promise<ReadBytesResult> {
    const declaredHeader = request.headers.get('content-length')
    if (declaredHeader !== null) {
      const declared = Number(declaredHeader)
      if (Number.isFinite(declared) && declared > limit) {
        return { ok: false, tooLarge: true }
      }
    }
    if (!request.body) return { ok: true, bytes: new Uint8Array(0) }
    const reader = request.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.byteLength
        if (total > limit) {
          await reader.cancel().catch(() => undefined)
          return { ok: false, tooLarge: true }
        }
        chunks.push(value)
      }
    } catch {
      return { ok: false, tooLarge: false }
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return { ok: true, bytes }
  }

  async function readJsonObject(request: Request): Promise<JsonObjectResult> {
    const read = await readLimitedBytes(request, MAX_JSON_BYTES)
    if (!read.ok) {
      return {
        ok: false,
        response: read.tooLarge
          ? errorResponse(
              413,
              'Request body is too large.',
              'payload_too_large',
            )
          : errorResponse(
              400,
              'Request body could not be read.',
              'invalid_body',
            ),
      }
    }
    let decoded: string
    try {
      decoded = strictDecoder.decode(read.bytes)
    } catch {
      return {
        ok: false,
        response: errorResponse(
          400,
          'Request body must be valid UTF-8 JSON.',
          'invalid_json',
        ),
      }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(decoded)
    } catch {
      return {
        ok: false,
        response: errorResponse(
          400,
          'Request body must be valid JSON.',
          'invalid_json',
        ),
      }
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {
        ok: false,
        response: errorResponse(
          400,
          'Request body must be a JSON object.',
          'invalid_json',
        ),
      }
    }
    return { ok: true, value: parsed as Record<string, unknown> }
  }

  function parseOptionalReason(value: unknown): ReasonResult {
    if (value === undefined || value === null) return { ok: true, value: null }
    if (typeof value !== 'string') {
      return { ok: false, error: 'reason must be a string.' }
    }
    const trimmed = value.trim()
    if (trimmed.length === 0) return { ok: true, value: null }
    if (trimmed.length > MAX_REASON_LENGTH) {
      return {
        ok: false,
        error: `reason must be at most ${String(MAX_REASON_LENGTH)} characters.`,
      }
    }
    return { ok: true, value: trimmed }
  }

  function validateAuthorFields(
    idValue: unknown,
    nameValue: unknown,
  ): AuthorResult {
    const idMissing = idValue === undefined || idValue === null
    const nameMissing = nameValue === undefined || nameValue === null
    if (idMissing && nameMissing) return { ok: true, value: null }
    if (idMissing || nameMissing) {
      return {
        ok: false,
        error: 'authorId and authorName must both be provided.',
      }
    }
    if (typeof idValue !== 'string' || typeof nameValue !== 'string') {
      return {
        ok: false,
        error: 'authorId and authorName must be strings.',
      }
    }
    const id = idValue.trim()
    const name = nameValue.trim()
    if (id.length === 0 || name.length === 0) {
      return {
        ok: false,
        error: 'authorId and authorName must be non-empty.',
      }
    }
    if (
      id.length > MAX_AUTHOR_FIELD_LENGTH ||
      name.length > MAX_AUTHOR_FIELD_LENGTH
    ) {
      return {
        ok: false,
        error: `authorId and authorName must be at most ${String(MAX_AUTHOR_FIELD_LENGTH)} characters.`,
      }
    }
    return { ok: true, value: { id, name } }
  }

  function parseOptionalAuthor(value: unknown): AuthorResult {
    if (value === undefined || value === null) return { ok: true, value: null }
    if (typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: 'author must be an object with id and name.' }
    }
    const record = value as Record<string, unknown>
    return validateAuthorFields(record.id, record.name)
  }

  function authorFields(author: AuthorIdentity | null) {
    return author === null
      ? {}
      : { authorId: author.id, authorName: author.name }
  }

  function stripControlCharacters(value: string) {
    let result = ''
    for (const character of value) {
      const codePoint = character.codePointAt(0) ?? 0
      result += codePoint <= 0x1f || codePoint === 0x7f ? ' ' : character
    }
    return result
  }

  function deriveTitle(filename: string | null) {
    const raw = (filename ?? '').trim()
    if (!raw) return 'Uploaded document'
    const base = raw.split(/[\\/]/u).pop() ?? raw
    const withoutExtension = base.replace(/\.(?:docx|stet)$/iu, '').trim()
    const cleaned = stripControlCharacters(withoutExtension).trim()
    const title = cleaned.length > 0 ? cleaned : 'Uploaded document'
    return title.length > 120 ? title.slice(0, 120) : title
  }

  function safeDownloadFilename(title: string) {
    let slug = title
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/gu, '')
      .replace(/[^A-Za-z0-9._-]+/gu, '-')
      .replace(/-+/gu, '-')
      .replace(/^[-.]+|[-.]+$/gu, '')
    if (!slug) slug = 'document'
    if (slug.length > 80) slug = slug.slice(0, 80)
    if (!slug.toLowerCase().endsWith('.docx')) slug += '.docx'
    return slug
  }

  function int8Buffer(bytes: Uint8Array) {
    const buffer = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(buffer).set(bytes)
    return buffer
  }

  const describe = (documentId: string, title: string) =>
    library.describeDocument({ documentId, title, fileExtension: 'docx' })

  function buildDocumentPayload(
    documentId: string,
    info: Pick<LibraryDocument, 'title'>,
    version: DocumentVersionMeta,
    versions: readonly DocumentVersionMeta[],
    summary: DocumentSummary,
    model: DocumentModelWire,
  ) {
    return {
      documentId,
      title: info.title,
      version,
      versions,
      summary,
      model,
    }
  }

  async function handleSetPerson(request: Request) {
    const body = await readJsonObject(request)
    if (!body.ok) return body.response
    const name =
      typeof body.value.name === 'string' ? body.value.name.trim() : ''
    if (name === '' || name.length > MAX_AUTHOR_FIELD_LENGTH) {
      return errorResponse(
        400,
        `A name must have 1 to ${String(MAX_AUTHOR_FIELD_LENGTH)} characters.`,
        'invalid_author',
      )
    }
    return jsonResponse({ person: await library.setPersonName(name) })
  }

  function handleProfiles() {
    return jsonResponse({
      profiles: conformanceCorpusManifest.map((entry) => ({
        id: entry.id,
        title: entry.title,
        profile: entry.profile,
        description: entry.description,
        features: entry.features,
        expectedBehavior: entry.expectedBehavior,
        sha256: entry.sha256,
      })),
    })
  }

  /** What a new document is called once something has been written in it. */
  function firstLine(model: DocumentModelWire): string | undefined {
    const story = model.stories.find((item) => item.kind === 'document')
    for (const paragraph of story?.paragraphs ?? []) {
      const text = paragraph.runs
        .map((run) => run.text)
        .join('')
        .replace(/\s+/gu, ' ')
        .trim()
      if (text)
        return text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text
    }
    return undefined
  }

  async function createDocument(input: {
    title: string
    bytes: Uint8Array
    reason: string
    author: AuthorIdentity | null
    document?: Awaited<ReturnType<typeof parseDocx>>
  }) {
    const { title, bytes, reason, author } = input
    const document = input.document ?? (await parseDocx(bytes))
    // Never reused: the browser remembers which file belongs to which document.
    const documentId = `doc_${crypto.randomUUID()}`
    const meta = await store.saveVersion({
      documentId,
      baseVersionId: null,
      bytes,
      reason,
      ...authorFields(author),
    })
    await describe(documentId, title)
    return jsonResponse(
      buildDocumentPayload(
        documentId,
        { title },
        meta,
        await store.listVersions(documentId),
        summariseDocument(document),
        document.model,
      ),
    )
  }

  async function handleBlank(request: Request) {
    const parsedBody = await readJsonObject(request)
    if (!parsedBody.ok) return parsedBody.response
    const authorResult = parseOptionalAuthor(parsedBody.value.author)
    if (!authorResult.ok) {
      return errorResponse(400, authorResult.error, 'invalid_author')
    }
    const { title } = parsedBody.value
    return createDocument({
      title:
        typeof title === 'string' && title.trim() !== ''
          ? title.trim()
          : UNTITLED,
      bytes: await createBlankDocx(),
      reason: 'Blank document',
      author: authorResult.value,
    })
  }

  async function handleFromProfile(request: Request) {
    const parsedBody = await readJsonObject(request)
    if (!parsedBody.ok) return parsedBody.response
    const profileId = parsedBody.value.profileId
    if (typeof profileId !== 'string' || profileId.trim().length === 0) {
      return errorResponse(
        400,
        'profileId must be a non-empty string.',
        'invalid_request',
      )
    }
    const authorResult = parseOptionalAuthor(parsedBody.value.author)
    if (!authorResult.ok) {
      return errorResponse(400, authorResult.error, 'invalid_author')
    }
    const author = authorResult.value
    const profile = conformanceCorpusManifest.find(
      (entry) => entry.id === profileId,
    )
    if (!profile) {
      return errorResponse(404, 'Unknown corpus profile.', 'profile_not_found')
    }
    return createDocument({
      title: profile.title,
      bytes: await buildConformanceCorpusFixture(profile.id),
      reason: `Created from the ${profile.title} sample`,
      author,
    })
  }

  const isHistoryFile = (filename: string | null) =>
    filename?.toLowerCase().endsWith(`.${HISTORY_FILE_EXTENSION}`) ?? false

  const limitFor = (filename: string | null) =>
    isHistoryFile(filename) ? MAX_HISTORY_BYTES : MAX_UPLOAD_BYTES

  async function readUpload(request: Request): Promise<UploadResult> {
    const refuse = (response: Response) => ({ ok: false, response }) as const
    const contentType = (
      request.headers.get('content-type') ?? ''
    ).toLowerCase()
    const url = new URL(request.url)
    let filename: string | null = request.headers.get('x-filename')
    let bytes: Uint8Array
    let author: AuthorIdentity | null = null
    let baseVersionId = url.searchParams.get('baseVersionId')
    const fields: Record<string, string> = {}

    if (contentType.startsWith('multipart/form-data')) {
      const declaredHeader = request.headers.get('content-length')
      if (declaredHeader !== null) {
        const declared = Number(declaredHeader)
        if (
          Number.isFinite(declared) &&
          declared > MAX_HISTORY_BYTES + 1024 * 1024
        ) {
          return refuse(
            errorResponse(
              413,
              'That file is too large to open.',
              'payload_too_large',
            ),
          )
        }
      }
      let form: FormData
      try {
        form = await request.formData()
      } catch {
        return refuse(
          errorResponse(
            400,
            'Multipart upload form could not be parsed.',
            'invalid_upload',
          ),
        )
      }
      const entry = form.get('file')
      if (!entry || typeof entry === 'string') {
        return refuse(
          errorResponse(400, 'A file field is required.', 'missing_file'),
        )
      }
      if (entry.size > limitFor(entry.name)) {
        return refuse(
          errorResponse(
            413,
            'That file is too large to open.',
            'payload_too_large',
          ),
        )
      }
      bytes = new Uint8Array(await entry.arrayBuffer())
      filename = entry.name || filename
      const authorResult = validateAuthorFields(
        form.get('authorId') ?? url.searchParams.get('authorId'),
        form.get('authorName') ?? url.searchParams.get('authorName'),
      )
      if (!authorResult.ok) {
        return refuse(errorResponse(400, authorResult.error, 'invalid_author'))
      }
      author = authorResult.value
      const baseField = form.get('baseVersionId')
      if (typeof baseField === 'string') baseVersionId = baseField
      form.forEach((value, name) => {
        if (typeof value === 'string') fields[name] = value
      })
    } else {
      const authorResult = validateAuthorFields(
        url.searchParams.get('authorId'),
        url.searchParams.get('authorName'),
      )
      if (!authorResult.ok) {
        return refuse(errorResponse(400, authorResult.error, 'invalid_author'))
      }
      author = authorResult.value
      const read = await readLimitedBytes(request, limitFor(filename))
      if (!read.ok) {
        return refuse(
          read.tooLarge
            ? errorResponse(
                413,
                'That file is too large to open.',
                'payload_too_large',
              )
            : errorResponse(
                400,
                'Upload body could not be read.',
                'invalid_upload',
              ),
        )
      }
      bytes = read.bytes
    }

    if (bytes.byteLength === 0) {
      return refuse(
        errorResponse(400, 'The uploaded file is empty.', 'invalid_docx'),
      )
    }

    const fileHash = await sha256Hex(bytes)
    let history: DocumentHistory | null = null
    if (isHistoryFile(filename)) {
      history = await readHistoryFile(
        bytes,
        fields.password ? { password: fields.password } : {},
      )
      if (history.fileExtension !== 'docx') {
        return refuse(
          errorResponse(
            400,
            'Scribo only opens the history of Word documents.',
            'invalid_docx',
          ),
        )
      }
      bytes = history.versions.at(-1)!.bytes
    }

    let document: OoxmlDocument
    try {
      document = await parseDocx(bytes)
    } catch {
      return refuse(
        errorResponse(
          400,
          'The uploaded file is not a valid .docx package.',
          'invalid_docx',
        ),
      )
    }
    return {
      ok: true,
      bytes,
      fileHash,
      history,
      filename,
      author,
      baseVersionId: baseVersionId || null,
      fields,
      document,
    }
  }

  async function handleUpload(request: Request) {
    const upload = await readUpload(request)
    if (!upload.ok) return upload.response
    if (upload.history) {
      await library.addHistory(upload.history)
      return handleGetDocument(upload.history.documentId)
    }
    return createDocument({
      title: deriveTitle(upload.filename),
      bytes: upload.bytes,
      reason: 'Uploaded from a local .docx file',
      author: upload.author,
      document: upload.document,
    })
  }

  async function handleReviewReturnedDraft(
    documentId: string,
    request: Request,
  ) {
    if (!(await library.findDocument(documentId))) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const upload = await readUpload(request)
    if (!upload.ok) return upload.response
    return jsonResponse(
      await checkReturned(
        library,
        tracker,
        documentId,
        upload,
        upload.baseVersionId,
      ),
    )
  }

  async function handleCheckFile(request: Request) {
    const upload = await readUpload(request)
    if (!upload.ok) return upload.response
    const match = await matchReturned(library, upload)
    if (match) {
      const { documentId } = match
      return jsonResponse({
        result: 'returned',
        documentId,
        check: await checkReturned(library, tracker, documentId, upload, null),
      })
    }
    const lookalike = upload.history
      ? null
      : await findLookalike(library, upload)
    return jsonResponse(
      lookalike ? { result: 'maybe', ...lookalike } : { result: 'new' },
    )
  }

  function invalidSending(error: string) {
    return errorResponse(400, error, 'invalid_sending')
  }

  function readTexts(value: unknown): string[] {
    return Array.isArray(value)
      ? value.flatMap((item) => (typeof item === 'string' ? [item.trim()] : []))
      : []
  }

  async function readSending(
    documentId: string,
    body: Record<string, unknown>,
  ) {
    const included = ['document', 'chosen-versions', 'full-history'].find(
      (choice) => choice === body.included,
    ) as Included | undefined
    if (!included) return null
    const known = (await store.listVersions(documentId)).map(
      ({ versionId }) => versionId,
    )
    const asked = new Set(readTexts(body.versionIds))
    const versionIds =
      included === 'full-history' ? known : known.filter((id) => asked.has(id))
    const isComplete =
      included === 'full-history' ||
      (versionIds.length === asked.size &&
        (included === 'document'
          ? versionIds.length === 1
          : versionIds.length > 0))
    return isComplete ? { included, versionIds } : null
  }

  async function handlePreviewSending(documentId: string, request: Request) {
    if (!(await library.findDocument(documentId))) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const body = await readJsonObject(request)
    if (!body.ok) return body.response
    const sending = await readSending(documentId, body.value)
    if (!sending) return invalidSending('Choose what to send.')
    const versions = []
    for (const versionId of sending.versionIds) {
      const { bytes } = await store.loadVersion(documentId, versionId)
      const { comments, changes } = (await parseDocx(bytes)).model
      versions.push({
        versionId,
        comments: comments.length,
        trackedChanges: changes.length,
      })
    }
    return jsonResponse({ versions })
  }

  async function handleSend(documentId: string, request: Request) {
    if (!(await library.findDocument(documentId))) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const body = await readJsonObject(request)
    if (!body.ok) return body.response
    const sending = await readSending(documentId, body.value)
    if (!sending) return invalidSending('Choose what to send.')
    const recipients = readTexts(body.value.recipients).filter(Boolean)
    if (
      recipients.length === 0 ||
      recipients.length > MAX_RECIPIENTS ||
      recipients.some((name) => name.length > MAX_RECIPIENT_LENGTH)
    ) {
      return invalidSending('Say who it is going to.')
    }
    const { note, password } = body.value
    const trimmedNote = typeof note === 'string' ? note.trim() : ''
    if (trimmedNote.length > MAX_NOTE_LENGTH) {
      return invalidSending('That note is too long.')
    }
    const author = parseOptionalAuthor(body.value.author)
    if (!author.ok) return errorResponse(400, author.error, 'invalid_author')
    const alreadySent = body.value.alreadySent === true
    if (alreadySent && sending.included !== 'document') {
      return invalidSending('Only a Word file can be marked as sent.')
    }
    const { bytes, record } = await makeCopyToSend(library, {
      documentId,
      ...sending,
      recipients,
      note: trimmedNote || null,
      password:
        sending.included !== 'document' && typeof password === 'string'
          ? password
          : null,
      alreadySent,
      author: author.value,
    })
    if (alreadySent) return jsonResponse({ sent: summariseSent(record) })
    return new Response(int8Buffer(bytes), {
      headers: {
        'Content-Type':
          sending.included === 'document'
            ? DOCX_CONTENT_TYPE
            : HISTORY_FILE_MEDIA_TYPE,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(record.fileName)}`,
        'X-File-Name': encodeURIComponent(record.fileName),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  async function handleSaveReturnedDraft(documentId: string, request: Request) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const upload = await readUpload(request)
    if (!upload.ok) return upload.response
    if (upload.baseVersionId === null) {
      return errorResponse(
        400,
        'baseVersionId must be a non-empty string.',
        'invalid_request',
      )
    }
    const saved = await tracker.saveVersion({
      documentId,
      baseVersionId: upload.baseVersionId,
      bytes: upload.bytes,
      reason: `Returned draft: ${deriveTitle(upload.filename)}`,
      ...authorFields(upload.author),
    })
    return jsonResponse(
      buildDocumentPayload(
        documentId,
        info,
        saved,
        await store.listVersions(documentId),
        summariseDocument(upload.document),
        upload.document.model,
      ),
    )
  }

  /** Combines a returned draft with the latest version, and saves nothing. */
  async function handleCombineReturnedDraft(
    documentId: string,
    request: Request,
  ) {
    if (!(await library.findDocument(documentId))) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const upload = await readUpload(request)
    if (!upload.ok) return upload.response
    const { bytes: _bytes, ...combined } = await tracker.combineDraft({
      documentId,
      bytes: upload.bytes,
      ...(upload.baseVersionId === null
        ? {}
        : { baseVersionId: upload.baseVersionId }),
    })
    return jsonResponse({ combined })
  }

  async function handleSaveCombinedDraft(documentId: string, request: Request) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const upload = await readUpload(request)
    if (!upload.ok) return upload.response
    const { currentVersionId } = upload.fields
    const choices = readChoices(parseJson(upload.fields.choices))
    if (upload.baseVersionId === null || !currentVersionId || !choices) {
      return errorResponse(
        400,
        'baseVersionId, currentVersionId and choices are required.',
        'invalid_request',
      )
    }
    const combined = await tracker.combineDraft({
      documentId,
      bytes: upload.bytes,
      baseVersionId: upload.baseVersionId,
      currentVersionId,
      choices,
    })
    if (combined.bytes === null) {
      return errorResponse(
        409,
        `${String(combined.undecided)} changes still need a choice.`,
        'undecided_changes',
      )
    }
    const saved = await tracker.saveVersion({
      documentId,
      baseVersionId: combined.currentVersionId,
      bytes: combined.bytes,
      reason: `Combined with ${deriveTitle(upload.filename)}`,
      ...authorFields(upload.author),
    })
    const document = await parseDocx(combined.bytes)
    return jsonResponse(
      buildDocumentPayload(
        documentId,
        info,
        saved,
        await store.listVersions(documentId),
        summariseDocument(document),
        document.model,
      ),
    )
  }

  /** A draft starts as a copy of the latest version, with its own history. */
  async function handleStartDraft(documentId: string, request: Request) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const body = await readJsonObject(request)
    if (!body.ok) return body.response
    const authorResult = parseOptionalAuthor(body.value.author)
    if (!authorResult.ok) {
      return errorResponse(400, authorResult.error, 'invalid_author')
    }
    const author = authorResult.value
    const versions = await store.listVersions(documentId)
    const draftId = `doc_${crypto.randomUUID()}`
    await tracker.startDraft({
      documentId,
      draftId,
      reason: `Started from version ${String(versions.length)} of ${info.title}`,
      ...authorFields(author),
    })
    const name = author ? `${author.name}’s draft` : 'draft'
    const { documents } = await library.listDocuments()
    const taken = new Set(documents.map(({ title }) => title))
    let title = `${info.title} (${name})`
    for (let count = 2; taken.has(title); count += 1) {
      title = `${info.title} (${name} ${String(count)})`
    }
    await describe(draftId, title)
    return handleGetDocument(draftId)
  }

  /** Combines a separate draft with its document, and saves nothing. */
  async function handleCombineDraft(draftId: string) {
    if (!(await library.findDocument(draftId))) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const { bytes: _bytes, ...combined } = await tracker.combineSeparateDraft({
      draftId,
    })
    return jsonResponse({ combined })
  }

  async function handleSaveDraftCombined(draftId: string, request: Request) {
    const info = await library.findDocument(draftId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const body = await readJsonObject(request)
    if (!body.ok) return body.response
    const { draftVersionId, currentVersionId } = body.value
    const choices = readChoices(body.value.choices)
    if (
      typeof draftVersionId !== 'string' ||
      typeof currentVersionId !== 'string' ||
      !choices
    ) {
      return errorResponse(
        400,
        'draftVersionId, currentVersionId and choices are required.',
        'invalid_request',
      )
    }
    const authorResult = parseOptionalAuthor(body.value.author)
    if (!authorResult.ok) {
      return errorResponse(400, authorResult.error, 'invalid_author')
    }
    await tracker.saveCombinedDraft({
      draftId,
      draftVersionId,
      currentVersionId,
      choices,
      reason: `Combined with ${info.title}`,
      ...authorFields(authorResult.value),
    })
    const { documentId } = (await tracker.draftOf(draftId))!
    return handleGetDocument(documentId)
  }

  /** How a draft stands with its document, with versions by their number. */
  async function describeDraft(draft: SeparateDraft) {
    const numberOf = (versions: readonly DocumentVersionMeta[], id: string) =>
      versions.findIndex(({ versionId }) => versionId === id) + 1
    const versions = await store.listVersions(draft.documentId)
    const own = await store.listVersions(draft.draftId)
    const latest = own.at(-1)?.versionId
    return {
      draftId: draft.draftId,
      title: (await library.findDocument(draft.draftId))?.title ?? '',
      documentId: draft.documentId,
      documentTitle:
        (await library.findDocument(draft.documentId))?.title ?? '',
      startedFrom: numberOf(versions, draft.versionId),
      combinedInto: draft.combined
        ? numberOf(versions, draft.combined.versionId)
        : null,
      hasNewChanges: draft.combined
        ? latest !== draft.combined.draftVersionId
        : own.length > 1,
    }
  }

  /**
   * Opens a file that belongs to a document already here. If the file was
   * changed somewhere else, what it holds now becomes the latest version.
   */
  async function handleReopenFile(documentId: string, request: Request) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const upload = await readUpload(request)
    if (!upload.ok) return upload.response
    const head = await store.loadVersion(documentId)
    if (Buffer.compare(head.bytes, upload.bytes) !== 0) {
      await tracker.saveVersion({
        documentId,
        baseVersionId: head.meta.versionId,
        bytes: upload.bytes,
        reason: 'Changed outside Scribo',
        ...authorFields(upload.author),
      })
    }
    return handleGetDocument(documentId)
  }

  async function handleRename(documentId: string, request: Request) {
    if (!(await library.findDocument(documentId))) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const body = await readJsonObject(request)
    if (!body.ok) return body.response
    const { filename } = body.value
    if (typeof filename !== 'string' || filename.trim() === '') {
      return errorResponse(
        400,
        'filename must be a non-empty string.',
        'invalid_request',
      )
    }
    const title = deriveTitle(filename)
    await describe(documentId, title)
    return jsonResponse({ title })
  }

  async function handleRemove(documentId: string) {
    if (!(await library.findDocument(documentId))) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    await library.removeDocument(documentId)
    return jsonResponse({ removed: true })
  }

  /** Every document that can be opened, in the order they were started. */
  async function handleListDocuments() {
    const { documents, unreadable } = await library.listDocuments()
    for (const place of unreadable) console.warn(`Could not open ${place}.`)
    const list = []
    for (const { documentId, title } of documents) {
      try {
        const versions = await store.listVersions(documentId)
        list.push({
          documentId,
          title,
          versionCount: versions.length,
          headVersion: versions.at(-1) ?? null,
          started: versions[0]?.createdAt ?? '',
        })
      } catch (error) {
        // Left where it is, so that nothing recoverable is lost.
        console.warn(`Could not open ${title}:`, error)
      }
    }
    list.sort((a, b) => Date.parse(a.started) - Date.parse(b.started))
    return jsonResponse({
      documents: list.map(({ started: _, ...document }) => document),
    })
  }

  async function handleGetDocument(documentId: string) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const snapshot = await store.loadVersion(documentId)
    const versions = await store.listVersions(documentId)
    const document = await parseDocx(snapshot.bytes)
    const summary = summariseDocument(document)
    return jsonResponse(
      buildDocumentPayload(
        documentId,
        info,
        snapshot.meta,
        versions,
        summary,
        document.model,
      ),
    )
  }

  async function handleGetVersion(documentId: string, versionId: string) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const snapshot = await store.loadVersion(documentId, versionId)
    const document = await parseDocx(snapshot.bytes)
    const summary = summariseDocument(document)
    return jsonResponse({
      documentId,
      title: info.title,
      version: snapshot.meta,
      summary,
      model: document.model,
    })
  }

  async function handleDownloadVersion(documentId: string, versionId: string) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const snapshot = await store.loadVersion(documentId, versionId)
    return new Response(int8Buffer(snapshot.bytes), {
      status: 200,
      headers: {
        'Content-Type': DOCX_CONTENT_TYPE,
        'Content-Disposition': `attachment; filename="${safeDownloadFilename(info.title)}"`,
        'Content-Length': String(snapshot.bytes.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  async function handleEditDocument(documentId: string, request: Request) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const bodyResult = await readJsonObject(request)
    if (!bodyResult.ok) return bodyResult.response
    const body = bodyResult.value
    // Edits that can no longer be saved here can still be kept separately.
    const asCopy = body.asCopy === true
    const milestones = await tracker.listMilestones(documentId)
    if (!asCopy && milestones.some((milestone) => milestone.final)) {
      throw new TrackerRefusalError('document_final')
    }

    const baseVersionId = body.baseVersionId
    if (typeof baseVersionId !== 'string' || baseVersionId.length === 0) {
      return errorResponse(
        400,
        'baseVersionId must be a non-empty string.',
        'invalid_edit_request',
      )
    }
    // Insertions made before saving, each applied to the result of the last.
    const stages = body.stages ?? []
    if (!Array.isArray(stages) || stages.length > MAX_EDIT_STAGES) {
      return errorResponse(400, 'Invalid stages.', 'invalid_edit_request')
    }
    const parsedStages: EditBatch[] = []
    let operations: readonly DocumentEditOperation[] = []
    const batches: unknown[] = [...stages, body.operations]
    for (const [index, batch] of batches.entries()) {
      const last = index === stages.length
      const mayBeEmpty = stages.length > 0
      if (mayBeEmpty && Array.isArray(batch) && batch.length === 0) {
        if (!last) parsedStages.push([])
        continue
      }
      const parsed = last
        ? documentEditOperationsSchema.safeParse(batch)
        : documentEditBatchSchema.safeParse(batch)
      if (!parsed.success) {
        const name = last ? undefined : ['stages', String(index)]
        return errorResponse(
          400,
          'Invalid edit operations.',
          'invalid_edit_request',
          {
            issues: parsed.error.issues.slice(0, 10).map((issue) => ({
              path: [...(name ?? []), ...issue.path.map(String)].join('.'),
              message: issue.message,
            })),
          },
        )
      }
      if (last) operations = parsed.data as DocumentEditOperation[]
      else parsedStages.push(parsed.data)
    }
    const reasonResult = parseOptionalReason(body.reason)
    if (!reasonResult.ok) {
      return errorResponse(400, reasonResult.error, 'invalid_edit_request')
    }
    const authorResult = parseOptionalAuthor(body.author)
    if (!authorResult.ok) {
      return errorResponse(400, authorResult.error, 'invalid_author')
    }
    const author = authorResult.value
    if (
      body.trackChanges !== undefined &&
      typeof body.trackChanges !== 'boolean'
    ) {
      return errorResponse(
        400,
        'trackChanges must be true or false.',
        'invalid_edit_request',
      )
    }

    const baseSnapshot = await store.loadVersion(documentId, baseVersionId)
    let editedBytes: Uint8Array
    try {
      let bytes = baseSnapshot.bytes
      for (const stage of parsedStages) {
        bytes = await applyEditBatch(bytes, stage)
      }
      const document = await parseDocx(bytes)
      const dropLost = dropLostComments(document)
      if (operations.length > 0) {
        applyDocumentEdits(
          document,
          operations,
          body.trackChanges
            ? {
                author: author?.name ?? LOCAL_AUTHOR_NAME,
                date: new Date().toISOString(),
              }
            : undefined,
        )
      }
      editedBytes = await dropLost(await serialiseDocx(document))
    } catch (error) {
      if (error instanceof OoxmlError) {
        return errorResponse(400, error.message, error.code)
      }
      return errorResponse(
        400,
        'The edit could not be applied to the document.',
        'edit_failed',
      )
    }

    if (asCopy) {
      return createDocument({
        title: `${info.title} (${author?.name ?? LOCAL_AUTHOR_NAME}’s copy)`,
        bytes: editedBytes,
        reason: reasonResult.value ?? `Copied from ${info.title}`,
        author,
      })
    }

    let saved
    try {
      saved = await store.saveVersion({
        documentId,
        baseVersionId,
        bytes: editedBytes,
        reason: reasonResult.value,
        ...authorFields(author),
      })
    } catch (error) {
      if (isVersionStoreErrorLike(error)) {
        if (error.code === 'stale_base_version') {
          const versions = await store.listVersions(documentId)
          return errorResponse(409, error.message, error.code, {
            baseVersionId,
            headVersionId: versions.at(-1)?.versionId ?? null,
          })
        }
        return persistenceErrorResponse(error)
      }
      throw error
    }

    const versions = await store.listVersions(documentId)
    const editedDocument = await parseDocx(editedBytes)
    const title =
      info.title === UNTITLED ? firstLine(editedDocument.model) : undefined
    if (title) await describe(documentId, title)
    const summary = summariseDocument(editedDocument)
    return jsonResponse(
      buildDocumentPayload(
        documentId,
        { title: title ?? info.title },
        saved,
        versions,
        summary,
        editedDocument.model,
      ),
    )
  }

  async function handleRestoreDocument(documentId: string, request: Request) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const bodyResult = await readJsonObject(request)
    if (!bodyResult.ok) return bodyResult.response
    const body = bodyResult.value
    const targetVersionId = body.targetVersionId
    if (typeof targetVersionId !== 'string' || targetVersionId.length === 0) {
      return errorResponse(
        400,
        'targetVersionId must be a non-empty string.',
        'invalid_restore_request',
      )
    }
    const reasonResult = parseOptionalReason(body.reason)
    if (!reasonResult.ok) {
      return errorResponse(400, reasonResult.error, 'invalid_restore_request')
    }
    const authorResult = parseOptionalAuthor(body.author)
    if (!authorResult.ok) {
      return errorResponse(400, authorResult.error, 'invalid_author')
    }
    const author = authorResult.value
    const expectedBaseRaw = body.expectedBaseVersionId
    let expectedBaseVersionId: string | undefined
    if (expectedBaseRaw !== undefined && expectedBaseRaw !== null) {
      if (typeof expectedBaseRaw !== 'string' || expectedBaseRaw.length === 0) {
        return errorResponse(
          400,
          'expectedBaseVersionId must be a non-empty string.',
          'invalid_restore_request',
        )
      }
      expectedBaseVersionId = expectedBaseRaw
    }
    const restored = await tracker.restoreVersion({
      documentId,
      targetVersionId,
      reason: reasonResult.value,
      ...authorFields(author),
      ...(expectedBaseVersionId === undefined ? {} : { expectedBaseVersionId }),
    })
    const headSnapshot = await store.loadVersion(
      documentId,
      restored.meta.versionId,
    )
    const versions = await store.listVersions(documentId)
    const restoredDocument = await parseDocx(headSnapshot.bytes)
    const summary = summariseDocument(restoredDocument)
    return jsonResponse({
      ...buildDocumentPayload(
        documentId,
        info,
        restored.meta,
        versions,
        summary,
        restoredDocument.model,
      ),
      restore: {
        targetVersionId: restored.targetVersionId,
        restoredFromVersionId: restored.restoredFromVersionId,
        previousLatestVersionId: restored.previousLatestVersionId,
        identical: restored.identical,
        identicalContent: restored.identicalContent,
      },
    })
  }

  async function handleGetHistory(documentId: string) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const listing = await tracker.listHistory(documentId)
    const drafts = await tracker.listDrafts(documentId)
    const own = await tracker.draftOf(documentId)
    return jsonResponse({
      drafts: await Promise.all(drafts.map(describeDraft)),
      // The document it was started from may have been removed since.
      draftOf:
        own && (await library.findDocument(own.documentId))
          ? await describeDraft(own)
          : null,
      documentId: listing.documentId,
      latestVersionId: listing.latestVersionId,
      rootVersionId: listing.rootVersionId,
      isValid: listing.isValid,
      issues: listing.issues,
      versions: listing.versions,
      milestones: listing.milestones,
      sent: (await library.sent.listSent(documentId)).map(summariseSent),
      confirmed: listing.isValid
        ? await findConfirmedVersions(listing, library.listPeople)
        : { versions: {}, changedVersionId: null },
    })
  }

  async function handleAddMilestone(documentId: string, request: Request) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const bodyResult = await readJsonObject(request)
    if (!bodyResult.ok) return bodyResult.response
    const body = bodyResult.value
    if (typeof body.label !== 'string') {
      return errorResponse(400, 'label must be a string.', 'invalid_milestone')
    }
    let note: string | null | undefined
    if (body.note === undefined) note = undefined
    else if (body.note === null || typeof body.note === 'string') {
      note = body.note
    } else {
      return errorResponse(400, 'note must be a string.', 'invalid_milestone')
    }
    let final: boolean | undefined
    if (body.final === undefined) final = undefined
    else if (typeof body.final === 'boolean') final = body.final
    else {
      return errorResponse(400, 'final must be a boolean.', 'invalid_milestone')
    }
    let versionId: string | undefined
    if (body.versionId === undefined || body.versionId === null) {
      versionId = undefined
    } else if (
      typeof body.versionId === 'string' &&
      body.versionId.length > 0
    ) {
      versionId = body.versionId
    } else {
      return errorResponse(
        400,
        'versionId must be a non-empty string.',
        'invalid_milestone',
      )
    }
    const authorResult = parseOptionalAuthor(body.author)
    if (!authorResult.ok) {
      return errorResponse(400, authorResult.error, 'invalid_author')
    }
    const author = authorResult.value
    const milestone = await tracker.addMilestone({
      documentId,
      label: body.label,
      ...(versionId === undefined ? {} : { versionId }),
      ...(note === undefined ? {} : { note }),
      ...(final === undefined ? {} : { final }),
      ...authorFields(author),
    })
    const milestones = await tracker.listMilestones(documentId)
    return jsonResponse({ milestone, milestones })
  }

  async function handleGetReceipt(documentId: string, url: URL) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const versionIdParam = url.searchParams.get('versionId')
    const versionId =
      versionIdParam === null || versionIdParam.length === 0
        ? undefined
        : versionIdParam
    const receipt = await tracker.getHistoryReceipt(documentId, versionId)
    return jsonResponse({ receipt })
  }

  async function handleVerifyReceipt(documentId: string, request: Request) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const bodyResult = await readJsonObject(request)
    if (!bodyResult.ok) return bodyResult.response
    const receipt = bodyResult.value.receipt as HistoryReceipt
    const result = await tracker.verifyHistoryReceipt(receipt)
    if (result.valid && receipt.documentId !== documentId) {
      return jsonResponse({
        valid: false,
        refusal: {
          code: 'document_not_found',
          message: 'The receipt was issued for a different document.',
        },
      })
    }
    return jsonResponse(result)
  }

  async function handleSemanticCompare(documentId: string, url: URL) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const from = url.searchParams.get('from')
    const to = url.searchParams.get('to')
    if (!from || !to) {
      return errorResponse(
        400,
        'Both from and to query parameters are required.',
        'invalid_compare_request',
      )
    }
    const comparison = await tracker.compareVersions(documentId, from, to)
    return jsonResponse(comparison)
  }

  async function handleBlameDocument(documentId: string, url: URL) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const versionIdParam = url.searchParams.get('versionId')
    const versionId =
      versionIdParam === null || versionIdParam.length === 0
        ? undefined
        : versionIdParam
    const blame = await tracker.blameVersion(documentId, versionId)
    return jsonResponse(blame)
  }

  async function comparablePackage(bytes: Uint8Array) {
    const document = await parseDocx(bytes)
    const parts = await loadOoxmlZipEntries(bytes)
    const comparable: ComparableOoxmlPackage = new Map(
      [...parts].map(([name, partBytes]) => [
        name,
        document.sourceParts.get(name)?.kind === 'xml'
          ? { kind: 'xml' as const, xml: decoder.decode(partBytes) }
          : { kind: 'binary' as const, bytes: partBytes },
      ]),
    )
    return { comparable, document }
  }

  async function handleCompareDocument(documentId: string, url: URL) {
    const info = await library.findDocument(documentId)
    if (!info) {
      return errorResponse(404, 'Document not found.', 'document_not_found')
    }
    const leftId = url.searchParams.get('left')
    const rightId = url.searchParams.get('right')
    if (!leftId || !rightId) {
      return errorResponse(
        400,
        'Both left and right query parameters are required.',
        'invalid_compare_request',
      )
    }
    const leftSnapshot = await store.loadVersion(documentId, leftId)
    const rightSnapshot = await store.loadVersion(documentId, rightId)
    let leftPackage: Awaited<ReturnType<typeof comparablePackage>>
    let rightPackage: Awaited<ReturnType<typeof comparablePackage>>
    try {
      leftPackage = await comparablePackage(leftSnapshot.bytes)
      rightPackage = await comparablePackage(rightSnapshot.bytes)
    } catch (error) {
      if (error instanceof OoxmlError) {
        return errorResponse(400, error.message, error.code)
      }
      return errorResponse(
        400,
        'The selected versions could not be compared.',
        'compare_failed',
      )
    }
    const result = compareOoxmlPackages(
      leftPackage.comparable,
      rightPackage.comparable,
    )
    const differences = result.equivalent
      ? []
      : [
          {
            reason: result.reason,
            ...(result.partName === undefined
              ? {}
              : { partName: result.partName }),
          },
        ]
    return jsonResponse({
      documentId,
      title: info.title,
      left: leftSnapshot.meta,
      right: rightSnapshot.meta,
      equivalent: result.equivalent,
      result,
      differences,
      summary: {
        left: {
          versionId: leftSnapshot.meta.versionId,
          counts: summariseDocument(leftPackage.document).counts,
        },
        right: {
          versionId: rightSnapshot.meta.versionId,
          counts: summariseDocument(rightPackage.document).counts,
        },
      },
    })
  }

  async function route(request: Request) {
    const url = new URL(request.url)
    const method = request.method.toUpperCase()
    let segments: string[]
    try {
      segments = url.pathname
        .split('/')
        .filter((segment) => segment.length > 0)
        .map((segment) => decodeURIComponent(segment))
    } catch {
      return errorResponse(400, 'Malformed request path.', 'invalid_path')
    }

    if (method === 'GET' && segments.length === 0) return htmlResponse()

    if (method === 'GET' && segments.length === 2 && segments[0] === 'assets') {
      if (segments[1] === 'editor.css') return stylesheetResponse()
      if (segments[1] === 'app.js') return scriptResponse()
    }

    if (
      method === 'GET' &&
      segments.length === 2 &&
      segments[0] === 'api' &&
      segments[1] === 'health'
    ) {
      return jsonResponse({
        ok: true,
        profiles: conformanceCorpusManifest.length,
      })
    }

    if (
      method === 'GET' &&
      segments.length === 2 &&
      segments[0] === 'api' &&
      segments[1] === 'profiles'
    ) {
      return handleProfiles()
    }

    if (
      segments.length === 2 &&
      segments[0] === 'api' &&
      segments[1] === 'person'
    ) {
      if (method === 'GET') {
        return jsonResponse({ person: await library.currentPerson() })
      }
      if (method === 'POST') return handleSetPerson(request)
    }

    if (
      method === 'POST' &&
      segments.length === 2 &&
      segments[0] === 'api' &&
      segments[1] === 'file-password'
    ) {
      return jsonResponse({ password: await createFilePassword() })
    }

    if (segments[0] === 'api' && segments[1] === 'documents') {
      if (segments.length === 2 && method === 'GET') {
        return handleListDocuments()
      }
      if (
        segments.length === 3 &&
        method === 'POST' &&
        segments[2] === 'blank'
      ) {
        return handleBlank(request)
      }
      if (
        segments.length === 3 &&
        method === 'POST' &&
        segments[2] === 'from-profile'
      ) {
        return handleFromProfile(request)
      }
      if (
        segments.length === 3 &&
        method === 'POST' &&
        segments[2] === 'upload'
      ) {
        return handleUpload(request)
      }
      if (
        segments.length === 3 &&
        method === 'POST' &&
        segments[2] === 'check'
      ) {
        return handleCheckFile(request)
      }
      if (segments.length === 3 && method === 'DELETE') {
        return handleRemove(segments[2]!)
      }
      if (segments.length === 4 && method === 'POST') {
        if (segments[3] === 'file') {
          return handleReopenFile(segments[2]!, request)
        }
        if (segments[3] === 'name') return handleRename(segments[2]!, request)
        if (segments[3] === 'drafts') {
          return handleStartDraft(segments[2]!, request)
        }
        if (segments[3] === 'combine') return handleCombineDraft(segments[2]!)
        if (segments[3] === 'send') return handleSend(segments[2]!, request)
      }
      if (
        segments.length === 5 &&
        method === 'POST' &&
        segments[3] === 'send' &&
        segments[4] === 'preview'
      ) {
        return handlePreviewSending(segments[2]!, request)
      }
      if (segments.length === 3 && method === 'GET') {
        return handleGetDocument(segments[2]!)
      }
      if (
        segments.length === 5 &&
        method === 'GET' &&
        segments[3] === 'versions'
      ) {
        return handleGetVersion(segments[2]!, segments[4]!)
      }
      if (
        segments.length === 6 &&
        method === 'GET' &&
        segments[3] === 'versions' &&
        segments[5] === 'download'
      ) {
        return handleDownloadVersion(segments[2]!, segments[4]!)
      }
      if (
        segments.length === 4 &&
        method === 'POST' &&
        segments[3] === 'edits'
      ) {
        return handleEditDocument(segments[2]!, request)
      }
      if (
        segments.length === 4 &&
        method === 'POST' &&
        segments[3] === 'restore'
      ) {
        return handleRestoreDocument(segments[2]!, request)
      }
      if (
        segments.length === 5 &&
        method === 'POST' &&
        segments[3] === 'combine' &&
        segments[4] === 'save'
      ) {
        return handleSaveDraftCombined(segments[2]!, request)
      }
      if (method === 'POST' && segments[3] === 'returned-draft') {
        if (segments.length === 4) {
          return handleReviewReturnedDraft(segments[2]!, request)
        }
        if (segments.length === 5 && segments[4] === 'save') {
          return handleSaveReturnedDraft(segments[2]!, request)
        }
        if (segments[4] === 'combine') {
          if (segments.length === 5) {
            return handleCombineReturnedDraft(segments[2]!, request)
          }
          if (segments.length === 6 && segments[5] === 'save') {
            return handleSaveCombinedDraft(segments[2]!, request)
          }
        }
      }
      if (
        segments.length === 4 &&
        method === 'GET' &&
        segments[3] === 'compare'
      ) {
        return handleCompareDocument(segments[2]!, url)
      }
      if (
        segments.length === 4 &&
        method === 'GET' &&
        segments[3] === 'history'
      ) {
        return handleGetHistory(segments[2]!)
      }
      if (
        segments.length === 4 &&
        method === 'POST' &&
        segments[3] === 'milestones'
      ) {
        return handleAddMilestone(segments[2]!, request)
      }
      if (
        segments.length === 4 &&
        method === 'GET' &&
        segments[3] === 'receipt'
      ) {
        return handleGetReceipt(segments[2]!, url)
      }
      if (
        segments.length === 5 &&
        method === 'POST' &&
        segments[3] === 'receipt' &&
        segments[4] === 'verify'
      ) {
        return handleVerifyReceipt(segments[2]!, request)
      }
      if (
        segments.length === 4 &&
        method === 'GET' &&
        segments[3] === 'semantic-compare'
      ) {
        return handleSemanticCompare(segments[2]!, url)
      }
      if (
        segments.length === 4 &&
        method === 'GET' &&
        segments[3] === 'blame'
      ) {
        return handleBlameDocument(segments[2]!, url)
      }
    }

    return errorResponse(404, 'Not found.', 'not_found')
  }

  return {
    async fetch(request: Request) {
      try {
        return await route(request)
      } catch (error) {
        if (isTrackerRefusalError(error)) {
          return trackerRefusalResponse(error)
        }
        if (isVersionStoreErrorLike(error)) {
          return persistenceErrorResponse(error)
        }
        return errorResponse(
          500,
          'The playground request failed.',
          'internal_error',
        )
      }
    },
  }
}
