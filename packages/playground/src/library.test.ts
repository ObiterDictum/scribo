import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBlankDocx, createSyntheticDocx } from '@scribo/ooxml'

import { createPlaygroundApp, type PlaygroundApp } from './app'
import { onlyFromHere } from './local-requests'

const changedDocx = () => createSyntheticDocx([{ text: 'Changed in Word.' }])

const folders: string[] = []

function newFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'scribo-library-'))
  folders.push(folder)
  return folder
}

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true })
  }
})

type Payload = {
  documentId: string
  title: string
  version: { versionId: string; reason: string | null }
  versions: { versionId: string }[]
}

async function send(
  app: PlaygroundApp,
  path: string,
  init?: RequestInit,
  // oxlint-disable-next-line typescript/no-explicit-any
): Promise<{ status: number; body: any }> {
  const response = await app.fetch(
    new Request(`http://localhost/api/documents${path}`, init),
  )
  return { status: response.status, body: await response.json() }
}

const post = (value: unknown): RequestInit => ({
  method: 'POST',
  body: JSON.stringify(value),
})

const file = (bytes: Uint8Array, name = 'Lease.docx'): RequestInit => ({
  method: 'POST',
  headers: { 'x-filename': name },
  body: new Uint8Array(bytes),
})

async function open(app: PlaygroundApp, bytes: Uint8Array) {
  const { body } = await send(app, '/upload', file(bytes))
  return body as Payload
}

describe('documents kept on this computer', () => {
  it('brings back documents, versions and milestones after a restart', async () => {
    const folder = newFolder()
    const first = createPlaygroundApp(folder)
    const doc = await open(first, await createBlankDocx())
    await send(first, `/${doc.documentId}/file`, file(await changedDocx()))
    await send(
      first,
      `/${doc.documentId}/milestones`,
      post({ versionId: 'ver_2', type: 'sent', label: 'Sent' }),
    )
    const before = await send(first, `/${doc.documentId}/history`)

    const second = createPlaygroundApp(folder)
    const after = await send(second, `/${doc.documentId}/history`)

    expect(after.body).toEqual(before.body)
    expect(after.body.isValid).toBe(true)
    expect(after.body.versions).toHaveLength(2)
    const listed = await send(second, '')
    expect(listed.body.documents[0].title).toBe('Lease')

    // The next version carries on from the last one.
    const next = await send(
      second,
      `/${doc.documentId}/file`,
      file(await createBlankDocx()),
    )
    expect(next.body.version.versionId).toBe('ver_3')
  })

  it('leaves a damaged document alone and still opens the others', async () => {
    const folder = newFolder()
    const first = createPlaygroundApp(folder)
    const good = await open(first, await createBlankDocx())
    const bad = await open(first, await createBlankDocx())
    writeFileSync(join(folder, bad.documentId, '1.json'), '{')

    const warn = console.warn
    console.warn = () => undefined
    const second = createPlaygroundApp(folder)
    console.warn = warn

    const { body } = await send(second, '')
    expect(body.documents.map((item: Payload) => item.documentId)).toEqual([
      good.documentId,
    ])
    expect(readdirSync(join(folder, bad.documentId))).toContain('1.docx')
  })

  it('will not overwrite a version saved by another copy of the app', async () => {
    const folder = newFolder()
    const first = createPlaygroundApp(folder)
    const doc = await open(first, await createBlankDocx())
    const second = createPlaygroundApp(folder)
    const changed = file(await changedDocx())
    const saved = await send(first, `/${doc.documentId}/file`, changed)
    const refused = await send(second, `/${doc.documentId}/file`, changed)

    expect(saved.status).toBe(200)
    expect(refused.status).toBe(500)
    const { body } = await send(second, `/${doc.documentId}`)
    expect(body.versions).toHaveLength(1)
  })

  it('removes a document and its versions', async () => {
    const folder = newFolder()
    const app = createPlaygroundApp(folder)
    const doc = await open(app, await createBlankDocx())
    await send(app, `/${doc.documentId}`, { method: 'DELETE' })

    expect(readdirSync(folder)).toEqual([])
    expect((await send(app, `/${doc.documentId}`)).status).toBe(404)
  })
})

describe('opening a file again', () => {
  it('adds a version only if the file was changed', async () => {
    const app = createPlaygroundApp()
    const bytes = await createBlankDocx()
    const doc = await open(app, bytes)
    const same = await send(app, `/${doc.documentId}/file`, file(bytes))
    expect(same.body.versions).toHaveLength(1)

    const changed = await send(
      app,
      `/${doc.documentId}/file`,
      file(await changedDocx()),
    )
    expect(changed.body.versions).toHaveLength(2)
    expect(changed.body.version.reason).toBe('Changed outside Scribo')
  })

  it('names a document after the file it is saved as', async () => {
    const app = createPlaygroundApp()
    const { body: doc } = await send(app, '/blank', post({}))
    const renamed = await send(
      app,
      `/${doc.documentId}/name`,
      post({ filename: 'Supply agreement.docx' }),
    )
    expect(renamed.body.title).toBe('Supply agreement')
    expect((await send(app, `/${doc.documentId}`)).body.title).toBe(
      'Supply agreement',
    )
  })

  it('keeps separate drafts, and combines them after a restart', async () => {
    const folder = newFolder()
    const terms = [
      'The fee is ten pounds per month.',
      'The term is two years from signature.',
    ]
    const main = await open(
      createPlaygroundApp(folder),
      await createSyntheticDocx(terms),
    )
    const author = { id: 'dana', name: 'Dana' }
    const start = async (app: PlaygroundApp) =>
      (await send(app, `/${main.documentId}/drafts`, post({ author })))
        .body as Payload
    const draft = await start(createPlaygroundApp(folder))
    expect(draft.title).toBe('Lease (Dana’s draft)')
    expect((await start(createPlaygroundApp(folder))).title).toBe(
      'Lease (Dana’s draft 2)',
    )

    const app = createPlaygroundApp(folder)
    const change = async (id: string, from: string, to: string) => {
      const bytes = await createSyntheticDocx(
        terms.map((line) => line.replace(from, to)),
      )
      expect((await send(app, `/${id}/file`, file(bytes))).status).toBe(200)
    }
    const history = async (id: string) =>
      (await send(app, `/${id}/history`)).body
    expect((await history(draft.documentId)).draftOf).toMatchObject({
      documentTitle: 'Lease',
      startedFrom: 1,
      combinedInto: null,
      hasNewChanges: false,
    })
    await change(main.documentId, 'ten', 'twelve')
    await change(draft.documentId, 'two', 'three')
    expect((await history(main.documentId)).drafts).toMatchObject([
      { draftId: draft.documentId, hasNewChanges: true },
      { hasNewChanges: false },
    ])

    const { combined } = (
      await send(app, `/${draft.documentId}/combine`, { method: 'POST' })
    ).body
    expect(combined).not.toHaveProperty('bytes')
    const save = (choices: unknown) =>
      send(
        app,
        `/${draft.documentId}/combine/save`,
        post({
          draftVersionId: combined.draftVersionId,
          currentVersionId: combined.currentVersionId,
          choices,
        }),
      )
    expect((await save({ nonsense: 'maybe' })).status).toBe(400)
    const saved = await save({})
    expect(saved.status).toBe(200)
    expect(saved.body.documentId).toBe(main.documentId)
    expect(saved.body.versions).toHaveLength(3)
    expect(saved.body.version.reason).toBe('Combined with Lease (Dana’s draft)')
    expect(
      saved.body.summary.paragraphs
        .map(({ text }: { text: string }) => text)
        .filter(Boolean),
    ).toEqual([
      terms[0]!.replace('ten', 'twelve'),
      terms[1]!.replace('two', 'three'),
    ])
    expect((await save({})).status).toBe(409)

    const again = createPlaygroundApp(folder)
    const listed = (await send(again, `/${main.documentId}/history`)).body
    expect(listed.drafts[0]).toMatchObject({
      combinedInto: 3,
      hasNewChanges: false,
    })
    // A draft outlives its document, as one like any other.
    await send(again, `/${main.documentId}`, { method: 'DELETE' })
    const left = await send(again, `/${draft.documentId}/history`)
    expect(left.status).toBe(200)
    expect(left.body.draftOf).toBeNull()
  })
})

describe('who can reach the documents', () => {
  const answer = async (url: string, origin?: string, hosts?: string[]) => {
    const handler = onlyFromHere(async () => new Response('ok'), hosts)
    const headers = origin === undefined ? undefined : { origin }
    return (await handler(new Request(url, { headers }))).status
  }

  it('answers this computer and refuses other websites', async () => {
    expect(await answer('http://localhost:4173/')).toBe(200)
    expect(
      await answer('http://127.0.0.1:4173/', 'http://127.0.0.1:4173'),
    ).toBe(200)
    expect(await answer('http://localhost:4173/', 'https://evil.test')).toBe(
      403,
    )
    expect(await answer('http://localhost:4173/', 'null')).toBe(403)
    expect(await answer('http://evil.test:4173/')).toBe(403)
    expect(
      await answer('http://desk.test/', 'https://desk.test', ['desk.test']),
    ).toBe(200)
  })
})
