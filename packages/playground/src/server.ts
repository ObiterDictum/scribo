import { homedir } from 'node:os'
import { join } from 'node:path'

import { openLibrary } from 'stet'
import { createFolderFiles, defaultLibraryFolder } from 'stet/node'

import { createPlaygroundApp } from './app'
import { onlyFromHere } from './local-requests'
import { bringOverOldDocuments } from './old-library'

const port = Number(process.env.PORT ?? 4173)
const hostname = process.env.HOST ?? '127.0.0.1'
const folder = defaultLibraryFolder()
const library = await openLibrary(createFolderFiles(folder))
const oldFolder = process.env.SCRIBO_FOLDER ?? join(homedir(), '.scribo')
const broughtOver = await bringOverOldDocuments(oldFolder, library)
const app = await createPlaygroundApp(library)
const server = Bun.serve({
  port,
  hostname,
  fetch: onlyFromHere(app.fetch, process.env.SCRIBO_HOSTS?.split(',')),
})

console.log(`Scribo Playground listening on http://${hostname}:${server.port}`)
console.log(`Documents are kept in ${folder}`)
if (broughtOver > 0) {
  console.log(`Copied ${String(broughtOver)} documents there from ${oldFolder}`)
}
