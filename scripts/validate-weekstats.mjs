#!/usr/bin/env node
// Development check, not part of the app: builds the nflverse stat lines for
// completed weeks and compares them with Sleeper's own stats route.
//
//   node scripts/validate-weekstats.mjs --season 2026 --weeks 1-11 [--league <id> ...] [--cache <dir>]
//
// --league adds each league's real scoring_settings (read from Sleeper's
// documented league endpoint) to the default scorings.
// Exits 1 when fewer than 99% of lines land within 0.1 pt under any scoring.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { gunzipSync } from 'zlib'
import { parseCSV, parseCSVLine } from './lib/csv.mjs'
import { createPbpAggregator } from './lib/pbpSplits.mjs'
import { nameTeamIndex, resolveGsisLines, mergeDuplicateLines } from './lib/resolveGsisLines.mjs'
import { crosswalkMaps } from './lib/inSeasonContext.mjs'
import { buildWeekStatLines } from './lib/sleeperStatLines.mjs'
import { PRESETS, compareWeek, mergeResults, formatComparison } from './lib/validateWeekstats.mjs'

const REL = 'https://github.com/nflverse/nflverse-data/releases/download'
const URLS = {
  stats: (y) => `${REL}/stats_player/stats_player_week_${y}.csv`,
  team: (y) => `${REL}/stats_team/stats_team_week_${y}.csv`,
  snaps: (y) => `${REL}/snap_counts/snap_counts_${y}.csv`,
  pbp: (y) => `${REL}/pbp/play_by_play_${y}.csv.gz`,
  games: () => 'https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv',
  ids: () => 'https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv',
}
const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB']
const sleeperStats = (season, week) => `https://api.sleeper.app/stats/nfl/${season}/${week}?season_type=regular&${POSITIONS.map((p) => `position[]=${p}`).join('&')}`

function parseArgs(argv) {
  const out = { season: new Date().getFullYear(), weeks: [], leagues: [], cache: undefined }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--season') out.season = Number(argv[++i])
    else if (a === '--weeks') {
      const [lo, hi] = argv[++i].split('-').map(Number)
      for (let w = lo; w <= (hi ?? lo); w++) out.weeks.push(w)
    } else if (a === '--league') out.leagues.push(argv[++i])
    else if (a === '--cache') out.cache = argv[++i]
  }
  return out
}

async function get(url, cacheDir, name) {
  if (cacheDir) {
    const p = join(cacheDir, name)
    if (existsSync(p)) return readFileSync(p, 'utf8')
  }
  const res = await fetch(url, { headers: { 'User-Agent': 'fcc-validate-weekstats' } })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  const text = await res.text()
  if (cacheDir) { mkdirSync(cacheDir, { recursive: true }); writeFileSync(join(cacheDir, name), text) }
  return text
}

async function getBinary(url, cacheDir, name) {
  if (cacheDir && existsSync(join(cacheDir, name))) return readFileSync(join(cacheDir, name))
  const res = await fetch(url, { headers: { 'User-Agent': 'fcc-validate-weekstats' } })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (cacheDir) { mkdirSync(cacheDir, { recursive: true }); writeFileSync(join(cacheDir, name), buf) }
  return buf
}

/** Streams a gzipped play-by-play CSV through the aggregator, line by line. */
export function aggregatePbp(gz) {
  const text = gunzipSync(gz).toString('utf8')
  let start = 0
  let agg
  while (start < text.length) {
    let end = text.indexOf('\n', start)
    if (end === -1) end = text.length
    const line = text.slice(start, end).replace(/\r$/, '')
    start = end + 1
    if (!line) continue
    const fields = parseCSVLine(line)
    if (!agg) agg = createPbpAggregator(fields)
    else agg.add(fields)
  }
  return agg ? agg.result() : undefined
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.weeks.length) {
    console.error('usage: node scripts/validate-weekstats.mjs --season 2026 --weeks 1-11 [--league <id> ...] [--cache <dir>]')
    process.exit(2)
  }
  const y = args.season
  const [stats, team, snaps, games, ids] = await Promise.all([
    get(URLS.stats(y), args.cache, `stats-${y}.csv`),
    get(URLS.team(y), args.cache, `team-${y}.csv`),
    get(URLS.snaps(y), args.cache, `snaps-${y}.csv`),
    get(URLS.games(), args.cache, 'games.csv'),
    get(URLS.ids(), args.cache, 'db_playerids.csv'),
  ])
  const { pfrToGsis, gsisInfo } = crosswalkMaps(parseCSV(ids))
  const pbp = aggregatePbp(await getBinary(URLS.pbp(y), args.cache, `pbp-${y}.csv.gz`))
  const built = buildWeekStatLines({
    statRows: parseCSV(stats), teamRows: parseCSV(team), snapRows: parseCSV(snaps), gameRows: parseCSV(games), pfrToGsis, gsisInfo, pbp,
  }, y)
  console.error(`built: ${JSON.stringify(built.meta)}`)
  // Rookies missing from the crosswalk: matched by name and team, as the app does.
  const index = nameTeamIndex(JSON.parse(await get('https://api.sleeper.app/v1/players/nfl', args.cache, 'players.json')))
  const resolved = { matched: 0, unmatched: 0 }
  for (const [week, lines] of built.weeks) {
    const r = resolveGsisLines(lines, index)
    built.weeks.set(week, mergeDuplicateLines(lines))
    resolved.matched += r.matched
    resolved.unmatched += r.unmatched
  }
  console.error(`gsis-only lines matched by name and team: ${JSON.stringify(resolved)}`)

  const scorings = { ...PRESETS }
  for (const id of args.leagues) {
    const league = JSON.parse(await get(`https://api.sleeper.app/v1/league/${id}`, undefined, ''))
    scorings[`league ${league.name ?? id}`] = league.scoring_settings ?? {}
  }

  const results = []
  for (const week of args.weeks) {
    const sleeper = JSON.parse(await get(sleeperStats(y, week), args.cache, `sleeper-${y}-${week}.json`))
    results.push(compareWeek(sleeper, built.weeks.get(week) ?? [], scorings))
  }
  const { text, pass } = formatComparison(mergeResults(results), { weeks: args.weeks })
  console.log(text)
  process.exit(pass ? 0 : 1)
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
