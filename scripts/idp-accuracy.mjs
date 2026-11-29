#!/usr/bin/env node
// Grades saved IDP stream snapshots against actual weekly stats.
//
//   node scripts/idp-accuracy.mjs <export.json | snapshot.json ...> [--stats <csv>] [--ids <player-ids.json>] [--json]
//
// Inputs:
//   - the app's Settings → Export file (it carries every saved snapshot), or raw
//     snapshot JSON files.
//   - nflverse stats_player_week_{season}.csv: downloaded when --stats is not given.
//   - the Sleeper → gsis crosswalk (player-ids.json): read from the published
//     data branch when --ids is not given.
//
// Output: a Markdown table on stdout (or JSON with --json).

import { readFileSync } from 'fs'
import { parseCSV } from './lib/csv.mjs'
import { extractSnapshots, pickSnapshots, indexStats, scoreSnapshot, formatReport } from './lib/idpAccuracy.mjs'

const DATA_BRANCH = 'https://raw.githubusercontent.com/Sidebyrner/Football-Command-Center/data'
const statsURL = (season) => `https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${season}.csv`

function parseArgs(argv) {
  const out = { files: [], stats: undefined, ids: undefined, json: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--stats') out.stats = argv[++i]
    else if (a === '--ids') out.ids = argv[++i]
    else if (a === '--json') out.json = true
    else out.files.push(a)
  }
  return out
}

async function readText(pathOrURL) {
  if (/^https?:\/\//.test(pathOrURL)) {
    const res = await fetch(pathOrURL)
    if (!res.ok) throw new Error(`${pathOrURL}: HTTP ${res.status}`)
    return res.text()
  }
  return readFileSync(pathOrURL, 'utf8')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.files.length) {
    console.error('usage: node scripts/idp-accuracy.mjs <export.json | snapshot.json ...> [--stats <csv>] [--ids <player-ids.json>] [--json]')
    process.exit(2)
  }
  const entries = args.files.flatMap((f) => extractSnapshots(JSON.parse(readFileSync(f, 'utf8'))))
  const picked = pickSnapshots(entries)
  if (!picked.length) {
    console.error('No IDP stream snapshots found in the input.')
    process.exit(1)
  }
  const ids = JSON.parse(await readText(args.ids ?? `${DATA_BRANCH}/player-ids.json`))
  const gsisBySleeper = new Map(Object.entries(ids.players ?? {}).filter(([, p]) => p.gsisId).map(([id, p]) => [id, p.gsisId]))

  const seasons = [...new Set(picked.map((e) => e.season))]
  const rows = []
  for (const season of seasons) rows.push(...parseCSV(await readText(args.stats ?? statsURL(season))))
  const statsIndex = indexStats(rows)

  const results = picked.map((e) => scoreSnapshot(e, statsIndex, gsisBySleeper))
  if (args.json) console.log(JSON.stringify(results, null, 2))
  else console.log(formatReport(results))
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
