#!/usr/bin/env node
// Pulls and caches the nflverse / ffopportunity history the autoresearch grader
// backtests against. Free public data only; no keys.
//
//   node autoresearch/fetch_data.mjs            # 2020–2026
//   node autoresearch/fetch_data.mjs --seasons=2026
//
// For each season it runs the app's own preprocess script (weekly stats,
// schedule with closing lines, injuries) into autoresearch/data/raw/<season>/,
// then builds the usage file (snaps + ffopportunity xFP) with the app's own
// `buildUsage`. The preprocess script exits non-zero on old depth-chart files
// after it has written what we need; that is tolerated and checked below.
// Finally it writes data/manifest.json with a sha256 of every cached file.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildUsage, crosswalkMaps } from '../scripts/lib/inSeasonContext.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const DATA = join(HERE, 'data')
const RAW = join(DATA, 'raw')
const DL = join(DATA, 'downloads')

const arg = process.argv.find((a) => a.startsWith('--seasons='))
const SEASONS = arg ? arg.split('=')[1].split(',').map(Number) : [2020, 2021, 2022, 2023, 2024, 2025, 2026]

const REL = 'https://github.com/nflverse/nflverse-data/releases/download'
const URLS = {
  snaps: (y) => `${REL}/snap_counts/snap_counts_${y}.csv`,
  ep: (y) => `https://github.com/ffverse/ffopportunity/releases/download/latest-data/ep_weekly_${y}.csv`,
  pfrRush: (y) => `${REL}/pfr_advstats/advstats_week_rush_${y}.csv`,
  pfrRec: (y) => `${REL}/pfr_advstats/advstats_week_rec_${y}.csv`,
  ids: () => 'https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv',
  players: () => `${REL}/players/players.csv`,
}

function download(url, dest) {
  if (existsSync(dest) && statSync(dest).size > 0) return dest
  mkdirSync(dirname(dest), { recursive: true })
  execFileSync('curl', ['-sSfL', '--retry', '3', '-o', dest, url], { stdio: 'inherit' })
  return dest
}

// Quote-aware CSV → objects (list columns carry embedded commas).
function parseLine(line) {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') q = !q
    else if (c === ',' && !q) { out.push(cur); cur = '' }
    else cur += c
  }
  out.push(cur)
  return out
}
function readCSV(path) {
  const lines = readFileSync(path, 'utf8').split('\n').map((l) => l.replace(/\r$/, '')).filter(Boolean)
  const head = parseLine(lines[0])
  return lines.slice(1).map((l) => {
    const v = parseLine(l)
    const o = {}
    for (let i = 0; i < head.length; i++) o[head[i]] = v[i]
    return o
  })
}

const csv = (kind, y) => readCSV(download(URLS[kind](y), join(DL, `${kind}${y ? `-${y}` : ''}.csv`)))

// Crosswalk: dynastyprocess plus nflverse's players table (better pfr coverage for retired players).
const idRows = csv('ids')
const { pfrToGsis, gsisInfo } = crosswalkMaps(idRows)
for (const r of csv('players')) {
  const gsis = r.gsis_id
  const pfr = r.pfr_id
  if (gsis && pfr && pfr !== 'NA' && !pfrToGsis.has(pfr)) pfrToGsis.set(pfr, gsis)
  if (gsis && !gsisInfo[gsis]) gsisInfo[gsis] = { name: r.display_name, position: r.position }
}

for (const season of SEASONS) {
  const out = join(RAW, String(season))
  console.log(`\n== ${season}`)
  if (!existsSync(join(out, `weekly/${season}.json`)) || process.argv.includes('--force')) {
    try {
      execFileSync('node', [join(ROOT, 'scripts/preprocess-nflverse.mjs'), `--seasons=${season}`], {
        env: { ...process.env, FCC_DATA_OUT: out }, stdio: ['ignore', 'ignore', 'pipe'],
      })
    } catch (e) {
      const msg = String(e.stderr ?? e.message)
      if (!/depth charts/.test(msg)) throw new Error(`preprocess ${season} failed: ${msg}`)
    }
  }
  for (const f of [`weekly/${season}.json`, `schedule-${season}.json`, `injuries-${season}.json`]) {
    if (!existsSync(join(out, f))) throw new Error(`${season}: missing ${f}`)
  }
  const usage = buildUsage({
    snapRows: csv('snaps', season), epRows: csv('ep', season),
    pfrRushRows: csv('pfrRush', season), pfrRecRows: csv('pfrRec', season), pfrToGsis, gsisInfo,
  }, season, {})
  const m = usage._meta
  console.log(`  usage: ${m.playerCount} players, weeks ${m.weeks.at(0)}–${m.weeks.at(-1)}, join ep ${(m.joinRates.ep * 100).toFixed(1)}% snap ${(m.joinRates.snap * 100).toFixed(1)}%`)
  if (m.joinRates.snap < 0.9) throw new Error(`${season}: snap join rate too low`)
  writeFileSync(join(out, `usage-${season}.json`), JSON.stringify(usage))
}

// Manifest with a checksum of every cached file the views are built from.
const files = {}
const walk = (d) => {
  for (const n of readdirSync(d).sort()) {
    const p = join(d, n)
    if (statSync(p).isDirectory()) walk(p)
    else if (/(weekly\/\d+|schedule-\d+|injuries-\d+|usage-\d+)\.json$/.test(p)) {
      files[relative(DATA, p)] = createHash('sha256').update(readFileSync(p)).digest('hex')
    }
  }
}
walk(RAW)
writeFileSync(join(DATA, 'manifest.json'), JSON.stringify({ seasons: SEASONS, files }, null, 2))
console.log(`\nmanifest: ${Object.keys(files).length} files`)
