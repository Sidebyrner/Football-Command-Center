#!/usr/bin/env node
// Runs tests/compare/compareCore.compare.ts: the app's streams and Sit/Start
// on Sleeper's stats vs the nflverse weekstats files, written to
// docs/CORE_COMPARISON.md.
//
//   node scripts/compare-core.mjs --cache <dir> [--weeks 3-12]
//
// <dir> holds sleeper-{season}-{week}.json and players.json, as
// scripts/validate-weekstats.mjs --cache leaves them; public/data/weekstats
// must exist (node scripts/preprocess-nflverse.mjs).
import { spawnSync } from 'child_process'

const args = process.argv.slice(2)
const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined }
const cache = value('--cache')
if (!cache) {
  console.error('usage: node scripts/compare-core.mjs --cache <dir> [--weeks 3-12]')
  process.exit(2)
}
const env = { ...process.env, COMPARE_CACHE: cache, COMPARE_WEEKS: value('--weeks') ?? '3-12' }
const r = spawnSync('npx', ['vitest', 'run', '--config', 'vitest.compare.config.ts'], { stdio: 'inherit', env })
process.exit(r.status ?? 1)
