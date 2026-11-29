#!/usr/bin/env node
// Grades saved IDP stream snapshots against what the defenders actually did.
//
//   node scripts/idp-accuracy.mjs <export.json | snapshot.json ...> [--weekstats <dir or URL>] [--json]
//
// Inputs:
//   - the app's Settings → Export file (it carries every saved snapshot), or raw
//     snapshot JSON files.
//   - the week stat lines the app scores (weekstats/{season}-wk{n}.json, built
//     by scripts/preprocess-nflverse.mjs): read from the published data branch
//     unless --weekstats names a local folder (e.g. public/data/weekstats) or
//     another base URL.
//
// Output: a Markdown table on stdout (or JSON with --json).

import { readFileSync } from 'fs'
import { join } from 'path'
import { extractSnapshots, pickSnapshots, indexStats, scoreSnapshot, formatReport } from './lib/idpAccuracy.mjs'

const DATA_BRANCH = 'https://raw.githubusercontent.com/Sidebyrner/Football-Command-Center/data/weekstats'

function parseArgs(argv) {
  const out = { files: [], weekstats: DATA_BRANCH, json: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--weekstats') out.weekstats = argv[++i]
    else if (a === '--json') out.json = true
    else out.files.push(a)
  }
  return out
}

async function readWeek(base, season, week) {
  const name = `${season}-wk${week}.json`
  if (/^https?:\/\//.test(base)) {
    const res = await fetch(`${base.replace(/\/$/, '')}/${name}`)
    if (!res.ok) return undefined
    return res.json()
  }
  try { return JSON.parse(readFileSync(join(base, name), 'utf8')) } catch { return undefined }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.files.length) {
    console.error('usage: node scripts/idp-accuracy.mjs <export.json | snapshot.json ...> [--weekstats <dir or URL>] [--json]')
    process.exit(2)
  }
  const entries = args.files.flatMap((f) => extractSnapshots(JSON.parse(readFileSync(f, 'utf8'))))
  const picked = pickSnapshots(entries)
  if (!picked.length) {
    console.error('No IDP stream snapshots found in the input.')
    process.exit(1)
  }
  const files = new Map()
  for (const key of new Set(picked.map((e) => `${e.season}|${e.week}`))) {
    const [season, week] = key.split('|')
    const file = await readWeek(args.weekstats, season, week)
    if (file?.lines) files.set(key, file.lines)
    else console.error(`  (no week stat lines for ${season} week ${week} yet)`)
  }
  const results = picked.map((e) => scoreSnapshot(e, indexStats(files)))
  if (args.json) console.log(JSON.stringify(results, null, 2))
  else console.log(formatReport(results))
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
