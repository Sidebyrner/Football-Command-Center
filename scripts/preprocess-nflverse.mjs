#!/usr/bin/env node
// Preprocess nflverse + fantasy market data into compact frontend-friendly JSON.
//
// Usage:
//   npm run preprocess-nflverse
//   npm run preprocess-nflverse -- --seasons=2025,2024
//
// Outputs (all under public/data/):
//   nflverse-seasons.json  { _meta, players: { [gsis_id]: { "2025": {...} } } }
//   weekly/{season}.json   { _meta, fields, meta, players: { [gsis_id]: [tuple,...] } }
//   weekly/index.json      { _meta, seasons: [{ season, file, weeks, complete, bytes }] }
//   schedule-{season}.json { _meta, byWeek: { "1": [{ home, away, ... }] } }
//   cohorts.json           { _meta, cohorts: { [position]: { [metric]: number[] } } }
//   player-ids.json        { _meta, players: { [sleeper_id]: { gsisId, fantasyprosId, espnId, ... } } }
//   adp.json               { _meta, players: { [fantasypros_id]: { ecr, sd, bye, ... } } }
//   injuries-{season}.json  { _meta, fields, byWeek }        current season only
//   depth-{season}.json     { _meta, teams: { [team]: { [group]: [gsis] } } }
//   usage-{season}.json     { _meta, fields, meta, players }
//   context-{season}.json   { _meta, fields, teams: { [team]: [tuple,...] } }
//   (the four in-season files are specified in docs/IN_SEASON_DATA.md)
//
// Sources:
//   Weekly stats  https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_{year}.csv
//   Schedules     https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv
//   ID crosswalk  https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv
//   ECR / ADP     https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_fpecr_latest.csv
//   Injuries      https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_{year}.csv
//   Depth charts  https://github.com/nflverse/nflverse-data/releases/download/depth_charts/depth_charts_{year}.csv
//   Snap counts   https://github.com/nflverse/nflverse-data/releases/download/snap_counts/snap_counts_{year}.csv
//   Expected pts  https://github.com/ffverse/ffopportunity/releases/download/latest-data/ep_weekly_{year}.csv
//   PFR advstats  https://github.com/nflverse/nflverse-data/releases/download/pfr_advstats/advstats_week_{pass,rush,rec}_{year}.csv
//   ESPN QBR      https://github.com/nflverse/nflverse-data/releases/download/espn_data/qbr_week_level.csv
//
// NOTE ON SCHEMA: nflverse moved from the `player_stats` release to `stats_player`
// and renamed several columns. `readField()` below accepts both spellings so the
// legacy 2024-and-earlier files still parse. Do not "simplify" it away.

import https from 'https'
import { mkdirSync, writeFileSync, createWriteStream, readFileSync, unlinkSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { tmpdir } from 'os'
import { createReadStream } from 'fs'
import { createInterface } from 'readline'
import { createGunzip } from 'zlib'
import { buildWeekStatLines } from './lib/sleeperStatLines.mjs'
import { createPbpAggregator } from './lib/pbpSplits.mjs'

// The SAME scorer the browser uses. Importing it here (rather than
// reimplementing the arithmetic in this script) is what makes the self-check at
// the end of step 1 meaningful — it validates the code that actually ships.
import { scoreWeek, validateAgainstReference, PPR_REFERENCE_PROFILE } from '../src/utils/weeklyScoring.js'
// Step 4's transforms live in lib so they can be unit-tested on small fixtures
// (scripts/in-season-context.test.mjs). passerRating is shared with step 1.
import {
  buildInjuries, buildDepthCharts, buildUsage, buildContext,
  createLatestDtCollector, crosswalkMaps, passerRating,
} from './lib/inSeasonContext.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const OUT_DIR = join(ROOT, 'public', 'data')

// ── CLI args ──────────────────────────────────────────────────────────────────
const args = process.argv.slice(2)
// The NFL season rolls over in March: before then, "this season" is last
// calendar year. Hardcoding the pair meant the file silently went a year stale
// every September, which is exactly when a weekly planner needs it most.
const NFL_SEASON = (() => {
  const d = new Date()
  return d.getUTCMonth() >= 2 ? d.getUTCFullYear() : d.getUTCFullYear() - 1
})()
const DEFAULT_SEASONS = [NFL_SEASON, NFL_SEASON - 1]
const seasonsArg = args.find((a) => a.startsWith('--seasons'))
const SEASONS = seasonsArg
  ? (seasonsArg.includes('=') ? seasonsArg.split('=')[1] : args[args.indexOf(seasonsArg) + 1])
      ?.split(',').map(Number).filter((n) => !isNaN(n)) ?? DEFAULT_SEASONS
  : DEFAULT_SEASONS

const STATS_URL = (y) =>
  `https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${y}.csv`
const GAMES_URL = 'https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv'
const IDS_URL = 'https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv'
const ECR_URL = 'https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_fpecr_latest.csv'
// In-season context (step 4), current season only.
const NFLVERSE_RELEASE = 'https://github.com/nflverse/nflverse-data/releases/download'
const INJURIES_URL = (y) => `${NFLVERSE_RELEASE}/injuries/injuries_${y}.csv`
const DEPTH_URL = (y) => `${NFLVERSE_RELEASE}/depth_charts/depth_charts_${y}.csv`
const SNAPS_URL = (y) => `${NFLVERSE_RELEASE}/snap_counts/snap_counts_${y}.csv`
const PFR_URL = (kind, y) => `${NFLVERSE_RELEASE}/pfr_advstats/advstats_week_${kind}_${y}.csv`
const QBR_URL = `${NFLVERSE_RELEASE}/espn_data/qbr_week_level.csv`
const TEAM_STATS_URL = (y) => `${NFLVERSE_RELEASE}/stats_team/stats_team_week_${y}.csv`
const PBP_URL = (y) => `${NFLVERSE_RELEASE}/pbp/play_by_play_${y}.csv.gz`
const EP_URL = (y) => `https://github.com/ffverse/ffopportunity/releases/download/latest-data/ep_weekly_${y}.csv`

// Positions we keep. The unified stats file also carries IDP and returners;
// we only need fantasy-relevant offense + kickers.
const KEEP_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K'])

// ── Download ──────────────────────────────────────────────────────────────────
// Follows redirects (GitHub release assets always redirect to objects.githubusercontent.com)
// and only opens the output stream once a 200 is in hand.
function download(url, destPath, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error(`Too many redirects: ${url}`))

    https.get(url, (res) => {
      const { statusCode, headers } = res

      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        res.resume() // drain so the socket can be reused
        return resolve(download(headers.location, destPath, redirects + 1))
      }
      if (statusCode !== 200) {
        res.resume()
        return reject(new Error(`HTTP ${statusCode}: ${url}`))
      }

      const file = createWriteStream(destPath)
      res.pipe(file)
      file.on('finish', () => file.close(() => resolve(destPath)))
      file.on('error', reject)
    }).on('error', reject)
  })
}

// ── CSV ───────────────────────────────────────────────────────────────────────
// Quote-aware: the stats file has list columns (fg_made_list = "23,45,51") whose
// embedded commas would shred a naive split(',').
function parseCSVLine(line) {
  const fields = []
  let cur = ''
  let inQuote = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') inQuote = !inQuote
    else if (ch === ',' && !inQuote) { fields.push(cur); cur = '' }
    else cur += ch
  }
  fields.push(cur)
  return fields
}

function readCSV(path) {
  const lines = readFileSync(path, 'utf8').split('\n').filter((l) => l.length > 0)
  if (!lines.length) return []
  const headers = parseCSVLine(lines[0].replace(/\r$/, ''))
  const out = []
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCSVLine(lines[i].replace(/\r$/, ''))
    if (vals.length !== headers.length) continue
    const row = {}
    for (let j = 0; j < headers.length; j++) row[headers[j]] = vals[j]
    out.push(row)
  }
  return out
}

// ── Field access ──────────────────────────────────────────────────────────────
function num(v) {
  if (v == null || v === '' || v === 'NA') return 0
  const n = parseFloat(v)
  return isNaN(n) ? 0 : n
}

function str(v) {
  return v == null || v === '' || v === 'NA' ? null : v
}

// Reads the first spelling that exists on the row. Order matters: new name first.
function readField(row, ...names) {
  for (const n of names) if (row[n] !== undefined) return row[n]
  return undefined
}

// Canonical output name -> source column spellings (new, then legacy).
const SUM_FIELDS = {
  completions:                 ['completions'],
  attempts:                    ['attempts'],
  passing_yards:               ['passing_yards'],
  passing_tds:                 ['passing_tds'],
  interceptions:               ['passing_interceptions', 'interceptions'],
  sacks:                       ['sacks_suffered', 'sacks'],
  sack_yards:                  ['sack_yards_lost', 'sack_yards'],
  passing_air_yards:           ['passing_air_yards'],
  passing_yards_after_catch:   ['passing_yards_after_catch'],
  passing_first_downs:         ['passing_first_downs'],
  passing_2pt_conversions:     ['passing_2pt_conversions'],
  carries:                     ['carries'],
  rushing_yards:               ['rushing_yards'],
  rushing_tds:                 ['rushing_tds'],
  rushing_fumbles:             ['rushing_fumbles'],
  rushing_fumbles_lost:        ['rushing_fumbles_lost'],
  rushing_first_downs:         ['rushing_first_downs'],
  rushing_2pt_conversions:     ['rushing_2pt_conversions'],
  receptions:                  ['receptions'],
  targets:                     ['targets'],
  receiving_yards:             ['receiving_yards'],
  receiving_tds:               ['receiving_tds'],
  receiving_fumbles:           ['receiving_fumbles'],
  receiving_fumbles_lost:      ['receiving_fumbles_lost'],
  receiving_air_yards:         ['receiving_air_yards'],
  receiving_yards_after_catch: ['receiving_yards_after_catch'],
  receiving_first_downs:       ['receiving_first_downs'],
  receiving_2pt_conversions:   ['receiving_2pt_conversions'],
  special_teams_tds:           ['special_teams_tds'],
  fantasy_points:              ['fantasy_points'],
  fantasy_points_ppr:          ['fantasy_points_ppr'],
  // Kicking (only present in the new unified file)
  fg_made:                     ['fg_made'],
  fg_att:                      ['fg_att'],
  fg_missed:                   ['fg_missed'],
  fg_made_0_19:                ['fg_made_0_19'],
  fg_made_20_29:               ['fg_made_20_29'],
  fg_made_30_39:               ['fg_made_30_39'],
  fg_made_40_49:               ['fg_made_40_49'],
  fg_made_50_59:               ['fg_made_50_59'],
  fg_made_60_:                 ['fg_made_60_'],
  pat_made:                    ['pat_made'],
  pat_att:                     ['pat_att'],
}

// Rate stats: averaged over weeks where the player actually recorded a value.
const AVG_FIELDS = {
  target_share:    ['target_share'],
  air_yards_share: ['air_yards_share'],
  wopr:            ['wopr'],
  racr:            ['racr'],
  pacr:            ['pacr'],
}

// ── Aggregate one player's season ────────────────────────────────────────────
function aggregate(rows) {
  if (!rows.length) return null
  const first = rows[0]
  const last = rows[rows.length - 1]

  const r = {
    gsis_id: readField(first, 'player_id'),
    name: str(readField(first, 'player_display_name', 'player_name')),
    position: str(readField(first, 'position')),
    team: str(readField(last, 'team', 'recent_team')),
    season: num(readField(first, 'season')),
    games: rows.length,
  }

  for (const [out, sources] of Object.entries(SUM_FIELDS)) {
    r[out] = rows.reduce((acc, row) => acc + num(readField(row, ...sources)), 0)
  }

  for (const [out, sources] of Object.entries(AVG_FIELDS)) {
    const vals = rows.map((row) => num(readField(row, ...sources))).filter((v) => v > 0)
    r[out] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0
  }

  const g = Math.max(r.games, 1)

  if (r.attempts > 0) {
    r.completion_pct = r.completions / r.attempts
    r.yards_per_attempt = r.passing_yards / r.attempts
    r.td_rate = r.passing_tds / r.attempts
    r.int_rate = r.interceptions / r.attempts
    r.sack_rate = r.sacks / (r.attempts + r.sacks)
    r.adot_qb = r.passing_air_yards / r.attempts
    r.passer_rating = passerRating(r)
  }
  if (r.targets > 0) {
    r.catch_rate = r.receptions / r.targets
    r.adot = r.receiving_air_yards / r.targets
    r.yards_per_target = r.receiving_yards / r.targets
  }
  if (r.carries > 0) r.yards_per_carry = r.rushing_yards / r.carries
  if (r.fg_att > 0) r.fg_pct = r.fg_made / r.fg_att

  r.fantasy_points_per_game = r.fantasy_points / g
  r.fantasy_points_ppr_per_game = r.fantasy_points_ppr / g
  r.targets_per_game = r.targets / g
  r.carries_per_game = r.carries / g
  r.touches_per_game = (r.carries + r.receptions) / g
  r.rushing_first_downs_per_game = r.rushing_first_downs / g
  r.receiving_first_downs_per_game = r.receiving_first_downs / g

  return r
}

// ── Cohorts ───────────────────────────────────────────────────────────────────
// Sorted arrays of real values per position/metric. percentileRank() ranks a
// player against these instead of against a fabricated distribution.
//
// Qualifiers keep replacement-level noise out of the distribution: a WR with 2
// targets in 1 game would otherwise drag every percentile upward.
const COHORT_METRICS = {
  targetShare:        (s) => s.target_share,
  airYardsShare:      (s) => s.air_yards_share,
  wopr:               (s) => s.wopr,
  racr:               (s) => s.racr,
  adot:               (s) => s.adot,
  trueCatchRate:      (s) => s.catch_rate,
  yardsPerTarget:     (s) => s.yards_per_target,
  targetsPerGame:     (s) => s.targets_per_game,
  receivingFirstDowns:(s) => s.receiving_first_downs_per_game,
  completionPct:      (s) => s.completion_pct,
  intRate:            (s) => s.int_rate,
  sackRate:           (s) => s.sack_rate,
  qbRating:           (s) => s.passer_rating,
  yardsPerAttempt:    (s) => s.yards_per_attempt,
  adotQb:             (s) => s.adot_qb,
  rushingAttempts:    (s) => s.carries_per_game,
  seasonRushYards:    (s) => s.rushing_yards,
  yardsPerCarry:      (s) => s.yards_per_carry,
  touchesPerGame:     (s) => s.touches_per_game,
  rushingFirstDowns:  (s) => s.rushing_first_downs_per_game,
  fantasyPointsPerGame: (s) => s.fantasy_points_per_game,
  fgPct:              (s) => s.fg_pct,
}

const MIN_GAMES = 6
const MIN_TARGETS = 25
const MIN_ATTEMPTS = 100
const MIN_CARRIES = 40

// Which metrics need which qualifier before a player counts toward the cohort.
function qualifies(metric, s) {
  if (s.games < MIN_GAMES) return false
  const receiving = ['targetShare','airYardsShare','wopr','racr','adot','trueCatchRate',
                     'yardsPerTarget','targetsPerGame','receivingFirstDowns']
  const passing   = ['completionPct','intRate','sackRate','qbRating','yardsPerAttempt','adotQb']
  const rushing   = ['seasonRushYards','yardsPerCarry','rushingFirstDowns','rushingAttempts']
  if (receiving.includes(metric)) return s.targets >= MIN_TARGETS
  if (passing.includes(metric)) return s.attempts >= MIN_ATTEMPTS
  if (rushing.includes(metric)) return s.carries >= MIN_CARRIES
  return true
}

// A season is usable when every kept position has at least one cohort that
// survived the qualifiers.
function pickCohortSeason(seasonIndex, seasons) {
  const ordered = [...seasons].sort((a, b) => b - a)
  for (const season of ordered) {
    const cohorts = buildCohorts(seasonIndex, season)
    const positions = Object.values(cohorts)
    if (positions.length === KEEP_POSITIONS.size && positions.every((m) => Object.keys(m).length > 0)) return { season, cohorts }
    console.log(`  · ${season}: too few games for cohorts yet, trying the season before`)
  }
  return { season: ordered[0], cohorts: buildCohorts(seasonIndex, ordered[0]) }
}

function buildCohorts(seasonIndex, season) {
  const cohorts = {}
  for (const perSeason of Object.values(seasonIndex)) {
    const s = perSeason[String(season)]
    if (!s || !KEEP_POSITIONS.has(s.position)) continue
    const pos = s.position
    cohorts[pos] ??= {}
    for (const [metric, get] of Object.entries(COHORT_METRICS)) {
      const v = get(s)
      if (v == null || isNaN(v) || !qualifies(metric, s)) continue
      ;(cohorts[pos][metric] ??= []).push(v)
    }
  }
  for (const pos of Object.keys(cohorts)) {
    for (const metric of Object.keys(cohorts[pos])) {
      const arr = cohorts[pos][metric]
      // Drop thin cohorts — a percentile against 4 players is not a percentile.
      if (arr.length < 12) { delete cohorts[pos][metric]; continue }
      arr.sort((a, b) => a - b)
      cohorts[pos][metric] = arr.map((v) => Math.round(v * 1e4) / 1e4)
    }
  }
  return cohorts
}

// ── Weekly game logs ──────────────────────────────────────────────────────────
// nflverse's weekly CSV is already downloaded above for the season aggregates;
// this emits the per-week detail that used to be thrown away, which is what
// powers game-log charts, boom/bust bands, and defense-vs-position.
//
// ⚠ ENCODING: rows are TUPLES positionally matched to WEEKLY_FIELDS, not
// objects. This is not premature cleverness — measured on 2025's 6,580 rows:
//     tuple-encoded   577 KB
//     object-encoded  5.0 MB
// "Simplifying" this to objects is a 5 MB regression on a file the browser
// downloads. The `fields` header ships with the data so a reordering here can
// never silently shift columns on the client.
const WEEKLY_FIELDS = [
  'week', 'team', 'opp',
  'cmp', 'att', 'pass_yd', 'pass_td', 'int', 'sack', 'pass_fd', 'pass_2pt',
  'car', 'rush_yd', 'rush_td', 'rush_fd', 'rush_fl', 'rush_2pt',
  'rec', 'tgt', 'rec_yd', 'rec_td', 'rec_fd', 'rec_fl', 'rec_2pt',
  'sack_fl', 'st_td',
  'fg0_19', 'fg20_29', 'fg30_39', 'fg40_49', 'fg50_59', 'fg60', 'fg_miss',
  'xpm', 'xpa',
  'tgt_share', 'ay_share',
  'fp_ppr_ref',
]

// Rate stats keep 3 decimals; everything else is a count or whole yards. Left
// as numbers (not strings) so JSON.parse hands the client usable values.
const r3 = (v) => Math.round(num(v) * 1000) / 1000

function weeklyTuple(row) {
  const g = (...names) => num(readField(row, ...names))
  return [
    g('week'),
    str(readField(row, 'team', 'recent_team')),
    str(readField(row, 'opponent_team', 'opponent')),
    g('completions'), g('attempts'), g('passing_yards'), g('passing_tds'),
    g('passing_interceptions', 'interceptions'), g('sacks_suffered', 'sacks'),
    g('passing_first_downs'), g('passing_2pt_conversions'),
    g('carries'), g('rushing_yards'), g('rushing_tds'),
    g('rushing_first_downs'), g('rushing_fumbles_lost'), g('rushing_2pt_conversions'),
    g('receptions'), g('targets'), g('receiving_yards'), g('receiving_tds'),
    g('receiving_first_downs'), g('receiving_fumbles_lost'), g('receiving_2pt_conversions'),
    g('sack_fumbles_lost'), g('special_teams_tds'),
    g('fg_made_0_19'), g('fg_made_20_29'), g('fg_made_30_39'),
    g('fg_made_40_49'), g('fg_made_50_59'), g('fg_made_60_'), g('fg_missed'),
    g('pat_made'), g('pat_att'),
    r3(readField(row, 'target_share')), r3(readField(row, 'air_yards_share')),
    g('fantasy_points_ppr'),
  ]
}

// Mirror of weeklyStatsService.decodeRow — used here for the self-check so the
// script validates exactly the shape the client will score.
function decodeTuple(tuple) {
  const out = {}
  for (let i = 0; i < WEEKLY_FIELDS.length; i++) out[WEEKLY_FIELDS[i]] = tuple[i]
  return out
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function fetchCsv(url, label) {
  const tmp = join(tmpdir(), `fcc-${label}-${Date.now()}.csv`)
  console.log(`  ↓ ${url}`)
  await download(url, tmp)
  const rows = readCSV(tmp)
  try { unlinkSync(tmp) } catch {}
  return rows
}

// Streams a CSV row-by-row without holding the file in memory. The depth-chart
// file is ~52 MB / 550k rows and step 4 keeps only the newest snapshot per team,
// so materialising every row as an object would be pure waste.
async function streamCsv(url, label, onRow) {
  const tmp = join(tmpdir(), `fcc-${label}-${Date.now()}.csv`)
  console.log(`  ↓ ${url}`)
  await download(url, tmp)
  let headers = null
  let n = 0
  const rl = createInterface({ input: createReadStream(tmp, 'utf8'), crlfDelay: Infinity })
  for await (const raw of rl) {
    const line = raw.replace(/\r$/, '')
    if (!line) continue
    const vals = parseCSVLine(line)
    if (!headers) { headers = vals; continue }
    if (vals.length !== headers.length) continue
    const row = {}
    for (let j = 0; j < headers.length; j++) row[headers[j]] = vals[j]
    onRow(row)
    n++
  }
  try { unlinkSync(tmp) } catch {}
  return n
}

// Streams a gzipped play-by-play file through the aggregator one line at a
// time — a season is ~12 MB compressed and several hundred columns wide.
async function aggregatePbp(url, label) {
  const tmp = join(tmpdir(), `fcc-${label}-${Date.now()}.csv.gz`)
  console.log(`  ↓ ${url}`)
  await download(url, tmp)
  let agg = null
  let plays = 0
  const rl = createInterface({ input: createReadStream(tmp).pipe(createGunzip()), crlfDelay: Infinity })
  for await (const raw of rl) {
    const line = raw.replace(/\r$/, '')
    if (!line) continue
    const fields = parseCSVLine(line)
    if (!agg) { agg = createPbpAggregator(fields); continue }
    agg.add(fields)
    plays++
  }
  try { unlinkSync(tmp) } catch {}
  return { result: agg ? agg.result() : undefined, plays }
}

function writeOut(filename, payload) {
  const path = join(OUT_DIR, filename)
  mkdirSync(dirname(path), { recursive: true })
  const json = JSON.stringify(payload)
  writeFileSync(path, json)
  const bytes = Buffer.byteLength(json)
  console.log(`  ✓ ${filename} (${Math.round(bytes / 1024)} KB)`)
  return bytes
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const generated = new Date().toISOString()

  // ── 1. Weekly stats → season aggregates ────────────────────────────────────
  console.log(`\n[1/4] nflverse player stats — seasons ${SEASONS.join(', ')}`)
  const seasonIndex = {}
  const loaded = []
  const weeklyManifest = []
  // The current season's REG rows (ALL positions) are kept for step 4: team
  // plays need every player's attempts, and target shares need every target.
  let currentSeason = null
  let currentStatRows = null
  // Every loaded season's REG rows (ALL positions), for the weekly stat lines.
  const statRowsBySeason = new Map()

  for (const season of SEASONS) {
    let rows
    try {
      rows = await fetchCsv(STATS_URL(season), `stats-${season}`)
    } catch (err) {
      console.error(`  ✗ ${season} failed: ${err.message}`)
      continue
    }

    const regAll = rows.filter((r) => r.season_type === 'REG')
    if (regAll.length) statRowsBySeason.set(season, regAll)
    if (currentSeason == null && regAll.length) {
      currentSeason = season
      currentStatRows = regAll
    }
    const reg = regAll.filter((r) => KEEP_POSITIONS.has(readField(r, 'position')))
    const byPlayer = {}
    for (const row of reg) {
      const pid = readField(row, 'player_id')
      if (!pid) continue
      ;(byPlayer[pid] ??= []).push(row)
    }

    let n = 0
    // Weekly detail, emitted alongside the aggregate from the same rows.
    const weeklyPlayers = {}
    const weeklyMeta = {}
    const checkEntries = []

    for (const [gsisId, playerRows] of Object.entries(byPlayer)) {
      playerRows.sort((a, b) => num(a.week) - num(b.week))
      const agg = aggregate(playerRows)
      if (!agg) continue
      ;(seasonIndex[gsisId] ??= {})[String(season)] = agg
      n++

      const position = readField(playerRows[0], 'position')
      // Name and position are hoisted out of every row: ~26 KB here vs ~250 KB
      // repeated across 6,580 tuples.
      weeklyMeta[gsisId] = {
        n: str(readField(playerRows[0], 'player_display_name', 'player_name')),
        p: position,
      }
      const tuples = playerRows.map(weeklyTuple)
      weeklyPlayers[gsisId] = tuples
      for (const t of tuples) checkEntries.push({ row: decodeTuple(t), position })
    }
    console.log(`  ✓ ${season}: ${n} players from ${reg.length} weekly rows`)
    loaded.push(season)

    // ── Self-check: the closest thing this repo has to a test ────────────────
    // Score every non-K row under nflverse's own PPR rules and compare to the
    // row's own fantasy_points_ppr. A sign flip, a reciprocal inversion, a
    // missing term, or a mis-ordered tuple all show up here as a nonzero delta.
    const check = validateAgainstReference(checkEntries)
    const pctBad = check.checkedRows ? (check.mismatchRows / check.checkedRows) * 100 : 0
    const line = `    self-check: ${check.checkedRows} rows, max delta ${check.maxDelta}, ` +
      `${check.mismatchRows} mismatched (${pctBad.toFixed(2)}%), ${check.skipped} skipped (K/DEF)`
    if (pctBad > 1) {
      console.warn(`  ⚠ ${line}`)
      console.warn(`  ⚠ WEEKLY SCORING IS WRONG — do not ship these numbers.`)
      for (const w of check.worst) console.warn(`      wk${w.week} ${w.team} ${w.position}: ours ${w.ours} vs nflverse ${w.nflverse}`)
    } else {
      console.log(line)
    }

    const weeks = [...new Set(reg.map((r) => num(r.week)))].sort((a, b) => a - b)
    const bytes = writeOut(`weekly/${season}.json`, {
      _meta: {
        generated, season, weeks,
        complete: weeks.length >= 18,
        rowCount: reg.length,
        playerCount: Object.keys(weeklyPlayers).length,
        source: `nflverse/nflverse-data stats_player_week_${season}`,
        selfCheck: check,
      },
      fields: WEEKLY_FIELDS,
      meta: weeklyMeta,
      players: weeklyPlayers,
    })
    weeklyManifest.push({
      season, file: `/data/weekly/${season}.json`,
      weeks: weeks.length, latestWeek: weeks[weeks.length - 1] ?? null,
      complete: weeks.length >= 18, bytes,
    })
  }

  if (!loaded.length) throw new Error('No seasons loaded — aborting rather than writing empty data.')

  writeOut('nflverse-seasons.json', {
    _meta: { generated, seasons: loaded, source: 'nflverse/nflverse-data stats_player',
             playerCount: Object.keys(seasonIndex).length },
    players: seasonIndex,
  })

  // Manifest so the client never has to 404-probe for a season that does not
  // exist yet, and Settings can report how stale the data is.
  weeklyManifest.sort((a, b) => b.season - a.season)
  writeOut('weekly/index.json', { _meta: { generated }, seasons: weeklyManifest })

  // ── 1b. Schedule ───────────────────────────────────────────────────────────
  // Who plays whom, per week. Without this the only way to know a team's
  // opponent is the paid Odds API feed — which would mean the matchup planner
  // could not name your opponent without a key. ~50 KB, zero cost.
  // Iterate the REQUESTED seasons, not the stats-loaded ones: in September the
  // current season's schedule is fully published while its player stats are
  // not, and the schedule is exactly what a week-1 planner needs.
  console.log(`\n[1b] schedule — seasons ${SEASONS.join(', ')}`)
  // The current season's 32 team codes, so step 4 can report any source whose
  // spelling did not normalize to the schedule's.
  const scheduleTeams = new Set()
  try {
    const gameRows = await fetchCsv(GAMES_URL, 'games')
    for (const season of SEASONS) {
      const byWeek = {}
      let games = 0
      for (const g of gameRows) {
        if (num(g.season) !== season || g.game_type !== 'REG') continue
        if (season === currentSeason) { scheduleTeams.add(g.home_team); scheduleTeams.add(g.away_team) }
        const wk = num(g.week)
        ;(byWeek[wk] ??= []).push({
          home: str(g.home_team), away: str(g.away_team),
          kickoff: str(g.gameday), time: str(g.gametime),
          // nfldata carries market lines for free. Convention differs from The
          // Odds API: spreadLine is POSITIVE when the HOME team is favored,
          // where the Odds API gives home_spread as a negative number. The
          // client converts; do not "fix" the sign here.
          spreadLine: g.spread_line === '' || g.spread_line == null ? null : num(g.spread_line),
          totalLine: g.total_line === '' || g.total_line == null ? null : num(g.total_line),
          // Final scores once played (null before): Game Day's schedule view in
          // builds without live scores. Older readers ignore the fields.
          homeScore: g.home_score === '' || g.home_score == null || g.home_score === 'NA' ? null : num(g.home_score),
          awayScore: g.away_score === '' || g.away_score == null || g.away_score === 'NA' ? null : num(g.away_score),
        })
        games++
      }
      if (!games) { console.log(`  · ${season}: no REG games published yet`); continue }
      writeOut(`schedule-${season}.json`, {
        _meta: { generated, season, games, weeks: Object.keys(byWeek).map(Number).sort((a, b) => a - b),
                 source: 'nflverse/nflverse-data games' },
        byWeek,
      })
    }
  } catch (err) {
    // Non-fatal: the rest of the pipeline is still worth writing. The client
    // falls back to the odds feed for opponents when this file is absent.
    console.error(`  ✗ schedule failed: ${err.message} (continuing)`)
  }

  // ── 2. Cohorts from the most recent season with enough games ───────────────
  // Early in a season nobody has MIN_GAMES yet, so the newest season's cohorts
  // come back empty and every percentile goes blank. Fall back to the newest
  // season where every position has a usable cohort.
  const { season: cohortSeason, cohorts } = pickCohortSeason(seasonIndex, loaded)
  console.log(`\n[2/4] percentile cohorts — ${cohortSeason}`)
  for (const [pos, metrics] of Object.entries(cohorts)) {
    const sizes = Object.values(metrics).map((a) => a.length)
    console.log(`  ✓ ${pos}: ${Object.keys(metrics).length} metrics, n=${Math.min(...sizes)}–${Math.max(...sizes)}`)
  }
  writeOut('cohorts.json', {
    _meta: { generated, season: cohortSeason, minGames: MIN_GAMES },
    cohorts,
  })

  // ── 3. ID crosswalk + ADP ──────────────────────────────────────────────────
  console.log('\n[3/4] ID crosswalk + ADP')

  const idRows = await fetchCsv(IDS_URL, 'ids')
  const bySleeper = {}
  for (const row of idRows) {
    const sleeperId = str(row.sleeper_id)
    if (!sleeperId) continue
    bySleeper[sleeperId] = {
      gsisId: str(row.gsis_id),
      fantasyprosId: str(row.fantasypros_id),
      // ESPN's id, so an ESPN league's roster can be keyed by Sleeper ids.
      espnId: str(row.espn_id),
      name: str(row.name),
      position: str(row.position),
      team: str(row.team),
    }
  }
  const withBoth = Object.values(bySleeper).filter((p) => p.gsisId && p.fantasyprosId).length
  const withEspn = Object.values(bySleeper).filter((p) => p.espnId).length
  console.log(`  ✓ ${Object.keys(bySleeper).length} sleeper ids (${withBoth} with gsis + fantasypros, ${withEspn} with espn)`)
  writeOut('player-ids.json', {
    _meta: { generated, source: 'dynastyprocess/data db_playerids' },
    players: bySleeper,
  })

  const ecrRows = await fetchCsv(ECR_URL, 'ecr')
  const adp = {}
  let scrapeDate = null
  for (const row of ecrRows) {
    // Redraft rankings only — dynasty/best-ball use different value curves.
    if (!row.page_type?.startsWith('redraft-')) continue
    const fpId = str(row.id)
    if (!fpId) continue
    scrapeDate ??= str(row.scrape_date)

    const ecr = num(row.ecr)
    if (!ecr) continue
    // Prefer the overall board; positional pages fill in anyone it misses.
    const isOverall = row.page_type === 'redraft-overall'
    if (adp[fpId] && !isOverall) continue

    adp[fpId] = {
      ecr,
      sd: num(row.sd) || null,
      best: num(row.best) || null,
      worst: num(row.worst) || null,
      bye: num(row.bye) || null,
      pos: str(row.pos),
      team: str(row.tm) ?? str(row.team),
      name: str(row.player),
      overall: isOverall,
    }
  }
  const withBye = Object.values(adp).filter((p) => p.bye).length
  console.log(`  ✓ ${Object.keys(adp).length} ranked players (${withBye} with bye), scraped ${scrapeDate}`)
  writeOut('adp.json', {
    _meta: { generated, scrapeDate, source: 'dynastyprocess/data db_fpecr_latest' },
    players: adp,
  })

  // ── 4. In-season context (current season only) ─────────────────────────────
  // Injuries, depth charts, usage and team context: the forward-looking files
  // docs/IN_SEASON_DATA.md specifies. Only the first requested season whose
  // REG stats loaded in step 1; the crosswalk from step 3 supplies the
  // pfr→gsis and espn→gsis joins.
  if (currentSeason == null) {
    console.log('\n[4/4] in-season context — skipped (no season has REG stats yet)')
  } else {
    console.log(`\n[4/4] in-season context — ${currentSeason}`)
    await writeInSeasonFiles({
      season: currentSeason, generated, statRows: currentStatRows, idRows,
      scheduleTeams: scheduleTeams.size === 32 ? scheduleTeams : null,
    })
  }

  // ── 5. Weekly stat lines, every loaded season ───────────────────────────────
  // A failure here never fails the run: injuries, depth and the rest still
  // publish, and the season's last published week files are carried forward
  // so the data branch (replaced whole on each publish) doesn't lose them.
  for (const [season, statRows] of [...statRowsBySeason.entries()].sort((a, b) => b[0] - a[0])) {
    console.log(`\n[5/5] week stat lines — ${season}`)
    try {
      await writeWeekStatFiles({ season, generated, statRows, idRows })
    } catch (err) {
      console.warn(`  ⚠ week stat lines for ${season} failed: ${err.message}`)
      await carryForwardWeekStats(season)
    }
  }

  console.log('\nDone.')
}

// Downloads the seven in-season sources, runs the pure builders, self-checks
// the results and writes the four files. Throws (failing the run) when the data
// is too thin to ship — a depth chart missing teams or an injuries file whose
// latest week produced no rows would otherwise be published as truth.
async function writeInSeasonFiles({ season, generated, statRows, idRows, scheduleTeams }) {
  const { pfrToGsis, espnToGsis, gsisInfo } = crosswalkMaps(idRows)
  console.log(`  crosswalk: ${pfrToGsis.size} pfr ids, ${espnToGsis.size} espn ids → gsis`)
  const diag = { unknownTeams: new Set(), teams: scheduleTeams ?? undefined }
  const stamp = (payload) => ({ ...payload, _meta: { generated, ...payload._meta } })

  // Injuries
  const injuryRows = await fetchCsv(INJURIES_URL(season), `injuries-${season}`)
  const injuries = buildInjuries(injuryRows, season, diag)
  const im = injuries._meta
  console.log(`  ✓ injuries: ${im.rowCount} rows (${im.droppedRows} OL/P/LS dropped), weeks ${im.weeks.join(',') || '—'} ` +
    `(latest csv week ${im.latestCsvWeek}: ${im.latestWeekRows} rows)`)
  if (!injuryRows.length) throw new Error(`injuries_${season}.csv is empty`)
  if (!im.latestWeekRows) throw new Error(`injuries: zero rows for the latest week (${im.latestCsvWeek}) in the CSV`)
  writeOut(`injuries-${season}.json`, stamp(injuries))

  // Depth charts — streamed; only the newest snapshot per team is kept.
  const collector = createLatestDtCollector()
  const depthRows = await streamCsv(DEPTH_URL(season), `depth-${season}`, (row) => collector.add(row))
  const depth = buildDepthCharts(collector.rows(), season, diag)
  console.log(`  ✓ depth charts: ${depth._meta.teams} teams, ${depth._meta.rowCount} slots from ${depthRows} rows, as of ${depth._meta.asOf}`)
  if (depth._meta.teams < 28) throw new Error(`depth charts: only ${depth._meta.teams} teams (need ≥ 28)`)
  writeOut(`depth-${season}.json`, stamp(depth))

  // Usage
  const snapRows = await fetchCsv(SNAPS_URL(season), `snaps-${season}`)
  const epRows = await fetchCsv(EP_URL(season), `ep-${season}`)
  const pfrRushRows = await fetchCsv(PFR_URL('rush', season), `pfr-rush-${season}`)
  const pfrRecRows = await fetchCsv(PFR_URL('rec', season), `pfr-rec-${season}`)
  const usage = buildUsage({ snapRows, epRows, pfrRushRows, pfrRecRows, pfrToGsis, gsisInfo }, season, diag)
  const um = usage._meta
  const pct = (r) => (r == null ? 'n/a' : `${(r * 100).toFixed(1)}%`)
  console.log(`  ✓ usage: ${um.playerCount} players, weeks ${um.weeks.join(',') || '—'}`)
  console.log(`    join rates — ep_weekly→crosswalk ${pct(um.joinRates.ep)} (${um.rowCounts.ep} rows), ` +
    `snap_counts pfr→gsis ${pct(um.joinRates.snap)} (${um.rowCounts.snap}), ` +
    `pfr rush ${pct(um.joinRates.pfrRush)} (${um.rowCounts.pfrRush}), pfr rec ${pct(um.joinRates.pfrRec)} (${um.rowCounts.pfrRec})`)
  if (um.rowCounts.ep && um.joinRates.ep < 0.85) {
    throw new Error(`usage: ep_weekly join rate ${pct(um.joinRates.ep)} is below 85% — crosswalk or id dialect changed`)
  }
  writeOut(`usage-${season}.json`, stamp(usage))

  // Team context
  const pfrPassRows = await fetchCsv(PFR_URL('pass', season), `pfr-pass-${season}`)
  const qbrRows = await fetchCsv(QBR_URL, 'qbr')
  const context = buildContext({ statRows, pfrPassRows, pfrRushRows, qbrRows, pfrToGsis, espnToGsis }, season, diag)
  const cm = context._meta
  console.log(`  ✓ context: ${cm.teams} teams, ${cm.teamWeeks} team-weeks, weeks ${cm.weeks.join(',') || '—'} ` +
    `(pfr pass rows for ${cm.pfrPassTeamWeeks}, qbr for ${cm.qbrTeamWeeks})`)
  writeOut(`context-${season}.json`, stamp(context))


  if (diag.unknownTeams.size) {
    console.warn(`  ⚠ team codes that did not normalize to the schedule's 32: ${[...diag.unknownTeams].sort().join(', ')}`)
  } else {
    console.log('  ✓ every team code normalized to nflverse spelling')
  }
}


// Weekly stat lines in Sleeper's keys for one season — what the app scores
// leagues with in place of Sleeper's undocumented stats route (and what the
// demo league, set in a past season, reads). scripts/validate-weekstats.mjs
// measures them against Sleeper's own lines.
async function writeWeekStatFiles({ season, generated, statRows, idRows }) {
  const { pfrToGsis, gsisInfo } = crosswalkMaps(idRows)
  const snapRows = await fetchCsv(SNAPS_URL(season), `snaps-weekstats-${season}`)
  const teamRows = await fetchCsv(TEAM_STATS_URL(season), `team-${season}`)
  const gameRows = await fetchCsv(GAMES_URL, `games-weekstats-${season}`)
  const pbp = await aggregatePbp(PBP_URL(season), `pbp-${season}`)
  const built = buildWeekStatLines({ statRows, teamRows, snapRows, gameRows, pfrToGsis, gsisInfo, pbp: pbp.result }, season)
  const bm = built.meta
  console.log(`  ✓ week stat lines: ${bm.playerLines} player, ${bm.snapOnly} snaps-only, ${bm.defLines} DEF lines ` +
    `(${bm.noSleeperId} without a Sleeper id, left for name matching; ${pbp.plays} plays)`)
  if (!pbp.result) throw new Error('play-by-play: no plays parsed')
  const weeks = [...built.weeks.keys()].sort((a, b) => a - b)
  for (const week of weeks) {
    writeOut(`weekstats/${season}-wk${week}.json`, {
      _meta: { generated, season, week, source: 'nflverse stats_player_week, stats_team_week, snap_counts, pbp; nfldata games' },
      lines: built.weeks.get(week),
    })
  }
  writeOut(`weekstats/${season}-index.json`, { _meta: { generated, season }, weeks })
}

// Re-writes a season's currently published week files unchanged, read from
// the data branch, when this run couldn't rebuild them.
const PUBLISHED_WEEKSTATS = 'https://raw.githubusercontent.com/Sidebyrner/Football-Command-Center/data/weekstats'
async function carryForwardWeekStats(season) {
  try {
    const get = async (name) => {
      const res = await fetch(`${PUBLISHED_WEEKSTATS}/${name}`)
      if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`)
      return res.json()
    }
    const index = await get(`${season}-index.json`)
    for (const week of index.weeks ?? []) writeOut(`weekstats/${season}-wk${week}.json`, await get(`${season}-wk${week}.json`))
    writeOut(`weekstats/${season}-index.json`, index)
    console.warn(`  ↺ kept the published ${season} week files (${(index.weeks ?? []).length} weeks)`)
  } catch (err) {
    console.warn(`  ⚠ no published ${season} week files to keep (${err.message}); they are absent from this publish`)
  }
}

main().catch((err) => {
  console.error('\npreprocess-nflverse failed:', err.message)
  process.exit(1)
})
