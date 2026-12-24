import {
  OoxmlError,
  parseDocx,
  serialiseDocx,
  writeFileId,
} from '@scribo/ooxml'
import {
  HISTORY_FILE_EXTENSION,
  chooseVersions,
  collectHistory,
  protectHistoryFile,
  sha256Hex,
  writeHistoryFile,
  type DocumentLibrary,
  type SentRecord,
} from 'stet'

export type Included = SentRecord['included']

export type CopyToSend = {
  readonly documentId: string
  readonly included: Included
  readonly versionIds: readonly string[]
  readonly recipients: readonly string[]
  readonly note: string | null
  readonly password: string | null
  readonly alreadySent: boolean
  readonly author: { readonly id: string; readonly name: string } | null
}

export type SentCopy = {
  readonly bytes: Uint8Array
  readonly record: SentRecord
}

export type SentSummary = Pick<
  SentRecord,
  'id' | 'versionId' | 'versionIds' | 'included' | 'recipients' | 'note'
> & { readonly sentAt: string }

export const summariseSent = (record: SentRecord): SentSummary => ({
  id: record.id,
  versionId: record.versionId,
  versionIds: record.versionIds,
  included: record.included,
  recipients: record.recipients,
  note: record.note,
  sentAt: record.sentAt,
})

const nameFor = (title: string, extension: string) =>
  `${title.replace(/[\p{Cc}\\/:*?"<>|…]+/gu, ' ').trim() || 'Document'}.${extension}`

async function withFileId(bytes: Uint8Array) {
  try {
    const fileId = crypto.randomUUID()
    const document = await parseDocx(bytes)
    writeFileId(document, fileId)
    return { bytes: await serialiseDocx(document), fileId }
  } catch (error) {
    if (error instanceof OoxmlError) return { bytes, fileId: null }
    throw error
  }
}

async function contentsOf(library: DocumentLibrary, copy: CopyToSend) {
  const { documentId, included } = copy
  const document = (await library.findDocument(documentId))!
  if (included === 'document') {
    const versionId = copy.versionIds[0]!
    const { bytes } = await library.store.loadVersion(documentId, versionId)
    return {
      versionIds: [versionId],
      fileName: nameFor(document.title, 'docx'),
      ...(copy.alreadySent ? { bytes, fileId: null } : await withFileId(bytes)),
    }
  }
  const whole = await collectHistory(library, document)
  const history =
    included === 'full-history'
      ? whole
      : await chooseVersions(whole, copy.versionIds)
  const file = await writeHistoryFile(history)
  return {
    versionIds: history.versions.map(({ meta }) => meta.versionId),
    fileName: nameFor(document.title, HISTORY_FILE_EXTENSION),
    bytes:
      copy.password === null
        ? file
        : await protectHistoryFile(file, copy.password),
    fileId: null,
  }
}

export async function makeCopyToSend(
  library: DocumentLibrary,
  copy: CopyToSend,
): Promise<SentCopy> {
  const { bytes, versionIds, fileName, fileId } = await contentsOf(
    library,
    copy,
  )
  const author = copy.author ??
    (await library.currentPerson()) ?? { id: 'local-user', name: 'Local user' }
  const record: SentRecord = {
    id: `sent_${crypto.randomUUID()}`,
    documentId: copy.documentId,
    versionId: versionIds.at(-1)!,
    included: copy.included,
    versionIds,
    recipients: [...copy.recipients],
    note: copy.note,
    sentAt: new Date().toISOString(),
    authorId: author.id,
    authorName: author.name,
    fileName,
    fileHash: await sha256Hex(bytes),
    fileId,
  }
  await library.sent.addSent(record)
  return { bytes, record }
}
