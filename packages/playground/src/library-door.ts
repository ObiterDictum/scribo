import {
  createRecoveryCode,
  isTrackerRefusalError,
  openLibrary,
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

const isLocked = (error: unknown) =>
  isTrackerRefusalError(error) && error.code === 'library_locked'

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

async function codeIn(request: Request): Promise<string> {
  const body = await request.text()
  if (body.length > MAX_BODY) return ''
  try {
    const { recoveryCode } = JSON.parse(body) as { recoveryCode?: unknown }
    return typeof recoveryCode === 'string' ? recoveryCode : ''
  } catch {
    return ''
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
}): Promise<PlaygroundApp> {
  const { files, computerKeys, oldFolder } = options
  // Serves the page itself while there are no documents to show.
  const empty = await createPlaygroundApp()
  let opened: { library: OwnLibrary; app: PlaygroundApp } | null = null

  async function open(recoveryCode?: string) {
    const library = await openLibrary(files, {
      computerKeys,
      ...(recoveryCode === undefined ? {} : { recoveryCode }),
    })
    await bringOverOldDocuments(oldFolder, library)
    opened = { library, app: await createPlaygroundApp(library) }
  }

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
    })
  }

  async function answer(what: string, request: Request): Promise<Response> {
    if (what === '' && request.method === 'GET') {
      return opened ? describe(opened) : json({ isLocked: true })
    }
    if (request.method !== 'POST') return json({ error: 'Not found.' }, 404)
    if (what === 'unlock') {
      if (!opened) await open(await codeIn(request))
      return json({})
    }
    if (!opened) return json({ error: 'The library is locked.' }, 423)
    const { library } = opened
    switch (what) {
      case 'new-code':
        return json({ recoveryCode: await createRecoveryCode() })
      case 'encrypt':
        await library.encrypt({ recoveryCode: await codeIn(request) })
        return json({})
      case 'check-code':
        return json({
          isRight: await library.checkRecoveryCode(await codeIn(request)),
        })
      case 'replace-code':
        await library.replaceRecoveryCode(await codeIn(request))
        return json({})
      case 'delete-old-copies':
        return json({ left: await deleteOldDocuments(oldFolder, library) })
      default:
        return json({ error: 'Not found.' }, 404)
    }
  }

  return {
    async fetch(request) {
      const { pathname } = new URL(request.url)
      const about = /^\/api\/library(?:\/([a-z-]+))?$/.exec(pathname)
      if (!about) {
        if (opened) return opened.app.fetch(request)
        return pathname.startsWith('/api/') && pathname !== '/api/health'
          ? json(
              { error: 'The library is locked.', code: 'library_locked' },
              423,
            )
          : empty.fetch(request)
      }
      try {
        return await answer(about[1] ?? '', request)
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
