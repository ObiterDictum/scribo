import {
  createRecoveryCode,
  findBackups,
  isTrackerRefusalError,
  openLibrary,
  restoreBackup,
  type BackupPlaces,
  type ComputerKeys,
  type LibraryFiles,
  type OwnLibrary,
} from 'stet'

import { createPlaygroundApp, type PlaygroundApp } from './app'
import {
  bringOverOldDocuments,
  deleteOldDocuments,
  oldDocumentsIn,
} from './old-library'

const MAX_BODY = 10_000
const BACKUP_DELAY = 2_000
const BACKUP_EVERYTHING_EVERY = 60 * 60 * 1_000

const isLocked = (error: unknown) =>
  isTrackerRefusalError(error) && error.code === 'library_locked'

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

async function fieldsIn(request: Request) {
  const body = await request.text()
  let fields: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(body.slice(0, MAX_BODY))
    if (typeof parsed === 'object' && parsed) fields = { ...parsed }
  } catch {
    // Then every field is missing.
  }
  return (name: string) => {
    const value = fields[name]
    return typeof value === 'string' ? value : ''
  }
}

/**
 * Stands in front of the app: lets nobody at the documents while the library is
 * locked, and answers what is asked about its encryption.
 */
export async function createLibraryDoor(options: {
  readonly files: LibraryFiles
  readonly computerKeys: ComputerKeys | null
  /** Where Scribo kept documents before there was a library. */
  readonly oldFolder: string
  readonly backupPlaces: BackupPlaces
  suggestBackupFolders(): Promise<readonly string[]>
  /** How long after a change to back it up, as more often follow. */
  readonly backupDelay?: number
}): Promise<PlaygroundApp> {
  const { files, computerKeys, oldFolder, backupPlaces } = options
  // Serves the page itself while there are no documents to show.
  const empty = await createPlaygroundApp()
  let opened: { library: OwnLibrary; app: PlaygroundApp } | null = null

  async function open(recoveryCode?: string) {
    const library = await openLibrary(files, {
      computerKeys,
      backupPlaces,
      ...(recoveryCode === undefined ? {} : { recoveryCode }),
    })
    await bringOverOldDocuments(oldFolder, library)
    opened = { library, app: await createPlaygroundApp(library) }
    // Whatever changed while Scribo was not running, or was not backed up.
    void backUp(true)
  }

  /** Why the last backup did not work, if it did not. */
  let backupProblem: string | null = null
  let waiting: ReturnType<typeof setTimeout> | undefined

  async function backUp(everything: boolean) {
    if (!opened) return
    try {
      await opened.library.backup.run({ everything })
      backupProblem = null
    } catch (error) {
      backupProblem = error instanceof Error ? error.message : String(error)
    }
  }

  function backUpSoon() {
    clearTimeout(waiting)
    waiting = setTimeout(
      () => void backUp(false),
      options.backupDelay ?? BACKUP_DELAY,
    )
  }

  // Other apps change the library too.
  setInterval(() => void backUp(true), BACKUP_EVERYTHING_EVERY).unref()

  await open().catch((error: unknown) => {
    if (!isLocked(error)) throw error
  })

  async function describe({ library }: { library: OwnLibrary }) {
    const key = await library.keyFor('scribo unsaved edits')
    return json({
      isLocked: false,
      isEncrypted: await library.isEncrypted(),
      opensByItself: computerKeys !== null,
      unsavedEditsKey: key && Buffer.from(key).toString('base64'),
      oldCopies: oldDocumentsIn(oldFolder).length,
      oldFolder,
      backup: await describeBackup(library),
    })
  }

  async function describeBackup(library: OwnLibrary) {
    const status = await library.backup.status()
    return status && { ...status, problem: backupProblem }
  }

  async function findAllBackups(folder: string) {
    const folders = folder ? [folder] : await options.suggestBackupFolders()
    const found = await Promise.all(
      folders.map(async (each) => findBackups(backupPlaces, each)),
    )
    return found.flat()
  }

  async function answer(what: string, request: Request): Promise<Response> {
    if (what === '' && request.method === 'GET') {
      return opened ? describe(opened) : json({ isLocked: true })
    }
    if (request.method !== 'POST') return json({ error: 'Not found.' }, 404)
    const field = await fieldsIn(request)
    if (what === 'unlock') {
      if (!opened) await open(field('recoveryCode'))
      return json({})
    }
    if (!opened) return json({ error: 'The library is locked.' }, 423)
    const { library } = opened
    switch (what) {
      case 'new-code':
        return json({ recoveryCode: await createRecoveryCode() })
      case 'encrypt':
        await library.encrypt({ recoveryCode: field('recoveryCode') })
        return json({})
      case 'check-code':
        return json({
          isRight: await library.checkRecoveryCode(field('recoveryCode')),
        })
      case 'replace-code':
        await library.replaceRecoveryCode(field('recoveryCode'))
        return json({})
      case 'delete-old-copies':
        return json({ left: await deleteOldDocuments(oldFolder, library) })
      case 'backup-folders':
        return json({ folders: await options.suggestBackupFolders() })
      case 'start-backup':
        await library.backup.setUp({ folder: field('folder').trim() })
        backupProblem = null
        return json({})
      case 'back-up-now':
        await backUp(true)
        return json({ problem: backupProblem })
      case 'stop-backup':
        await library.backup.turnOff()
        backupProblem = null
        return json({})
      case 'deleted':
        return json({ documents: await library.backup.listDeleted() })
      case 'bring-back':
        await library.backup.restoreDeleted(field('key'))
        return json({})
      case 'delete-for-good':
        await library.backup.deleteForGood(field('key'))
        return json({})
      case 'find-backups':
        return json({ backups: await findAllBackups(field('folder').trim()) })
      case 'restore':
        return json(
          await restoreBackup({
            places: backupPlaces,
            from: { folder: field('folder'), name: field('name') },
            to: library,
            recoveryCode: field('recoveryCode'),
          }),
        )
      default:
        return json({ error: 'Not found.' }, 404)
    }
  }

  return {
    async fetch(request) {
      const { pathname } = new URL(request.url)
      const about = /^\/api\/library(?:\/([a-z-]+))?$/.exec(pathname)
      if (!about) {
        if (opened) {
          const response = await opened.app.fetch(request)
          if (request.method !== 'GET') backUpSoon()
          return response
        }
        return pathname.startsWith('/api/') && pathname !== '/api/health'
          ? json(
              { error: 'The library is locked.', code: 'library_locked' },
              423,
            )
          : empty.fetch(request)
      }
      try {
        const response = await answer(about[1] ?? '', request)
        if (about[1] && !about[1].includes('back')) backUpSoon()
        return response
      } catch (error) {
        // Another app encrypted it, and this one cannot get at the key.
        if (isLocked(error)) {
          opened = null
          return json({ isLocked: true })
        }
        if (isTrackerRefusalError(error)) {
          return json({ error: error.message, code: error.code }, 422)
        }
        console.error(error)
        return json({ error: 'That did not work. Nothing was changed.' }, 500)
      }
    },
  }
}
