/**
 * Snapshot the raw inputs for the 2026 backtest into `backtest-data/<season>/`,
 * so the report can be rebuilt even after the platforms revise their numbers.
 *
 *   npm run backtest:fetch                 # weeks 1–12, skip what's already final
 *   npm run backtest:fetch -- --force      # refetch everything
 *   npm run backtest:fetch -- --weeks=3-5  # a subset
 *
 * Layout (one file per week per source, NN = zero-padded week) — also written to `manifest.layout`:
 *   sleeper/projections-wNN.json  raw Sleeper array (QB RB WR TE K DEF)
 *   sleeper/stats-wNN.json        raw Sleeper actual stat lines
 *   espn/projections-wNN.json     decoded ESPN single-week projections, raw stat maps, + sleeperId
 *   league/matchups-wNN.json      raw Sleeper league matchups (rosters, starters, points)
 *   league/{league,users,rosters}.json
 *   players-nfl.json              raw /players/nfl, for positions/teams and the ESPN id join
 *   weekly-2026.json, usage-2026.json, player-ids.json, injuries-2026.json   copied from `origin/data`
 *   manifest.json                     fetch time, row count, and finality per file
 *
 * A week is "final" when Sleeper reports every game in it complete. Reruns skip
 * files that are already final; files for an unfinished week are refetched.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Position } from '@core/Position'
import { SleeperClient } from '@data/SleeperClient'
import { ESPNClient } from '@data/ESPNClient'
import { ESPNPlayerIDMapper, syntheticID } from '@data/ESPNTranslator'
import { decodeCrosswalk } from '@data/playerIdCrosswalk'
import { buildPlayerIndex } from '@data/playerIndex'
import { FetchTransport, type HTTPRequest, type HTTPResponse, type HTTPTransport } from '@data/transport'

const LEAGUE_ID = '1312132440550039552'
const POSITIONS: readonly Position[] = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']
const THROTTLE_MS = 750
const DATA_BRANCH_FILES: Record<string, string> = {
  'weekly-2026.json': 'weekly/2026.json',
  'usage-2026.json': 'usage-2026.json',
  'player-ids.json': 'player-ids.json',
  'injuries-2026.json': 'injuries-2026.json',
  'schedule-2026.json': 'schedule-2026.json',
}

// MARK: - Args

const args = process.argv.slice(2)
const force = args.includes('--force')
const season = Number(flag('season') ?? 2026)
const weeks = parseWeeks(flag('weeks') ?? '1-12')

function flag(name: string): string | undefined {
  return args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
}

function parseWeeks(spec: string): number[] {
  const out = new Set<number>()
  for (const part of spec.split(',')) {
    const [a, b] = part.split('-').map(Number)
    if (!Number.isInteger(a) || (b !== undefined && !Number.isInteger(b))) throw new Error(`bad --weeks: ${spec}`)
    for (let w = a!; w <= (b ?? a!); w++) out.add(w)
  }
  return [...out].sort((x, y) => x - y)
}

// MARK: - Transport: polite, and keeps the raw body

/** Spaces requests out and remembers each raw body, so the clients decode (validate) while we save what the server sent. */
class RecordingTransport implements HTTPTransport {
  private last = 0
  lastBody = ''
  requests = 0
  constructor(private readonly inner: HTTPTransport) {}

  async send(request: HTTPRequest): Promise<HTTPResponse> {
    const wait = this.last + THROTTLE_MS - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    this.last = Date.now()
    this.requests++
    const response = await this.inner.send(request)
    this.lastBody = response.body
    return response
  }
}

// ESPN's week pool is ~9 MB, so allow longer than the app's 8 s.
const transport = new RecordingTransport(new FetchTransport(60_000))
const sleeper = new SleeperClient({ transport, retries: 2 })
const espn = new ESPNClient({ transport, retries: 2 })

// MARK: - Manifest

interface ManifestEntry {
  fetchedAt: string
  rows: number
  bytes: number
  /** False while the week's games are still being played; such files are refetched on the next run. */
  final: boolean
  source: string
  note?: string
}
interface Manifest {
  season: number
  leagueId: string
  updatedAt: string
  dataBranchCommit?: string
  layout: Record<string, string>
  files: Record<string, ManifestEntry>
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outDir = join(root, 'backtest-data', String(season))
const manifestPath = join(outDir, 'manifest.json')
const manifest: Manifest = existsSync(manifestPath)
  ? JSON.parse(readFileSync(manifestPath, 'utf8'))
  : { season, leagueId: LEAGUE_ID, updatedAt: '', layout: {}, files: {} }
manifest.layout = {
  sleeperProjections: 'sleeper/projections-wNN.json',
  sleeperStats: 'sleeper/stats-wNN.json',
  espnProjections: 'espn/projections-wNN.json',
  leagueMatchups: 'league/matchups-wNN.json',
  league: 'league/league.json',
  rosters: 'league/rosters.json',
  users: 'league/users.json',
  players: 'players-nfl.json',
  weekly: 'weekly-2026.json',
  usage: 'usage-2026.json',
  crosswalk: 'player-ids.json',
  injuries: 'injuries-2026.json',
  schedule: 'schedule-2026.json',
  espnRowFields: 'espnId, sleeperId?, name?, position?, team?, proTeamId?, season, week, appliedTotal? (ESPN PPR), stats (raw ESPN statId → value)',
}

const fresh = (rel: string) => !force && manifest.files[rel]?.final === true && existsSync(join(outDir, rel))

function save(rel: string, body: string, rows: number, final: boolean, source: string, note?: string) {
  const path = join(outDir, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body.endsWith('\n') ? body : body + '\n')
  manifest.files[rel] = { fetchedAt: new Date().toISOString(), rows, bytes: Buffer.byteLength(body), final, source, ...(note ? { note } : {}) }
  // Write as we go so an interrupted run keeps what it finished.
  manifest.updatedAt = new Date().toISOString()
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`  ${rel.padEnd(36)} ${String(rows).padStart(6)} rows${final ? '' : '  (week not final)'}`)
}

/** Array length, or the number of players in an `{ players: {...} }` data-branch file. */
function countRows(json: unknown): number {
  if (Array.isArray(json)) return json.length
  if (json && typeof json === 'object') {
    const players = (json as Record<string, unknown>).players
    if (players && typeof players === 'object') return Object.keys(players).length
    return Object.keys(json).length
  }
  return 0
}

const pad = (w: number) => String(w).padStart(2, '0')

// MARK: - Run

async function main() {
  mkdirSync(outDir, { recursive: true })
  console.log(`Backtest snapshot → ${outDir}  (season ${season}, weeks ${weeks.join(',')}${force ? ', --force' : ''})`)

  // 1. Data-branch files, pinned by commit.
  const commit = execFileSync('git', ['rev-parse', 'origin/data'], { cwd: root, encoding: 'utf8' }).trim()
  manifest.dataBranchCommit = commit
  for (const [rel, src] of Object.entries(DATA_BRANCH_FILES)) {
    if (fresh(rel)) continue
    const body = execFileSync('git', ['show', `origin/data:${src}`], { cwd: root, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 })
    save(rel, body, countRows(JSON.parse(body)), true, `git origin/data@${commit.slice(0, 10)}:${src}`)
  }

  // 2. League, once.
  const leagueFiles: [string, () => Promise<unknown[] | unknown>][] = [
    ['league/league.json', () => sleeper.league(LEAGUE_ID)],
    ['league/users.json', () => sleeper.members(LEAGUE_ID)],
    ['league/rosters.json', () => sleeper.rosters(LEAGUE_ID)],
  ]
  for (const [rel, call] of leagueFiles) {
    if (fresh(rel)) continue
    const decoded = await call()
    save(rel, transport.lastBody, Array.isArray(decoded) ? decoded.length : 1, true, `sleeper v1 league ${LEAGUE_ID}`,
      'Current state at fetch time — rosters change week to week; use league/matchups-wNN for the weekly lineups.')
  }

  // 3. Sleeper player pool — needed to join ESPN ids by name where the crosswalk misses.
  let playersBody: string
  if (fresh('players-nfl.json')) {
    playersBody = readFileSync(join(outDir, 'players-nfl.json'), 'utf8')
  } else {
    await sleeper.playerIndex()
    playersBody = transport.lastBody
    save('players-nfl.json', playersBody, countRows(JSON.parse(playersBody)), true, 'sleeper v1 /players/nfl')
  }
  const crosswalk = decodeCrosswalk(JSON.parse(readFileSync(join(outDir, 'player-ids.json'), 'utf8')))
  const mapper = new ESPNPlayerIDMapper(crosswalk, buildPlayerIndex(JSON.parse(playersBody)))

  // 4. Per week.
  for (const week of weeks) {
    console.log(`Week ${week}`)
    const files = {
      proj: `sleeper/projections-w${pad(week)}.json`,
      stats: `sleeper/stats-w${pad(week)}.json`,
      espn: `espn/projections-w${pad(week)}.json`,
      matchups: `league/matchups-w${pad(week)}.json`,
    }
    if (Object.values(files).every(fresh)) { console.log('  all final, skipped'); continue }

    const games = await sleeper.scores(season, week)
    const final = games.length > 0 && games.every((g) => g.status === 'complete')
    const note = final ? undefined : `${games.filter((g) => g.status === 'complete').length}/${games.length} games complete at fetch`

    if (!fresh(files.proj)) {
      const rows = await sleeper.projections(season, week, POSITIONS)
      save(files.proj, transport.lastBody, rows.length, final, `sleeper /projections/nfl/${season}/${week}`, note)
    }
    if (!fresh(files.stats)) {
      const rows = await sleeper.weekStats(season, week, POSITIONS)
      save(files.stats, transport.lastBody, rows.length, final, `sleeper /stats/nfl/${season}/${week}`, note)
    }
    if (!fresh(files.espn)) {
      const rows = await espn.espnProjections(season, week)
      let unmatched = 0
      const joined = rows.map((r) => {
        const id = r.sleeperId ?? mapper.sleeperID({ fullName: r.name, proTeamId: r.proTeamId, defaultPositionId: positionId(r.position) }, Number(r.espnId))
        if (id === syntheticID(Number(r.espnId))) { unmatched++; return r }
        return { ...r, sleeperId: id }
      })
      const espnNote = [note, `${unmatched} rows without a Sleeper id`].filter(Boolean).join('; ')
      save(files.espn, JSON.stringify(joined), joined.length, final,
        `espn leaguedefaults/3 kona_player_info scoringPeriodId=${week} (statSourceId 1, statSplitTypeId 1)`, espnNote)
    }
    if (!fresh(files.matchups)) {
      const rows = await sleeper.matchups(LEAGUE_ID, week)
      save(files.matchups, transport.lastBody, rows.length, final, `sleeper v1 /league/${LEAGUE_ID}/matchups/${week}`, note)
    }
  }

  console.log(`Done: ${transport.requests} requests. Manifest: ${manifestPath}`)
}

function positionId(position: string | undefined): number | undefined {
  return ({ QB: 1, RB: 2, WR: 3, TE: 4, K: 5, DEF: 16 } as Record<string, number>)[position ?? '']
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
