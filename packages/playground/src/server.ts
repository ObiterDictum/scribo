import { homedir } from 'node:os'
import { join } from 'node:path'

import { createPlaygroundApp } from './app'
import { onlyFromHere } from './local-requests'

const port = Number(process.env.PORT ?? 4173)
const hostname = process.env.HOST ?? '127.0.0.1'
const folder = process.env.SCRIBO_FOLDER ?? join(homedir(), '.scribo')
const app = createPlaygroundApp(folder)
const server = Bun.serve({
  port,
  hostname,
  fetch: onlyFromHere(app.fetch, process.env.SCRIBO_HOSTS?.split(',')),
})

console.log(`Scribo Playground listening on http://${hostname}:${server.port}`)
console.log(`Documents are kept in ${folder}`)
