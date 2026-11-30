/**
 * `npm run backtest`: reads the snapshot in backtest-data/, runs the season
 * backtest, writes reports/backtest-2026.json, then renders the HTML report
 * (with the 2025 check from reports/validation-2025.json when it exists).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
// The 2025 check, when it has been run (`npm run backtest:validate`, which reads this report's tuning).
const validationPath = join(root, 'reports/validation-2025.json')
const validation = existsSync(validationPath) ? JSON.parse(readFileSync(validationPath, 'utf8')) : undefined
writeFileSync(join(root, 'reports/backtest-2026.html'), renderReport(results, validation))
console.log(`backtest done in ${Date.now() - t} ms → reports/backtest-2026.json, reports/backtest-2026.html`)
