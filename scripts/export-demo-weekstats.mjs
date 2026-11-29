#!/usr/bin/env node
// Copies the demo league's slice of the 2025 nflverse week stat lines into
// public/demo/weekstats/, which ships with the site (public/data/weekstats is
// generated and published on the data branch, not committed).
//
//   node scripts/preprocess-nflverse.mjs        # builds public/data/weekstats/2025-wk*.json
//   node scripts/export-demo-weekstats.mjs
//
// The demo is frozen at DEMO_NOW (src/data/demo.ts): Sunday of 2025 week 7,
// before the late games. It gets weeks 1–6 whole and only the week-7 games
// played before that day, so it never shows a result from its own future.
// Lines are slimmed to what the app reads, and players the crosswalk lacks
// are resolved against the demo's own player list or left out.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { isUnresolvedID, nameTeamIndex, resolveGsisLines, mergeDuplicateLines } from './lib/resolveGsisLines.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SEASON = 2025
const DEMO_WEEK = 7
const DEMO_DAY = '2025-10-19'
const IN = join(ROOT, 'public', 'data', 'weekstats')
const OUT = join(ROOT, 'public', 'demo', 'weekstats')

/** What the app reads from a line: ids, team, opponent, week, stats, position (and a name for matching). */
function slim(l) {
  return {
    player_id: l.player_id, season: l.season, week: l.week, team: l.team, opponent: l.opponent,
    stats: l.stats, player: { position: l.player?.position, team: l.player?.team },
  }
}

const routes = JSON.parse(readFileSync(join(ROOT, 'public', 'demo', 'routes.json'), 'utf8'))
const players = JSON.parse(routes['/v1/players/nfl'])
const index = nameTeamIndex(players)

mkdirSync(OUT, { recursive: true })
let total = 0
for (let week = 1; week <= DEMO_WEEK; week++) {
  const path = join(IN, `${SEASON}-wk${week}.json`)
  if (!existsSync(path)) throw new Error(`${path} is missing — run scripts/preprocess-nflverse.mjs first`)
  const file = JSON.parse(readFileSync(path, 'utf8'))
  let lines = file.lines
  if (week === DEMO_WEEK) lines = lines.filter((l) => l.date && l.date < DEMO_DAY)
  resolveGsisLines(lines, index)
  lines = mergeDuplicateLines(lines.filter((l) => !isUnresolvedID(l.player_id))).map(slim)
  const out = { _meta: { ...file._meta, demo: true, through: week === DEMO_WEEK ? `games before ${DEMO_DAY}` : 'whole week' }, lines }
  const json = JSON.stringify(out)
  writeFileSync(join(OUT, `${SEASON}-wk${week}.json`), json)
  total += json.length
  console.log(`  ✓ demo weekstats ${SEASON}-wk${week}: ${lines.length} lines, ${Math.round(json.length / 1024)} KB`)
}
console.log(`  total ${Math.round(total / 1024)} KB`)
