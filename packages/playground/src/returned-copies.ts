import { parseDocx, readFileId, type OoxmlDocument } from '@scribo/ooxml'
import {
  compareHistoryCopies,
  findDraftBase,
  readDocumentViews,
  type DocumentHistory,
  type DocumentLibrary,
  type DocumentHistoryTracker,
  type ReturnedDraftReview,
  type SentRecord,
} from 'stet'
import { docxFormat } from 'stet/docx'

import { findConfirmedVersions, type ConfirmedAs } from './confirmed-versions'
import { summariseSent, type SentSummary } from './sent-copies'

const LOOKS_LIKE_IT = 0.8
const ENOUGH_WORDS = 20

export type ReturnedFile = {
  readonly bytes: Uint8Array
  readonly fileHash: string
  readonly document: OoxmlDocument
  readonly history: DocumentHistory | null
}

export type ReturnedHistory = {
  readonly state: 'intact' | 'both-changed' | 'altered' | 'unclear'
  readonly newVersions: readonly {
    readonly authorName: string
    readonly createdAt: string
    readonly confirmed: ConfirmedAs | null
  }[]
  readonly newMilestones: readonly string[]
}

export type ReturnedCheck = {
  readonly review: ReturnedDraftReview
  readonly outcome: 'identical' | 'same-wording' | 'changed' | 'unclear'
  readonly sendings: readonly SentSummary[]
  readonly comments: { readonly before: number; readonly now: number }
  readonly history: ReturnedHistory | null
  readonly otherDocument: string | null
}

type Match = {
  readonly documentId: string
  readonly knownBy: 'same-file' | 'file-id' | 'history'
  readonly sendings: readonly SentRecord[]
}

export async function matchReturned(
  library: DocumentLibrary,
  file: ReturnedFile,
  preferredId: string | null = null,
): Promise<Match | null> {
  const { fileHash, document, history } = file
  const inOne = (
    records: readonly SentRecord[],
    knownBy: Match['knownBy'],
  ): Match | null => {
    const latest =
      records.find(({ documentId }) => documentId === preferredId) ??
      [...records]
        .sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt))
        .at(-1)
    return latest
      ? {
          documentId: latest.documentId,
          knownBy,
          sendings: records.filter(
            ({ documentId }) => documentId === latest.documentId,
          ),
        }
      : null
  }
  const same = inOne(await library.sent.findSent({ fileHash }), 'same-file')
  if (same) return same
  if (history) {
    const { documentId } = history
    if (!(await library.findDocument(documentId))) return null
    const theirs = new Set(history.versions.map(({ meta }) => meta.versionId))
    const sendings = (await library.sent.listSent(documentId)).filter(
      ({ included, versionIds }) =>
        included !== 'document' && versionIds.every((id) => theirs.has(id)),
    )
    const latest = sendings.at(-1)?.versionId
    return {
      documentId,
      knownBy: 'history',
      sendings: sendings.filter(({ versionId }) => versionId === latest),
    }
  }
  const fileId = readFileId(document)
  return fileId === null
    ? null
    : inOne(await library.sent.findSent({ fileId }), 'file-id')
}

export async function findLookalike(
  library: DocumentLibrary,
  file: ReturnedFile,
): Promise<{
  documentId: string
  title: string
  sendings: readonly SentSummary[]
} | null> {
  const returned = await readDocumentViews(docxFormat, file.bytes)
  const words = returned.current.stories
    .flatMap(({ paragraphs }) => paragraphs.map(({ text }) => text))
    .join(' ')
    .split(/\s+/u)
    .filter(Boolean)
  if (words.length < ENOUGH_WORDS) return null
  let closest: { score: number; found: SentRecord; title: string } | null = null
  let sendings: readonly SentRecord[] = []
  for (const { documentId, title } of (await library.listDocuments())
    .documents) {
    try {
      const sent = await library.sent.listSent(documentId)
      if (sent.length === 0) continue
      const versionIds = new Set(sent.map(({ versionId }) => versionId))
      const versions = await Promise.all(
        [...versionIds].map(async (versionId) => {
          const { meta, bytes } = await library.store.loadVersion(
            documentId,
            versionId,
          )
          return { meta, views: await readDocumentViews(docxFormat, bytes) }
        }),
      )
      const { base } = findDraftBase({
        contentHash: file.fileHash,
        returned,
        versions,
      })
      if (base.score < LOOKS_LIKE_IT || base.score <= (closest?.score ?? 0)) {
        continue
      }
      sendings = sent.filter(({ versionId }) => versionId === base.versionId)
      closest = { score: base.score, found: sendings[0]!, title }
    } catch (error) {
      console.warn(`Could not compare with ${title}:`, error)
    }
  }
  return closest
    ? {
        documentId: closest.found.documentId,
        title: closest.title,
        sendings: sendings.map(summariseSent),
      }
    : null
}

async function compareHistory(
  library: DocumentLibrary,
  history: DocumentHistory,
) {
  const { documentId } = history
  const versions = await library.store.listVersions(documentId)
  const { relation, commonVersionId, newMilestones } =
    await compareHistoryCopies(
      {
        documentId,
        versions: versions.map((meta) => ({ meta })),
        milestones: await library.milestones.listMilestones(documentId),
      },
      history,
    )
  const place = (id: string | null) =>
    versions.findIndex(({ versionId }) => versionId === id)
  const common = place(commonVersionId)
  const metas = history.versions.map(({ meta }) => meta)
  const lastNamed = Math.max(...metas.map(({ versionId }) => place(versionId)))
  const firstSent = Math.min(
    ...(await library.sent.listSent(documentId))
      .filter(({ included }) => included !== 'document')
      .map(({ versionId }) => place(versionId)),
  )
  const isAltered =
    relation === 'unrelated' ||
    (relation === 'diverged' &&
      (lastNamed > common ||
        (Number.isFinite(firstSent) && firstSent > common)))
  const confirmed = await findConfirmedVersions(
    { documentId, versions: metas, milestones: history.milestones },
    library.listPeople,
  )
  const state: ReturnedHistory['state'] = isAltered
    ? 'altered'
    : relation === 'diverged'
      ? 'both-changed'
      : relation === 'unclear'
        ? 'unclear'
        : 'intact'
  return {
    commonVersionId,
    about: {
      state,
      newVersions: metas
        .filter(({ versionId }) => place(versionId) === -1)
        .map(({ versionId, authorName, createdAt }) => ({
          authorName,
          createdAt,
          confirmed: confirmed.versions[versionId] ?? null,
        })),
      newMilestones: newMilestones.map(({ label }) => label),
    } satisfies ReturnedHistory,
  }
}

async function closestCarrying(
  library: DocumentLibrary,
  tracker: DocumentHistoryTracker,
  file: ReturnedFile,
  sent: SentRecord,
) {
  const { documentId, versionId, fileId } = sent
  const versions = await library.store.listVersions(documentId)
  const after = versions.slice(
    versions.findIndex((version) => version.versionId === versionId) + 1,
  )
  const carrying = new Set([versionId])
  for (const version of after) {
    const { bytes } = await library.store.loadVersion(
      documentId,
      version.versionId,
    )
    if (readFileId(await parseDocx(bytes)) === fileId) {
      carrying.add(version.versionId)
    }
  }
  if (carrying.size === 1) return versionId
  const { base } = await tracker.reviewReturnedDraft({
    documentId,
    bytes: file.bytes,
  })
  return base.candidates.find((candidate) => carrying.has(candidate.versionId))!
    .versionId
}

function outcomeOf(
  review: ReturnedDraftReview,
  isSameFile: boolean,
): ReturnedCheck['outcome'] {
  if (isSameFile) return 'identical'
  if (
    review.trackedChanges.length +
      review.settledChanges.length +
      review.untrackedChanges.length +
      review.untrackedMoves.length >
    0
  ) {
    return 'changed'
  }
  return review.complete ? 'same-wording' : 'unclear'
}

export async function checkReturned(
  library: DocumentLibrary,
  tracker: DocumentHistoryTracker,
  documentId: string,
  file: ReturnedFile,
  chosenVersionId: string | null,
): Promise<ReturnedCheck> {
  const found = await matchReturned(library, file, documentId)
  const match = found?.documentId === documentId ? found : null
  const isOwnHistory = file.history?.documentId === documentId
  const history =
    file.history && isOwnHistory
      ? await compareHistory(library, file.history)
      : null

  let baseVersionId = chosenVersionId
  if (baseVersionId === null && match?.knownBy === 'same-file') {
    baseVersionId = match.sendings.at(-1)!.versionId
  } else if (baseVersionId === null && match?.knownBy === 'file-id') {
    baseVersionId = await closestCarrying(
      library,
      tracker,
      file,
      match.sendings[0]!,
    )
  } else if (baseVersionId === null && history) {
    baseVersionId =
      history.about.state === 'altered'
        ? (match?.sendings.at(-1)?.versionId ?? null)
        : history.commonVersionId
  }

  const review = await tracker.reviewReturnedDraft({
    documentId,
    bytes: file.bytes,
    ...(baseVersionId === null ? {} : { baseVersionId }),
  })
  const base = await library.store.loadVersion(
    documentId,
    review.base.versionId,
  )
  const isSameFile =
    base.meta.contentHash === review.contentHash ||
    (match?.knownBy === 'same-file' &&
      match.sendings.some(({ versionId }) => versionId === base.meta.versionId))
  const isGuess = found === null
  const sendings =
    match?.sendings ??
    (isGuess && review.base.match !== 'uncertain'
      ? (await library.sent.listSent(documentId)).filter(
          ({ versionId }) => versionId === base.meta.versionId,
        )
      : [])
  return {
    review,
    outcome: outcomeOf(review, isSameFile),
    sendings: sendings.map(summariseSent),
    comments: {
      before: (await parseDocx(base.bytes)).model.comments.length,
      now: file.document.model.comments.length,
    },
    history: history?.about ?? null,
    otherDocument: found && !match ? await titleOf(library, found) : null,
  }
}

const titleOf = async (library: DocumentLibrary, { documentId }: Match) =>
  (await library.findDocument(documentId))?.title ?? null
