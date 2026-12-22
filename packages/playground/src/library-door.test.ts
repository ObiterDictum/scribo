import { afterEach, describe, expect, it } from 'bun:test'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSyntheticDocx } from '@scribo/ooxml'
import type { ComputerKeys } from 'stet'
import { createBackupPlaces, createFolderFiles } from 'stet/node'

import { createLibraryDoor } from './library-door'

const folders: string[] = []
function newFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'scribo-door-'))
  folders.push(folder)
  return folder
}
afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true })
  }
})

function createKeys(): ComputerKeys {
  const kept = new Map<string, Uint8Array>()
  return {
    read: async (id) => kept.get(id) ?? null,
    keep: async (id, key) => void kept.set(id, key),
    forget: async (id) => void kept.delete(id),
  }
}

async function openDoor(
  folder: string,
  computerKeys: ComputerKeys | null,
  oldFolder = join(folder, 'none'),
  drive?: string,
) {
  const door = await createLibraryDoor({
    files: createFolderFiles(folder),
    computerKeys,
    oldFolder,
    backupPlaces: createBackupPlaces(folder),
    suggestBackupFolders: async () => (drive ? [drive] : []),
    backupDelay: 0,
  })
  // oxlint-disable-next-line typescript/no-explicit-any
  const read = async (response: Response): Promise<any> => ({
    status: response.status,
    body: await response.json(),
  })
  return {
    fetch: door.fetch,
    get: async (path: string) =>
      read(await door.fetch(new Request(`http://localhost${path}`))),
    post: async (path: string, body: unknown = {}) =>
      read(
        await door.fetch(
          new Request(`http://localhost${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
        ),
      ),
    upload: async () =>
      read(
        await door.fetch(
          new Request('http://localhost/api/documents/upload', {
            method: 'POST',
            headers: {
              'content-type': 'application/octet-stream',
              'x-filename': 'Secret deal.docx',
            },
            body: new Uint8Array(
              await createSyntheticDocx([{ text: 'Terms.' }]),
            ),
          }),
        ),
      ),
  }
}

type Door = Awaited<ReturnType<typeof openDoor>>

async function encrypt(door: Door): Promise<string> {
  const { body } = await door.post('/api/library/new-code')
  const { recoveryCode } = body as { recoveryCode: string }
  const { status } = await door.post('/api/library/encrypt', { recoveryCode })
  expect(status).toBe(200)
  return recoveryCode
}

function filesIn(folder: string): string {
  return readdirSync(folder, { recursive: true })
    .map((name) => join(folder, String(name)))
    .filter((path) => statSync(path).isFile())
    .map((path) => readFileSync(path, 'latin1'))
    .join('\n')
}

describe('an encrypted library', () => {
  it('opens by itself where the key is kept', async () => {
    const folder = newFolder()
    const keys = createKeys()
    const door = await openDoor(folder, keys)
    const { body: document } = await door.upload()
    expect(filesIn(folder)).toContain('Secret deal')
    expect((await door.get('/api/library')).body).toMatchObject({
      isEncrypted: false,
      unsavedEditsKey: null,
    })
    await encrypt(door)
    expect(filesIn(folder)).not.toContain('Secret deal')
    const again = await openDoor(folder, keys)
    const { body: library } = await again.get('/api/library')
    expect(library).toMatchObject({ isLocked: false, isEncrypted: true })
    expect(library.unsavedEditsKey).toHaveLength(44)
    const opened = await again.get(`/api/documents/${document.documentId}`)
    expect(opened.body.title).toBe('Secret deal')
  })

  it('shows nothing until the recovery code is given', async () => {
    const folder = newFolder()
    const first = await openDoor(folder, null)
    await first.upload()
    const recoveryCode = await encrypt(first)
    const door = await openDoor(folder, null)
    expect((await door.get('/api/library')).body).toEqual({ isLocked: true })
    expect((await door.get('/api/documents')).status).toBe(423)
    expect((await door.upload()).status).toBe(423)
    expect((await door.post('/api/library/delete-old-copies')).status).toBe(423)
    const page = await door.fetch(new Request('http://localhost/'))
    expect(page.status).toBe(200)
    const { body: other } = await first.post('/api/library/new-code')
    for (const wrong of [other, { recoveryCode: 'no' }, 'no', {}]) {
      const { status, body } = await door.post('/api/library/unlock', wrong)
      expect(status).toBe(422)
      expect(body.code).toBe('wrong_recovery_code')
    }
    await door.post('/api/library/unlock', { recoveryCode })
    expect((await door.get('/api/documents')).body.documents).toHaveLength(1)
  })

  it('checks and replaces the recovery code', async () => {
    const door = await openDoor(newFolder(), createKeys())
    const old = await encrypt(door)
    const isRight = async (recoveryCode: string) =>
      (await door.post('/api/library/check-code', { recoveryCode })).body
        .isRight as boolean
    expect(await isRight(old)).toBe(true)
    const { body } = await door.post('/api/library/new-code')
    await door.post('/api/library/replace-code', body)
    expect(await isRight(old)).toBe(false)
    expect(await isRight(body.recoveryCode)).toBe(true)
  })
})

describe('what is left in the old folder', () => {
  it('is deleted only if the library has all of it', async () => {
    // The old layout, made from what the library itself records.
    const source = newFolder()
    const door = await openDoor(source, null)
    const { body: document } = await door.upload()
    const [name] = readdirSync(join(source, 'documents'))
    const home = join(source, 'documents', name!)
    const [content] = readdirSync(join(home, 'content'))
    const old = newFolder()
    const oldHome = join(old, document.documentId)
    mkdirSync(oldHome)
    cpSync(join(home, 'document.json'), join(oldHome, 'document.json'))
    cpSync(join(home, 'versions/1.json'), join(oldHome, '1.json'))
    cpSync(join(home, 'content', content!), join(oldHome, '1.docx'))
    const broken = join(old, 'doc_00000000-0000-0000-0000-000000000000')
    mkdirSync(broken)
    writeFileSync(join(broken, '2.json'), '{}')

    const opened = await openDoor(newFolder(), createKeys(), old)
    expect((await opened.get('/api/library')).body.oldCopies).toBe(2)
    await encrypt(opened)
    const { body } = await opened.post('/api/library/delete-old-copies')
    expect(body).toEqual({ left: 1 })
    expect(existsSync(oldHome)).toBe(false)
    expect(existsSync(broken)).toBe(true)
    expect(
      (await opened.get(`/api/documents/${document.documentId}`)).status,
    ).toBe(200)
  })
})

describe('a backup', () => {
  const openWithDrive = async (drive: string) =>
    openDoor(newFolder(), createKeys(), undefined, drive)

  /** Backups happen by themselves, a moment after a change. */
  async function until(isDone: () => Promise<boolean>) {
    for (let tries = 0; tries < 200; tries += 1) {
      if (await isDone()) return
      await Bun.sleep(5)
    }
    throw new Error('It did not happen.')
  }

  it('is kept up to date and restored elsewhere', async () => {
    const drive = newFolder()
    const door = await openWithDrive(drive)
    expect(
      (await door.post('/api/library/start-backup', { folder: drive })).body
        .code,
    ).toBe('not_encrypted')
    const recoveryCode = await encrypt(door)
    const { body: suggested } = await door.post('/api/library/backup-folders')
    expect(suggested).toEqual({ folders: [drive] })
    await door.post('/api/library/start-backup', { folder: drive })
    await door.upload()
    await until(async () => {
      const { body } = await door.post('/api/library/find-backups')
      return body.backups[0].documents === 1
    })
    expect((await door.get('/api/library')).body.backup).toMatchObject({
      folder: drive,
      problem: null,
    })

    const other = await openWithDrive(drive)
    const { body } = await other.post('/api/library/find-backups')
    const [found] = body.backups
    const wrong = await other.post('/api/library/restore', found)
    expect(wrong.body.code).toBe('wrong_recovery_code')
    const result = await other.post('/api/library/restore', {
      ...found,
      recoveryCode,
    })
    expect(result.body.restored).toEqual(['Secret deal'])
    expect((await other.get('/api/documents')).body.documents).toHaveLength(1)
    expect((await other.get('/api/library')).body.isEncrypted).toBe(true)
  })

  it('says so when it cannot be reached', async () => {
    const drive = newFolder()
    const door = await openWithDrive(drive)
    await encrypt(door)
    await door.post('/api/library/start-backup', { folder: drive })
    rmSync(drive, { recursive: true })
    const { body } = await door.post('/api/library/back-up-now')
    expect(body.problem).toContain('drive')
    expect((await door.get('/api/library')).body.backup.problem).toBe(
      body.problem,
    )
  })

  it('has deleted documents to bring back, or to delete', async () => {
    const drive = newFolder()
    const door = await openWithDrive(drive)
    await encrypt(door)
    const { body: document } = await door.upload()
    await door.post('/api/library/start-backup', { folder: drive })
    const remove = async () =>
      door.fetch(
        new Request(`http://localhost/api/documents/${document.documentId}`, {
          method: 'DELETE',
        }),
      )
    const deleted = async () =>
      (await door.post('/api/library/deleted')).body.documents
    await remove()
    const [found] = await deleted()
    expect(found.title).toBe('Secret deal')
    await door.post('/api/library/bring-back', found)
    expect((await door.get('/api/documents')).body.documents).toHaveLength(1)
    await remove()
    const [again] = await deleted()
    await door.post('/api/library/delete-for-good', again)
    expect(await deleted()).toEqual([])
  })
})
