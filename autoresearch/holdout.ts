/**
 * LOCKED. Scores the final model.ts and model.baseline.ts once on the holdout
 * weeks recorded in holdout.lock (completed 2026 weeks). The loop never runs
 * this. A week already scored is refused, so a later run can only add new
 * weeks (e.g. 14–18 as they finish), on the same frozen model.
 *
 *   npm run ar:holdout                 # the weeks in holdout.lock
 *   npm run ar:holdout -- --weeks=14,15
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { cacheDir, HOLDOUT_SEASON } from './build_views'
import { HERE, readLock, verifyLock } from './lockfile'
import { bootstrapWinRate, loadSplit, metrics, predict, splitFiles, type GradeRecord, type Model } from './metrics'
import type { ScoringInfo } from './view'

/** Weeks the shipping settings were tuned (2–7) and tested (8–11) on, before this project. */
export const PREVIOUSLY_TUNED_WEEKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]

export async function holdoutMain() {
  const lock = readLock()
  const problems = verifyLock(lock)
  if (problems.length) { console.error(`STOP: lock mismatch — ${problems.join('; ')}`); process.exit(2) }
  const arg = process.argv.find((a) => a.startsWith('--weeks='))
  const weeks = arg ? arg.slice(8).split(',').map(Number) : lock.holdout.weeks
  const resultPath = join(HERE, 'holdout_result.json')
  const prior = existsSync(resultPath) ? JSON.parse(readFileSync(resultPath, 'utf8')) as { runs: { weeks: number[] }[] } : { runs: [] }
  const already = weeks.filter((w) => prior.runs.some((r) => r.weeks.includes(w)))
  if (already.length) { console.error(`REFUSED: holdout weeks ${already.join(',')} were already scored`); process.exit(2) }

  const dir = cacheDir(lock.scoringKey)
  const scoring = JSON.parse(readFileSync(join(dir, 'scoring.json'), 'utf8')) as { key: string; settings: Record<string, number> }
  const info: ScoringInfo = { id: scoring.key, pointsPerReception: scoring.settings.rec ?? 0 }
  const split = loadSplit(dir, splitFiles(dir, 'holdout', [HOLDOUT_SEASON], weeks))
  const winner = (await import(join(HERE, 'model.ts'))).project as Model
  const baseline = (await import(join(HERE, 'model.baseline.ts'))).project as Model
  const w = predict(split, winner, info)
  const b = predict(split, baseline, info)
  const slice = (rs: GradeRecord[], keep: (r: GradeRecord) => boolean) => rs.filter(keep)
  const segments = {
    all: (r: GradeRecord) => true,
    previouslyTuned: (r: GradeRecord) => PREVIOUSLY_TUNED_WEEKS.includes(r.week),
    neverUsed: (r: GradeRecord) => !PREVIOUSLY_TUNED_WEEKS.includes(r.week),
  }
  const out: Record<string, unknown> = {}
  for (const [name, keep] of Object.entries(segments)) {
    const ws = slice(w, keep)
    const bs = slice(b, keep)
    if (!ws.length) continue
    const mw = metrics(ws)
    const mb = metrics(bs)
    out[name] = { weeks: [...new Set(ws.map((r) => r.week))].sort((x, y) => x - y), winner: mw, baseline: mb,
      maeChangePct: ((mb.mae - mw.mae) / mb.mae) * 100, winnerBeatsBaselineBootstrap: bootstrapWinRate(ws, bs) }
    console.log(`${name.padEnd(16)} winner MAE ${mw.mae.toFixed(4)}  baseline ${mb.mae.toFixed(4)}  change ${(((mb.mae - mw.mae) / mb.mae) * 100).toFixed(2)}%  ` +
      `after-big-game ${mw.afterBigGame.mae.toFixed(3)} vs ${mb.afterBigGame.mae.toFixed(3)}  coverage ${(mw.coverage * 100).toFixed(2)}% vs ${(mb.coverage * 100).toFixed(2)}%  n=${mw.eligible}`)
  }
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: HERE, encoding: 'utf8' }).trim()
  prior.runs.push({ at: new Date().toISOString(), commit, season: HOLDOUT_SEASON, weeks, ...out } as never)
  writeFileSync(resultPath, JSON.stringify(prior, null, 2) + '\n')
}
