import { readFile } from 'node:fs/promises'
import preact from '@preact/preset-vite'
import { defineConfig, type Connect, type Plugin } from 'vite'

/** Lokálně: /api/live běží stejným kódem jako na Vercelu, /api/data čte složku web-data. */
const handler: Connect.NextHandleFunction = async (req, res, next) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (!url.pathname.startsWith('/api/')) return next()
  const load = (name: string) => import(new URL(`./api/${name}.ts`, import.meta.url).href)
  res.setHeader('content-type', 'application/json')
  try {
    if (url.pathname === '/api/data') {
      const { FILE_PATTERN } = await load('data')
      const file = url.searchParams.get('f') ?? ''
      if (!FILE_PATTERN.test(file)) throw new Error('neznámý soubor')
      res.end(await readFile(new URL(`../web-data/${file}.json`, import.meta.url)))
    } else {
      const response: Response = await (await load('live')).GET(new Request(url))
      res.statusCode = response.status
      res.end(await response.text())
    }
  } catch (e) {
    res.statusCode = 500
    res.end(JSON.stringify({ error: String(e) }))
  }
}
const localApi = (): Plugin => ({
  name: 'local-api',
  configureServer: server => { server.middlewares.use(handler) },
  configurePreviewServer: server => { server.middlewares.use(handler) },
})

export default defineConfig({
  plugins: [preact(), localApi()],
  server: { port: 5180 },
  build: { target: 'es2022' },
})
