import { createPlaygroundApp } from './app'

const port = Number(process.env.PORT ?? 4173)
const hostname = process.env.HOST ?? '127.0.0.1'
const app = createPlaygroundApp()
const server = Bun.serve({
  port,
  hostname,
  fetch: app.fetch,
})

console.log(`Scribo Playground listening on http://${hostname}:${server.port}`)
