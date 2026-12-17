/**
 * Runs the Toilet Bowl function inside `vite dev`, so the hub works locally
 * without the Netlify CLI. State goes to `.bowl-dev/state.json` (git-ignored);
 * sign-in links come back in the claim response instead of an email, and
 * `?now=<epoch ms>` on a request fakes the clock to test kickoff locks.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

const ROUTE = '/.netlify/functions/toilet-bowl'

export function devBowlPlugin(root: string): Plugin {
  const file = path.join(root, '.bowl-dev', 'state.json')
  const read = async (): Promise<Record<string, unknown>> => {
    try { return JSON.parse(await fs.readFile(file, 'utf8')) } catch { return {} }
  }
  // Every write rewrites the whole file, so writes take turns; otherwise two at
  // once each start from the same file and the later one drops the other's key.
  let writes: Promise<void> = Promise.resolve()
  const store = {
    async get<T>(key: string) { await writes; return ((await read())[key] ?? null) as T | null },
    set(key: string, value: unknown) {
      const next = writes.then(async () => {
        const all = await read()
        all[key] = value
        await fs.mkdir(path.dirname(file), { recursive: true })
        await fs.writeFile(file, JSON.stringify(all, null, 2))
      })
      writes = next.catch(() => {})
      return next
    },
  }
  return {
    name: 'fcc-dev-toilet-bowl',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith(ROUTE)) return next()
        // A request the browser drops mid-read (a reload while the server
        // rebuilds) must not take the whole dev server down with it.
        try {
          await serve(req, res)
        } catch (e) {
          if (res.headersSent || res.writableEnded || req.destroyed) return
          res.statusCode = 500
          res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }))
        }
      })

      async function serve(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) {
        const { handleBowl } = await server.ssrLoadModule(path.join(root, 'netlify/lib/toiletBowl.ts'))
        const chunks: Buffer[] = []
        for await (const c of req) chunks.push(c as Buffer)
        const origin = `http://${req.headers.host}`
        const request = new Request(origin + req.url, {
          method: req.method,
          headers: req.headers as Record<string, string>,
          body: ['GET', 'HEAD'].includes(req.method ?? 'GET') ? undefined : Buffer.concat(chunks),
        })
        const response: Response = await handleBowl(request, {
          store,
          env: {
            secret: process.env.TOILET_BOWL_SECRET,
            adminToken: process.env.TOILET_BOWL_ADMIN_TOKEN,
            siteURL: origin,
            leagueID: process.env.TOILET_BOWL_LEAGUE_ID,
            dev: true,
          },
          fetch,
          now: Date.now,
        })
        res.statusCode = response.status
        response.headers.forEach((v, k) => res.setHeader(k, v))
        res.end(Buffer.from(await response.arrayBuffer()))
      }
    },
  }
}
