import { homedir } from 'node:os'
import { join } from 'node:path'

import {
  createBackupPlaces,
  createFolderFiles,
  defaultLibraryFolder,
  findComputerKeys,
  suggestBackupFolders,
} from 'stet/node'

import { createLibraryDoor } from './library-door'
import { onlyFromHere } from './local-requests'

const port = Number(process.env.PORT ?? 4173)
const hostname = process.env.HOST ?? '127.0.0.1'
const folder = defaultLibraryFolder()
const door = await createLibraryDoor({
  files: createFolderFiles(folder),
  computerKeys: await findComputerKeys(),
  backupPlaces: createBackupPlaces(folder),
  suggestBackupFolders,
  oldFolder: process.env.SCRIBO_FOLDER ?? join(homedir(), '.scribo'),
})
const server = Bun.serve({
  port,
  hostname,
  fetch: onlyFromHere(door.fetch, process.env.SCRIBO_HOSTS?.split(',')),
})

console.log(`Scribo Playground listening on http://${hostname}:${server.port}`)
console.log(`Documents are kept in ${folder}`)
