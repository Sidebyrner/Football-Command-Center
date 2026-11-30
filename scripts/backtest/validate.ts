/**
 * `npm run backtest:validate`: learns the tuning, rescoring and hybrid on the
 * 2026 training weeks (as `npm run backtest` does), freezes them, and scores
 * them on the 2025 season, which none of them saw.
 *
 *   npm run backtest:validate                       # 2025 weeks 2–17
 *   npm run backtest:validate -- --weeks=2-14
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TRAIN_WEEKS } from '../../src/backtest/run'
import { loadSnapshot } from '../../src/backtest/snapshot'
import { freeze, validate } from '../../src/backtest/validate'

const args = process.argv.slice(2)
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
const season = Number(flag('season') ?? 2025)
const [from, to] = (flag('weeks') ?? '2-17').split('-').map(Number)
const weeks = Array.from({ length: to! - from! + 1 }, (_, i) => from! + i)

const root = process.cwd()
const commit = (() => {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() } catch { return 'unknown' }
})()
const t = Date.now()
const frozen = freeze(loadSnapshot(join(root, 'backtest-data'), { season: 2026 }), TRAIN_WEEKS)

// The frozen tuning must be the one the 2026 report published, or this isn't validating it.
const published = JSON.parse(readFileSync(join(root, 'reports/backtest-2026.json'), 'utf8')).tuning.tuned
const same = JSON.stringify(JSON.parse(JSON.stringify(frozen.tuning, (_, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x)))) === JSON.stringify(published)
if (!same) throw new Error(`frozen tuning differs from reports/backtest-2026.json:\n${JSON.stringify(frozen.tuning)}\n${JSON.stringify(published)}`)

const results = validate(loadSnapshot(join(root, 'backtest-data'), { season }), frozen, weeks, commit)
mkdirSync(join(root, 'reports'), { recursive: true })
writeFileSync(join(root, `reports/validation-${season}.json`), JSON.stringify(results, null, 2) + '\n')
console.log(`validation done in ${Date.now() - t} ms → reports/validation-${season}.json`)
