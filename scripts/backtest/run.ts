/**
 * `npm run backtest`: reads the snapshot in backtest-data/, runs the season
 * backtest, writes reports/backtest-2026.json, then renders the HTML report.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runBacktest } from '../../src/backtest/run'
import { loadSnapshot } from '../../src/backtest/snapshot'
import { renderReport } from './render'

const root = process.cwd()
const commit = (() => {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() } catch { return 'unknown' }
})()
const t = Date.now()
const results = runBacktest(loadSnapshot(join(root, 'backtest-data')), commit)
mkdirSync(join(root, 'reports'), { recursive: true })
writeFileSync(join(root, 'reports/backtest-2026.json'), JSON.stringify(results, null, 2) + '\n')
writeFileSync(join(root, 'reports/backtest-2026.html'), renderReport(results))
console.log(`backtest done in ${Date.now() - t} ms → reports/backtest-2026.json, reports/backtest-2026.html`)
