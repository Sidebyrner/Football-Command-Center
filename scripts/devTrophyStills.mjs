// Dev server only: takes the trophy stills from the capture view
// (src/screens/toiletBowl/trophies/Capture.tsx) and writes them to
// public/trophies/<id>.webp. `vite build` never includes it.
import { promises as fs } from 'node:fs'
import path from 'node:path'

const IDS = new Set(['title', 'bronze', 'plunger', 'flushed', 'fifth', 'sewerRat'])
const MAX = 2 * 1024 * 1024

export function devTrophyStills(root) {
  return {
    name: 'fcc-dev-trophy-stills',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/trophy-still', (req, res) => {
        const id = new URL(req.url ?? '', 'http://dev').searchParams.get('id')
        if (req.method !== 'POST' || !id || !IDS.has(id)) {
          res.statusCode = 400
          res.end('Bad request')
          return
        }
        const chunks = []
        let size = 0
        req.on('data', (c) => {
          size += c.length
          if (size > MAX) req.destroy()
          else chunks.push(c)
        })
        req.on('end', async () => {
          const body = Buffer.concat(chunks)
          // A WebP starts RIFF....WEBP.
          if (body.subarray(0, 4).toString() !== 'RIFF' || body.subarray(8, 12).toString() !== 'WEBP') {
            res.statusCode = 415
            res.end('Not a WebP')
            return
          }
          const dir = path.join(root, 'public', 'trophies')
          await fs.mkdir(dir, { recursive: true })
          await fs.writeFile(path.join(dir, `${id}.webp`), body)
          res.end('ok')
        })
      })
    },
  }
}
