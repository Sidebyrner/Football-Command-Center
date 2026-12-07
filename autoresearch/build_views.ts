/**
 * LOCKED. Turns the cached nflverse history into pregame views and actuals.
 *
 *   npx vite-node --config vitest.config.ts autoresearch/build_views.ts [--scoring=path/to/scoring_settings.json]
 *
 * Every season goes through the app's own walk-forward backtest:
 * a synthetic 12-team league per season (`nflverseSeasonData`) whose stat
 * lines are nflverse rows in Sleeper's keys, then `Backtest.week(W)` →
 * `buildAsOfWeek`, which cuts every input to weeks before W. The view for a
 * player is read off that context (`viewsForWeek`), so the model sees exactly
 * what the app would have seen that morning.
 *
 * Output (gitignored): data/cache/<scoringKey>/{views,actuals}/<season>-<WW>.json,
 * with the holdout season under data/cache/<scoringKey>/holdout/ so dev runs never open it.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeSchedule, weekLines } from '@core/Schedule'
import { runSeasonScan, type SeasonProfile } from '@core/SeasonProfile'
import { SLEEPER_STANDARD } from '@core/SleeperStatScoring'
import { WeeklyFile } from '@core/WeeklyStats'
import { decodeCrosswalk } from '@data/playerIdCrosswalk'
import { buildPlayerIndex } from '@data/playerIndex'
import { decodeLeague, decodeMatchup } from '@data/sleeperModels'
import type { SleeperProjection, SleeperWeekStat } from '@data/insightsModels'
import { played } from '@data/insightsModels'
import type { SeasonData } from '../src/backtest/asOfWeek'
import { Backtest, type Scoring } from '../src/backtest/sources'
import type { Designation, GameLine, PregameView, SkillPosition, Teammate, UsageWeek } from './view'

const HERE = dirname(fileURLToPath(import.meta.url))
export const DATA = join(HERE, 'data')
export const RAW = join(DATA, 'raw')

export const TRAIN_SEASONS = [2021, 2022, 2023, 2024]
export const DEV_SEASONS = [2025]
export const HOLDOUT_SEASON = 2026
export const REG_WEEKS = 18

/** Eligible = top N by that week's offensive snaps at each position (documented in program.md). */
export const ELIGIBLE_PER_POSITION: Readonly<Record<SkillPosition, number>> = { QB: 32, RB: 60, WR: 84, TE: 36 }
const SKILL = new Set<string>(['QB', 'RB', 'WR', 'TE'])
export const isSkill = (p: string | undefined): p is SkillPosition => p !== undefined && SKILL.has(p)

/** Default grading scoring: Sleeper standard + half a point per catch. */
export const HALF_PPR: Readonly<Record<string, number>> = { ...SLEEPER_STANDARD, rec: 0.5 }

/** The synthetic league's lineup: a standard 12-team 1QB/2RB/2WR/1TE/1FLEX/K/DEF league. */
const ROSTER_POSITIONS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN']
const TEAMS = 12

const readJSON = (p: string): any => JSON.parse(readFileSync(p, 'utf8'))

// MARK: - nflverse → Sleeper-shaped stat lines

type Row = Record<string, number | string | null>

/**
 * One nflverse weekly tuple in Sleeper's stat keys, so the app's Sleeper
 * scorer and robust pace run on it unchanged. Bonuses nflverse can't derive
 * (40+ yard plays) are absent, not zero.
 */
export function sleeperStatsFromNflverse(r: Row, position: string | undefined): Record<string, number> {
  const n = (k: string) => (typeof r[k] === 'number' ? (r[k] as number) : 0)
  const s: Record<string, number> = {
    gp: 1,
    pass_cmp: n('cmp'), pass_att: n('att'), pass_inc: n('att') - n('cmp'), pass_yd: n('pass_yd'), pass_td: n('pass_td'),
    pass_int: n('int'), pass_sack: n('sack'), pass_fd: n('pass_fd'), pass_2pt: n('pass_2pt'),
    rush_att: n('car'), rush_yd: n('rush_yd'), rush_td: n('rush_td'), rush_fd: n('rush_fd'), rush_2pt: n('rush_2pt'),
    rec: n('rec'), rec_tgt: n('tgt'), rec_yd: n('rec_yd'), rec_td: n('rec_td'), rec_fd: n('rec_fd'), rec_2pt: n('rec_2pt'),
    fum_lost: n('rush_fl') + n('rec_fl') + n('sack_fl'), st_td: n('st_td'),
    bonus_pass_yd_300: n('pass_yd') >= 300 ? 1 : 0, bonus_pass_yd_400: n('pass_yd') >= 400 ? 1 : 0,
    bonus_rush_yd_100: n('rush_yd') >= 100 ? 1 : 0, bonus_rush_yd_200: n('rush_yd') >= 200 ? 1 : 0,
    bonus_rec_yd_100: n('rec_yd') >= 100 ? 1 : 0, bonus_rec_yd_200: n('rec_yd') >= 200 ? 1 : 0,
  }
  if (position === 'TE') s.bonus_rec_te = n('rec')
  if (position === 'RB') s.bonus_rec_rb = n('rec')
  if (position === 'WR') s.bonus_rec_wr = n('rec')
  // Not scoring keys: carried for the view.
  if (typeof r.tgt_share === 'number') s.ar_tgt_share = r.tgt_share
  if (typeof r.ay_share === 'number') s.ar_ay_share = r.ay_share
  return s
}

const rowsOf = (json: any): [string, Row[]][] =>
  Object.entries(json.players as Record<string, unknown[][]>).map(([id, rows]) => [id,
    rows.map((t) => Object.fromEntries((json.fields as string[]).map((f, i) => [f, t[i] as number | string | null])))])

/** A season as `SeasonData`, from nflverse only: ids are gsis ids, the league is synthetic. */
export function nflverseSeasonData(season: number, scoringSettings: Readonly<Record<string, number>>): SeasonData {
  const dir = join(RAW, String(season))
  const weekly = readJSON(join(dir, `weekly/${season}.json`))
  const prior = readJSON(join(RAW, String(season - 1), `weekly/${season - 1}.json`))
  const names = new Map<string, { n?: string; p?: string }>([...Object.entries(prior.meta ?? {}), ...Object.entries(weekly.meta ?? {})] as [string, { n?: string; p?: string }][])

  const stats = new Map<number, Map<string, SleeperWeekStat>>()
  const teamByWeek = new Map<string, Map<number, string>>()
  const lastTeam = new Map<string, string>()
  for (const [id, rows] of rowsOf(weekly)) {
    const pos = names.get(id)?.p
    for (const r of rows) {
      const week = r.week as number
      if (!(week >= 1 && week <= REG_WEEKS)) continue
      const team = typeof r.team === 'string' ? r.team : undefined
      const line: SleeperWeekStat = { playerID: id, week, team, opponent: (r.opp as string) ?? undefined, stats: sleeperStatsFromNflverse(r, pos) }
      if (!stats.has(week)) stats.set(week, new Map())
      stats.get(week)!.set(id, line)
      if (team) { if (!teamByWeek.has(id)) teamByWeek.set(id, new Map()); teamByWeek.get(id)!.set(week, team); lastTeam.set(id, team) }
    }
  }
  for (const [id, rows] of rowsOf(prior)) if (!lastTeam.has(id)) { const t = rows.at(-1)?.team; if (typeof t === 'string') lastTeam.set(id, t) }

  // Player index + identity crosswalk (gsis → gsis).
  const playersJSON: Record<string, unknown> = {}
  const crosswalkJSON: Record<string, unknown> = {}
  for (const [id, m] of names) {
    if (!m.n) continue
    playersJSON[id] = { full_name: m.n, position: m.p, team: lastTeam.get(id), active: true }
    crosswalkJSON[id] = { gsisId: id, name: m.n, position: m.p }
  }

  // "Projections" carry only the team he was on that week (or the last one before it) for the as-of context.
  const projections = new Map<number, Map<string, SleeperProjection>>()
  const matchups = new Map<number, ReturnType<typeof decodeMatchup>[]>()
  const emptyRosters = Array.from({ length: TEAMS }, (_, i) => decodeMatchup({ roster_id: i + 1, matchup_id: Math.floor(i / 2) + 1, players: [], starters: [] }))
  for (let week = 1; week <= REG_WEEKS; week++) {
    const p = new Map<string, SleeperProjection>()
    for (const [id, byWeek] of teamByWeek) {
      let team = byWeek.get(week)
      if (!team) for (let w = week - 1; w >= 1 && !team; w--) team = byWeek.get(w)
      if (team) p.set(id, { playerID: id, week, team, stats: {} })
    }
    projections.set(week, p)
    matchups.set(week, emptyRosters)
  }

  return {
    season,
    league: decodeLeague({ league_id: `autoresearch-${season}`, name: 'Autoresearch', season: String(season), total_rosters: TEAMS, roster_positions: ROSTER_POSITIONS, scoring_settings: { ...scoringSettings } }),
    members: [],
    players: buildPlayerIndex(playersJSON, 0),
    schedule: decodeSchedule(readJSON(join(dir, `schedule-${season}.json`))),
    crosswalk: decodeCrosswalk({ players: crosswalkJSON }),
    weeklyJSON: { [season]: weekly, [season - 1]: prior },
    usageJSON: readJSON(join(dir, `usage-${season}.json`)),
    injuriesJSON: readJSON(join(dir, `injuries-${season}.json`)),
    stats,
    projections,
    matchups,
    userRosterID: -1,
  }
}

// MARK: - Views

const DESIGNATIONS = new Set<string>(['Out', 'Doubtful', 'Questionable'])

/** Last season's scored weeks by gsis id, in the backtest's scoring (a completed season: never lookahead). */
const lastSeasonCache = new WeakMap<Backtest, Map<string, SeasonProfile>>()
function lastSeasonProfiles(bt: Backtest, week: number): Map<string, SeasonProfile> {
  let m = lastSeasonCache.get(bt)
  if (!m) {
    m = new Map()
    const raw = bt.data.weeklyJSON[bt.data.season - 1]
    if (raw) for (const p of runSeasonScan(new WeeklyFile(raw), bt.week(week).context.scoring.profile)) m.set(p.gsisID, p)
    lastSeasonCache.set(bt, m)
  }
  return m
}

function usageBefore(bt: Backtest, week: number, gsis: string | undefined): UsageWeek[] {
  const usage = bt.week(week).context.inSeason.usage
  if (!usage || gsis === undefined) return []
  return usage.weeks(gsis).filter((u) => u.week < week).map((u) => ({
    week: u.week, xfp: u.expectedPoints, snaps: u.offensiveSnaps, snapShare: u.offensiveSnapShare, targets: u.targets, carries: u.rushAttempts,
  }))
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : undefined)

/**
 * Views for `ids` the morning of `week`, read off the app's as-of context.
 * Players unknown to the pool or not at QB/RB/WR/TE get no view.
 */
export function viewsForWeek(bt: Backtest, week: number, ids: readonly string[]): PregameView[] {
  const asOf = bt.week(week)
  const { context, projector } = asOf
  const lines = weekLines(context.schedule, week)
  const lastSeason = lastSeasonProfiles(bt, week)
  const statWeeks = [...bt.data.stats.keys()].filter((w) => w < week).sort((a, b) => a - b)

  // Teammates listed Out/Doubtful, by team.
  const outByTeam = new Map<string, Teammate[]>()
  for (const [gsis, report] of context.inSeason.practiceReports) {
    const d = report.designation
    if (d !== 'Out' && d !== 'Doubtful') continue
    const id = context.sleeperIDsByGSIS[gsis]
    if (!id) continue
    const pos = context.position(id)
    const team = context.nflTeam(id)
    if (!isSkill(pos) || !team) continue
    const xfp = mean(usageBefore(bt, week, gsis).map((u) => u.xfp).filter((x): x is number => x !== undefined))
    if (!outByTeam.has(team)) outByTeam.set(team, [])
    outByTeam.get(team)!.push({ id, position: pos, designation: d, xfpPerGame: xfp })
  }

  const out: PregameView[] = []
  for (const id of ids) {
    const inputs = bt.inputs(id, week)
    const position = context.position(id)
    if (!inputs || !isSkill(position)) continue
    const gsis = context.gsisIDsBySleeper.get(id)
    const team = context.nflTeam(id)
    const line = team ? lines[team] : undefined
    const games: GameLine[] = []
    for (const w of statWeeks) {
      const l = bt.data.stats.get(w)?.get(id)
      const points = bt.actual(id, w)
      if (!l || points === undefined) continue
      games.push({
        week: w, points,
        targets: l.stats.rec_tgt, carries: l.stats.rush_att, receptions: l.stats.rec, passAttempts: l.stats.pass_att,
        targetShare: l.stats.ar_tgt_share, airYardsShare: l.stats.ar_ay_share,
      })
    }
    const prof = gsis ? lastSeason.get(gsis) : undefined
    const designation = inputs.designation && DESIGNATIONS.has(inputs.designation) ? inputs.designation as Designation : undefined
    out.push({
      id, name: context.playerName(id), position, season: bt.data.season, week, team, opponent: line?.opponent,
      games,
      usage: usageBefore(bt, week, gsis),
      lastSeasonPointsPerGame: inputs.lastSeasonPointsPerGame,
      priorSeasonPointsPerGame: projector.priorSeason.get(id),
      lastSeasonGames: prof ? prof.weeks.map((w) => w.points) : [],
      replacementLine: inputs.replacementLine,
      leagueScale: inputs.leagueScale,
      usageLoaded: inputs.usageLoaded !== false,
      designation,
      opponentAllowedPerGame: inputs.opponentAllowedPerGame,
      leagueAverageAllowed: inputs.leagueAverageAllowed,
      teamImpliedPoints: inputs.teamImpliedPoints,
      opponentImpliedPoints: inputs.opponentImpliedPoints,
      averageImpliedPoints: inputs.averageImpliedPoints,
      teamSpread: line?.spread === undefined ? undefined : -line.spread,
      teammatesOut: (team ? outByTeam.get(team) ?? [] : []).filter((t) => t.id !== id),
    })
  }
  return out
}

// MARK: - Actuals and eligibility (grading side only; never shown to the model)

export interface Actual {
  points: number
  position: SkillPosition
  snaps?: number
  eligible: boolean
}

/** Who played in `week`, what he scored, and whether he is in the graded top N by snaps. */
export function actualsForWeek(bt: Backtest, week: number): Record<string, Actual> {
  const context = bt.week(week).context
  const snapsAt = snapsForWeek(bt.data, week)
  const all: [string, Actual][] = []
  for (const [id, line] of bt.data.stats.get(week) ?? []) {
    if (!played(line)) continue
    const position = context.position(id)
    if (!isSkill(position)) continue
    const points = bt.actual(id, week)
    if (points === undefined) continue
    const gsis = context.gsisIDsBySleeper.get(id)
    all.push([id, { points, position, snaps: gsis ? snapsAt.get(gsis) : undefined, eligible: false }])
  }
  for (const pos of Object.keys(ELIGIBLE_PER_POSITION) as SkillPosition[]) {
    const ranked = all.filter(([, a]) => a.position === pos && a.snaps !== undefined && a.snaps > 0)
      .sort(([ia, a], [ib, b]) => b.snaps! - a.snaps! || (ia < ib ? -1 : 1))
    for (const [, a] of ranked.slice(0, ELIGIBLE_PER_POSITION[pos])) a.eligible = true
  }
  return Object.fromEntries(all)
}

/** Offensive snaps in `week` by gsis id, read from the full (uncut) usage file. */
function snapsForWeek(data: SeasonData, week: number): Map<string, number> {
  const out = new Map<string, number>()
  const u = data.usageJSON as { fields: string[]; players: Record<string, unknown[][]> } | undefined
  if (!u) return out
  const wi = u.fields.indexOf('week')
  const si = u.fields.indexOf('off_snp')
  for (const [gsis, rows] of Object.entries(u.players)) {
    for (const r of rows) if (r[wi] === week && typeof r[si] === 'number') out.set(gsis, r[si] as number)
  }
  return out
}

// MARK: - Cache

export function scoringKey(id: string, settings: Readonly<Record<string, number>>): string {
  const sorted = Object.fromEntries(Object.entries(settings).sort(([a], [b]) => (a < b ? -1 : 1)))
  return `${id}-${createHash('sha256').update(JSON.stringify(sorted)).digest('hex').slice(0, 8)}`
}

export const cacheDir = (key: string) => join(DATA, 'cache', key)
const pad = (w: number) => String(w).padStart(2, '0')
export const weekFile = (key: string, kind: 'views' | 'actuals' | 'holdout', season: number, week: number, suffix = '') =>
  join(cacheDir(key), kind, `${season}-${pad(week)}${suffix}.json`)

export interface ViewFile { season: number; week: number; scoring: string; views: PregameView[] }
export interface ActualsFile { season: number; week: number; scoring: string; players: Record<string, Actual> }

/** Weeks of a season with final stats. */
export function completedWeeks(season: number): number[] {
  const w = readJSON(join(RAW, String(season), `weekly/${season}.json`))._meta.weeks as number[]
  return w.filter((x) => x >= 1 && x <= REG_WEEKS).sort((a, b) => a - b)
}

export function buildSeason(season: number, scoring: Scoring, key: string, log = console.log): void {
  const holdout = season === HOLDOUT_SEASON
  const bt = new Backtest(nflverseSeasonData(season, scoring.settings), scoring)
  for (const week of completedWeeks(season)) {
    const actuals = actualsForWeek(bt, week)
    const ids = Object.entries(actuals).filter(([, a]) => a.eligible).map(([id]) => id).sort()
    const views = viewsForWeek(bt, week, ids)
    const vPath = holdout ? weekFile(key, 'holdout', season, week, '.views') : weekFile(key, 'views', season, week)
    const aPath = holdout ? weekFile(key, 'holdout', season, week, '.actuals') : weekFile(key, 'actuals', season, week)
    mkdirSync(dirname(vPath), { recursive: true })
    mkdirSync(dirname(aPath), { recursive: true })
    writeFileSync(vPath, JSON.stringify({ season, week, scoring: key, views } satisfies ViewFile))
    writeFileSync(aPath, JSON.stringify({ season, week, scoring: key, players: actuals } satisfies ActualsFile))
    log(`  ${season} wk ${pad(week)}: ${views.length}/${ids.length} eligible with a view`)
  }
}

export async function buildMain() {
  const arg = process.argv.find((a) => a.startsWith('--scoring='))
  const scoring: Scoring = arg
    ? { id: 'league', label: 'League', settings: readJSON(arg.split('=')[1]).scoring_settings ?? readJSON(arg.split('=')[1]) }
    : { id: 'ppr', label: 'Half PPR', settings: HALF_PPR }
  const key = scoringKey(arg ? 'league' : 'half', scoring.settings)
  const seasonsArg = process.argv.find((a) => a.startsWith('--seasons='))
  const seasons = seasonsArg ? seasonsArg.split('=')[1].split(',').map(Number) : [...TRAIN_SEASONS, ...DEV_SEASONS, HOLDOUT_SEASON]
  console.log(`building views → ${cacheDir(key)}`)
  for (const season of seasons) {
    const t = Date.now()
    buildSeason(season, scoring, key)
    console.log(`${season} done in ${((Date.now() - t) / 1000).toFixed(1)}s`)
  }
  writeFileSync(join(cacheDir(key), 'scoring.json'), JSON.stringify({ key, settings: scoring.settings }, null, 2))
}

