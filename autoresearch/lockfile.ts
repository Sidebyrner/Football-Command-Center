/**
 * LOCKED. holdout.lock: the holdout weeks plus a sha256 of every file the
 * loop must not change (grader, view builder, tests, the app code they call)
 * and of the cached data. The grader verifies it on every run and stops on
 * any mismatch.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const LOCK_PATH = join(HERE, 'holdout.lock')

export const LOCKED_FILES = [
  'view.ts', 'build_views.ts', 'build.ts', 'metrics.ts', 'leak_check.ts', 'lockfile.ts',
  'grader.ts', 'grade.ts', 'holdout.ts', 'score_holdout.ts', 'lock.ts', 'model.baseline.ts', 'fetch_data.mjs', 'program.md',
  '__tests__/parity.spec.ts', '__tests__/lookahead.spec.ts', '__tests__/grader.spec.ts',
  // App code the views are built with.
  '../src/backtest/asOfWeek.ts', '../src/backtest/sources.ts',
  '../src/models/player/CommandCenterProjector.ts', '../src/core/CommandCenterProjection.ts', '../src/core/RobustPace.ts',
  '../scripts/preprocess-nflverse.mjs', '../scripts/lib/inSeasonContext.mjs',
]

export interface Lock {
  createdAt: string
  scoringKey: string
  holdout: { season: number; weeks: number[]; note: string }
  files: Record<string, string>
  data: string
}

const sha = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex')

export function hashFiles(): Record<string, string> {
  return Object.fromEntries(LOCKED_FILES.map((f) => [f, sha(readFileSync(join(HERE, f)))]))
}

/** One hash over the data manifest and every cached view/actuals file for a scoring. */
export function hashData(scoringKey: string): string {
  const h = createHash('sha256')
  h.update(readFileSync(join(HERE, 'data/manifest.json')))
  const root = join(HERE, 'data/cache', scoringKey)
  for (const sub of ['views', 'actuals', 'holdout']) {
    const d = join(root, sub)
    if (!existsSync(d)) continue
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n)
      if (!statSync(p).isFile()) continue
      h.update(`${sub}/${n}\n`)
      h.update(readFileSync(p))
    }
  }
  return h.digest('hex')
}

export function readLock(): Lock {
  if (!existsSync(LOCK_PATH)) throw new Error('STOP: autoresearch/holdout.lock is missing')
  return JSON.parse(readFileSync(LOCK_PATH, 'utf8')) as Lock
}

/** Every mismatch between the lock and the tree; empty when clean. */
export function verifyLock(lock: Lock = readLock()): string[] {
  const problems: string[] = []
  const now = hashFiles()
  for (const f of LOCKED_FILES) if (lock.files[f] !== now[f]) problems.push(`${f} changed`)
  for (const f of Object.keys(lock.files)) if (!(f in now)) problems.push(`${f} no longer locked`)
  if (lock.data !== hashData(lock.scoringKey)) problems.push(`cached data for ${lock.scoringKey} changed`)
  return problems
}

export function writeLock(scoringKey: string, holdout: Lock['holdout']): Lock {
  const lock: Lock = { createdAt: new Date().toISOString(), scoringKey, holdout, files: hashFiles(), data: hashData(scoringKey) }
  writeFileSync(LOCK_PATH, JSON.stringify(lock, null, 2) + '\n')
  return lock
}
