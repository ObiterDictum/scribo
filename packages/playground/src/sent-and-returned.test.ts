import { describe, expect, it } from 'bun:test'
import JSZip from 'jszip'

import {
  createSyntheticDocx,
  parseDocx,
  readFileId,
  serialiseDocx,
} from '@scribo/ooxml'
import {
  createMemoryFiles,
  createRecoveryCode,
  openLibrary,
  readHistoryFile,
  writeHistoryFile,
  type OwnLibrary,
} from 'stet'

import { createPlaygroundApp } from './app'
import type { ReturnedCheck } from './returned-copies'
import type { SentSummary } from './sent-copies'

const FEE = 'The fee is ten pounds per month, payable on the first day.'
const TERM = 'The term is two years from the date of signature by both sides.'
const NOTICE = 'Either side may end this agreement by one month of notice.'

const docx = async (...paragraphs: string[]) =>
  new Uint8Array(await createSyntheticDocx(paragraphs))

type Opened = {
  documentId: string
  title: string
  version: { versionId: string; reason: string | null }
  versions: { versionId: string }[]
}
type Checked =
  | { result: 'new' }
  | { result: 'maybe'; documentId: string; sendings: SentSummary[] }
  | { result: 'returned'; documentId: string; check: ReturnedCheck }

async function start(name = 'Anna') {
  const library = await openLibrary(createMemoryFiles())
  await library.setPersonName(name)
  await library.encrypt({ recoveryCode: await createRecoveryCode() })
  const app = await createPlaygroundApp(library)
  const post = (path: string, body: unknown) =>
    app.fetch(
      new Request(`http://localhost/api/documents${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    )
  const upload = (
    path: string,
    bytes: Uint8Array,
    fields: Record<string, string> = {},
    filename = 'Lease.docx',
  ) => {
    const form = new FormData()
    form.append('file', new File([new Uint8Array(bytes)], filename))
    for (const [key, value] of Object.entries(fields)) form.append(key, value)
    return app.fetch(
      new Request(`http://localhost/api/documents${path}`, {
        method: 'POST',
        body: form,
      }),
    )
  }
  const open = async (bytes: Uint8Array, filename?: string) =>
    (await (await upload('/upload', bytes, {}, filename)).json()) as Opened
  const saveOn = async (doc: Opened, bytes: Uint8Array) =>
    (await (
      await upload(`/${doc.documentId}/returned-draft/save`, bytes, {
        baseVersionId: doc.versions.at(-1)!.versionId,
      })
    ).json()) as Opened
  const send = async (doc: Opened, options: Record<string, unknown> = {}) => {
    const response = await post(`/${doc.documentId}/send`, {
      included: 'document',
      versionIds: [doc.version.versionId],
      recipients: ['Smith & Co'],
      ...options,
    })
    expect(response.status).toBe(200)
    return new Uint8Array(await response.arrayBuffer())
  }
  const check = async (
    bytes: Uint8Array,
    filename?: string,
    fields?: Record<string, string>,
  ) =>
    (await (await upload('/check', bytes, fields, filename)).json()) as Checked
  const returned = async (...args: Parameters<typeof check>) => {
    const checked = await check(...args)
    if (checked.result !== 'returned') throw new Error(checked.result)
    return checked
  }
  return { library, app, post, upload, open, saveOn, send, check, returned }
}

async function reworded(bytes: Uint8Array, from: string, to: string) {
  const document = await parseDocx(bytes)
  const part = document.sourceParts.get('word/document.xml')!
  if (part.kind !== 'xml') throw new Error('Not a document.')
  const xml = new TextDecoder().decode(part.originalPayload)
  expect(xml).toContain(from)
  part.originalPayload = new TextEncoder().encode(xml.replaceAll(from, to))
  delete part.overlay
  return new Uint8Array(await serialiseDocx(document))
}

const sentOf = async (library: OwnLibrary, { documentId }: Opened) =>
  library.sent.listSent(documentId)

describe('sending a document', () => {
  it('sends the version alone, marked so that it is known again', async () => {
    const { library, app, open, send } = await start()
    const original = await docx(FEE, TERM)
    const doc = await open(original)
    const bytes = await send(doc, {
      recipients: ['Smith & Co', ' '],
      note: ' First draft ',
    })
    const [record, ...others] = await sentOf(library, doc)
    expect(others).toEqual([])
    expect(record).toMatchObject({
      versionId: doc.version.versionId,
      included: 'document',
      recipients: ['Smith & Co'],
      note: 'First draft',
      fileName: 'Lease.docx',
      authorName: 'Anna',
    })
    const document = await parseDocx(bytes)
    expect(readFileId(document)).toBe(record!.fileId!)
    const history = await app.fetch(
      new Request(`http://localhost/api/documents/${doc.documentId}/history`),
    )
    const { sent, versions } = (await history.json()) as {
      sent: SentSummary[]
      versions: unknown[]
    }
    expect(versions).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('fileId')
    expect(sent[0]).toMatchObject({ recipients: ['Smith & Co'] })
  })

  it('never puts who it went to in the file', async () => {
    const { open, saveOn, send, post } = await start()
    const first = await open(await docx(FEE, TERM))
    const doc = await saveOn(first, await docx(FEE, TERM, NOTICE))
    const secret = { recipients: ['Hidden Recipient'], note: 'Hidden note' }
    await send(doc, secret)
    const files = [
      await send(doc, secret),
      await send(doc, { ...secret, included: 'full-history' }),
    ]
    for (const bytes of files) {
      const zip = await JSZip.loadAsync(bytes)
      const seen = await Promise.all(
        Object.values(zip.files).map((part) => part.async('string')),
      )
      expect(seen.join()).not.toContain('Hidden')
    }
    const refused = await post(`/${doc.documentId}/send`, {
      included: 'document',
      versionIds: [doc.version.versionId],
      recipients: [' '],
    })
    expect(refused.status).toBe(400)
  })

  it('sends only the versions chosen, and says what is inside first', async () => {
    const { open, saveOn, send, post } = await start()
    const first = await open(await docx(FEE))
    const second = await saveOn(first, await docx(FEE, 'Withheld wording.'))
    const third = await saveOn(second, await docx(FEE, TERM))
    const ids = third.versions.map(({ versionId }) => versionId)
    const chosen = {
      included: 'chosen-versions',
      versionIds: [ids[2], ids[0]],
    }
    const preview = await post(`/${third.documentId}/send/preview`, chosen)
    expect(await preview.json()).toEqual({
      versions: [ids[0], ids[2]].map((versionId) => ({
        versionId,
        comments: 0,
        trackedChanges: 0,
      })),
    })
    const history = await readHistoryFile(await send(third, chosen))
    expect(history.versions.map(({ meta }) => meta.versionId)).toEqual([
      ids[0]!,
      ids[2]!,
    ])
    expect(history.versions[1]!.meta.leftOutBefore?.count).toBe(1)
    const unknown = await post(`/${third.documentId}/send/preview`, {
      included: 'chosen-versions',
      versionIds: ['nope'],
    })
    expect(unknown.status).toBe(400)
  })

  it('can note that a downloaded file was already sent', async () => {
    const { library, open, post, returned } = await start()
    const original = await docx(FEE, TERM)
    const doc = await open(original)
    const response = await post(`/${doc.documentId}/send`, {
      included: 'document',
      versionIds: [doc.version.versionId],
      recipients: ['Smith & Co'],
      alreadySent: true,
    })
    expect(response.headers.get('content-type')).toContain('json')
    expect((await sentOf(library, doc))[0]!.fileId).toBeNull()
    expect((await returned(original)).check.outcome).toBe('identical')
  })
})

describe('a Word file that comes back', () => {
  it('is known when unchanged, whatever it is called', async () => {
    const { open, send, returned } = await start()
    const doc = await open(await docx(FEE, TERM))
    const { documentId, check } = await returned(
      await send(doc),
      'Copy (2).docx',
    )
    expect(documentId).toBe(doc.documentId)
    expect(check.outcome).toBe('identical')
    expect(check.sendings.map(({ recipients }) => recipients)).toEqual([
      ['Smith & Co'],
    ])
  })

  it('shows what changed since it was sent, and to whom that copy went', async () => {
    const { open, saveOn, send, returned } = await start()
    const doc = await open(await docx(FEE, TERM))
    await send(doc, { recipients: ['Jones LLP'] })
    const sent = await send(doc)
    await saveOn(doc, await docx(FEE, TERM, NOTICE))
    const { check } = await returned(await reworded(sent, 'ten', 'nine'))
    expect(check.outcome).toBe('changed')
    expect(check.review.base.versionId).toBe(doc.version.versionId)
    expect(check.review.untrackedChanges.map(({ toText }) => toText)).toEqual([
      FEE.replace('ten', 'nine'),
    ])
    expect(check.sendings.flatMap(({ recipients }) => recipients)).toEqual([
      'Smith & Co',
    ])
  })

  it('is not called unchanged when only the wording is the same', async () => {
    const { open, send, returned } = await start()
    const doc = await open(await docx(FEE, TERM))
    const again = await reworded(await send(doc), '<w:r>', '<w:r><w:rPr/>')
    expect((await returned(again)).check.outcome).toBe('same-wording')
  })

  it('is compared with what they sent last time, on the next return', async () => {
    const { open, saveOn, send, returned } = await start()
    const doc = await open(await docx(FEE, TERM))
    const once = await reworded(await send(doc), 'ten', 'nine')
    const saved = await saveOn(doc, once)
    const twice = await reworded(once, 'two', 'three')
    const { check } = await returned(twice)
    expect(check.review.base.versionId).toBe(saved.version.versionId)
    expect(check.review.untrackedChanges.map(({ toText }) => toText)).toEqual([
      TERM.replace('two', 'three'),
    ])
    expect(check.sendings[0]!.versionId).toBe(doc.version.versionId)
  })

  it('is asked about, not assumed, when it can only be told by its wording', async () => {
    const { open, send, check, upload } = await start()
    const paragraphs = [FEE, TERM, NOTICE, FEE.replace('fee', 'deposit')]
    const doc = await open(await docx(...paragraphs))
    const changed = await docx(
      ...paragraphs.slice(0, 3),
      `${paragraphs[3]} It is returned at the end.`,
    )
    expect(await check(changed)).toEqual({ result: 'new' })
    await send(doc)
    const found = await check(changed)
    expect(found).toMatchObject({
      result: 'maybe',
      documentId: doc.documentId,
      sendings: [{ recipients: ['Smith & Co'] }],
    })
    expect(
      await check(
        await docx(
          'Minutes of a meeting about the garden, which began at noon and was attended by nine members and two guests in all.',
        ),
      ),
    ).toEqual({ result: 'new' })
    const review = (await (
      await upload(`/${doc.documentId}/returned-draft`, changed, {
        baseVersionId: doc.version.versionId,
      })
    ).json()) as ReturnedCheck
    expect(review.outcome).toBe('changed')
    expect(review.sendings).toHaveLength(1)
  })

  it('is pointed out when it was sent from another document', async () => {
    const { open, send, upload } = await start()
    const other = await open(await docx(NOTICE), 'Notice.docx')
    const doc = await open(await docx(FEE, TERM))
    const response = await upload(
      `/${doc.documentId}/returned-draft`,
      await send(other),
    )
    expect(await response.json()).toMatchObject({
      otherDocument: 'Notice',
      sendings: [],
    })
  })
})

describe('a history file that comes back', () => {
  async function sentTo(name: string) {
    const anna = await start('Anna')
    const first = await anna.open(await docx(FEE))
    const doc = await anna.saveOn(first, await docx(FEE, TERM))
    const file = await anna.send(doc, { included: 'full-history' })
    const ben = await start(name)
    const theirs = await ben.open(file, 'Lease.stet')
    return { anna, ben, doc, file, theirs }
  }

  it('opens for someone else, history and all', async () => {
    const { doc, theirs, ben } = await sentTo('Ben')
    expect(theirs.documentId).toBe(doc.documentId)
    expect(theirs.versions).toHaveLength(2)
    expect(await sentOf(ben.library, theirs)).toEqual([])
  })

  it('is checked against yours, with what they added', async () => {
    const { anna, ben, doc, file, theirs } = await sentTo('Ben')
    expect((await anna.returned(file, 'Lease.stet')).check).toMatchObject({
      outcome: 'identical',
      history: { state: 'intact', newVersions: [] },
    })
    const added = await ben.saveOn(
      theirs,
      await docx(FEE.replace('ten', 'nine'), TERM),
    )
    const back = await ben.send(added, { included: 'full-history' })
    const { check } = await anna.returned(back, 'Lease.stet')
    expect(check).toMatchObject({
      outcome: 'changed',
      sendings: [{ recipients: ['Smith & Co'] }],
      history: {
        state: 'intact',
        newVersions: [{ authorName: 'Ben', confirmed: 'someone' }],
      },
    })
    expect(check.review.base.versionId).toBe(doc.version.versionId)

    await anna.saveOn(doc, await docx(FEE, TERM, NOTICE))
    expect((await anna.returned(back, 'Lease.stet')).check.history?.state).toBe(
      'both-changed',
    )

    const saved = await anna.upload(
      `/${doc.documentId}/returned-draft/combine`,
      back,
      { baseVersionId: check.review.base.versionId },
      'Lease.stet',
    )
    expect(saved.status).toBe(200)
  })

  it('is reported if a version you both hold was rewritten', async () => {
    const { anna, file } = await sentTo('Ben')
    const history = await readHistoryFile(file)
    const forge = async (from: number) =>
      new Uint8Array(
        await writeHistoryFile({
          ...history,
          versions: history.versions.map(({ meta, bytes }, index) => {
            const { confirmation: _, ...plain } = meta
            return {
              meta: index >= from ? { ...plain, authorName: 'Eve' } : meta,
              bytes,
            }
          }),
        }),
      )
    for (const from of [0, 1]) {
      const { check } = await anna.returned(await forge(from), 'Lease.stet')
      expect(check.history?.state).toBe('altered')
    }
    const renamed = new Uint8Array(
      await writeHistoryFile({
        ...history,
        versions: history.versions.map(({ meta, bytes }, index) => {
          const { confirmation: _, ...plain } = meta
          return {
            meta: index === 1 ? { ...plain, versionId: 'ver_other' } : meta,
            bytes,
          }
        }),
      }),
    )
    expect(
      (await anna.returned(renamed, 'Lease.stet')).check.history?.state,
    ).toBe('altered')
  })

  it('needs its password', async () => {
    const { open, send, upload, returned } = await start()
    const doc = await open(await docx(FEE, TERM))
    const password = 'long enough to use'
    const file = await send(doc, { included: 'full-history', password })
    const code = async (fields: Record<string, string>) =>
      (
        (await (await upload('/check', file, fields, 'Lease.stet')).json()) as {
          code: string
        }
      ).code
    expect(await code({})).toBe('password_needed')
    expect(await code({ password: 'not the right one' })).toBe('wrong_password')
    expect(
      (await returned(file, 'Lease.stet', { password })).check.outcome,
    ).toBe('identical')
  })
})
