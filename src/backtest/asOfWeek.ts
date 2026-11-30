/**
 * A league context as it stood the morning of week N — the backtest's
 * no-lookahead guarantee. Every in-season input is cut to weeks before N:
 * Sleeper stat lines, nflverse weekly rows, usage / expected points, and so
 * defense-vs-position, replacement lines, league scale and the robust pace.
 * The stats-season rule mirrors `LeagueContextLoader`: this season becomes the
 * stats season once it has `MINIMUM_WEEKS_FOR_STATS_SEASON` weeks of games.
 */
import { MINIMUM_GAMES_FOR_LINE, seasonPaceBaselines } from '@core/Baselines'
import { ByeCalendar } from '@core/ByeWeeks'
import { KickoffCalendar } from '@core/GameClock'
import { InjuryReportFile, UsageFile } from '@core/InSeasonFiles'
import { nflverseTeam } from '@core/NFLTeams'
import { hasWeeklyProductionData, type Position } from '@core/Position'
import { parseSlots } from '@core/RosterSlots'
import type { ScheduleFile } from '@core/Schedule'
import { runSeasonScan } from '@core/SeasonProfile'
import { fromSleeper } from '@core/SleeperScoring'
import { WeeklyFile } from '@core/WeeklyStats'
import type { SleeperProjection, SleeperWeekStat } from '@data/insightsModels'
import { sleeperIDsByGSIS, type PlayerIDCrosswalk } from '@data/playerIdCrosswalk'
import { playerNflverseTeam, playerPosition, type PlayerIndex } from '@data/playerIndex'
import type { Provenance } from '@data/fetched'
import type { SleeperLeague, SleeperLeagueMember, SleeperMatchup } from '@data/sleeperModels'
import { memberLabel } from '@data/sleeperModels'
import { EMPTY_IN_SEASON, type InSeasonData } from '../models/league/InSeasonData'
import { LeagueContext, MINIMUM_WEEKS_FOR_STATS_SEASON, type Availability, type LeagueTeam } from '../models/league/LeagueContext'
import { CommandCenterProjector } from '../models/player/CommandCenterProjector'
import { DefenseLookup } from '../models/player/DefenseLookup'

/** Everything the backtest reads, decoded once from the snapshot. */
export interface SeasonData {
  season: number
  league: SleeperLeague
  members: SleeperLeagueMember[]
  players: PlayerIndex
  schedule: ScheduleFile
  crosswalk: PlayerIDCrosswalk
  /** Raw row-encoded nflverse weekly files by season: last season complete, this season to date. */
  weeklyJSON: Readonly<Record<number, unknown>>
  /** Raw row-encoded usage file for this season. */
  usageJSON?: unknown
  /** The official injury report by week (issued before that week's games). */
  injuriesJSON?: unknown
  /** Sleeper's actual lines, week → id. */
  stats: ReadonlyMap<number, ReadonlyMap<string, SleeperWeekStat>>
  /** Sleeper (Rotowire) pregame projections, week → id. */
  projections: ReadonlyMap<number, ReadonlyMap<string, SleeperProjection>>
  /** League matchups per week: rosters, starters and opponents as they were. */
  matchups: ReadonlyMap<number, readonly SleeperMatchup[]>
  /** Which roster is the user's, for the report's callout. */
  userRosterID?: number
  /** Roster id → owner user id, for manager names. */
  rosterOwners?: ReadonlyMap<number, string>
}

const SNAPSHOT: Provenance = { kind: 'bundled' }

/** Drops every row at or after `week` from a row-encoded file (`fields` + `players`). */
export function rowsBeforeWeek<T extends { fields: string[]; players: Record<string, unknown[][]>; _meta?: Record<string, unknown> }>(json: T, week: number): T {
  const w = json.fields.indexOf('week')
  if (w < 0) throw new Error('rowsBeforeWeek: no week field')
  const players: Record<string, unknown[][]> = {}
  for (const [id, rows] of Object.entries(json.players)) {
    const kept = rows.filter((r) => typeof r[w] === 'number' && (r[w] as number) < week)
    if (kept.length) players[id] = kept
  }
  const meta = json._meta ? { ...json._meta, weeks: ((json._meta.weeks as number[] | undefined) ?? []).filter((x) => x < week), complete: false } : undefined
  return { ...json, players, ...(meta ? { _meta: meta } : {}) }
}

/** Stat lines keyed by week, cut to weeks before `week`. */
function linesBefore<V>(byWeek: ReadonlyMap<number, ReadonlyMap<string, V>>, week: number): Map<number, ReadonlyMap<string, V>> {
  return new Map([...byWeek].filter(([w]) => w < week))
}

/** The context with one override: the team a player was on *that* week. */
class AsOfContext extends LeagueContext {
  teamThatWeek: ReadonlyMap<string, string> = new Map()
  override nflTeam(id: string): string | undefined {
    return this.teamThatWeek.get(id) ?? super.nflTeam(id)
  }
}

export interface AsOfWeek {
  week: number
  context: LeagueContext
  defense: DefenseLookup
  projector: CommandCenterProjector
  /** Every roster that week, by roster id. */
  teams: LeagueTeam[]
}

export function buildAsOfWeek(data: SeasonData, week: number): AsOfWeek {
  const priorWeeks = week - 1
  const statsSeason = priorWeeks >= MINIMUM_WEEKS_FOR_STATS_SEASON ? data.season : data.season - 1
  const rawWeekly = data.weeklyJSON[statsSeason]
  if (!rawWeekly) throw new Error(`no weekly file for ${statsSeason}`)
  const weekly = new WeeklyFile(statsSeason === data.season ? rowsBeforeWeek(rawWeekly as never, week) : rawWeekly)
  const usage = data.usageJSON ? new UsageFile(rowsBeforeWeek(data.usageJSON as never, week)) : undefined

  const template = parseSlots(data.league.rosterPositions)
  const scoring = fromSleeper(data.league.scoringSettings ?? {}, data.league.name ?? 'League')
  const teams = teamsForWeek(data, week)
  const seasonProfiles = runSeasonScan(weekly, scoring.profile)
  const baselines = seasonPaceBaselines(seasonProfiles, template, teams.length)
  // Week N's report is published before week N's games: pregame, not lookahead.
  const injuries = data.injuriesJSON ? new InjuryReportFile(data.injuriesJSON) : undefined
  const inSeason: InSeasonData = {
    ...EMPTY_IN_SEASON,
    weekStats: linesBefore(data.stats, week),
    usage,
    practiceReports: injuries?.reportsByPlayer(week) ?? new Map(),
  }
  const availability = new Map<string, Availability>()
  for (const t of teams) {
    const starting = new Set(t.starterIDs)
    for (const e of t.roster) {
      availability.set(e.id, t.isUser ? { kind: 'mine' }
        : starting.has(e.id) ? { kind: 'rivalStarter', rosterID: t.rosterID, manager: t.manager }
        : { kind: 'rivalBench', rosterID: t.rosterID, manager: t.manager })
    }
  }
  const unsupported = new Set<Position>()
  for (const slot of template.starters) {
    for (const p of slot.dedicated ? [slot.dedicated] : slot.eligible) if (!hasWeeklyProductionData(p)) unsupported.add(p)
  }
  const context = new AsOfContext({
    league: data.league,
    scheduleSeason: data.season,
    statsSeason,
    currentSeasonWeeks: priorWeeks,
    template,
    scoring,
    teams,
    userRosterID: data.userRosterID ?? -1,
    byeCalendar: new ByeCalendar(data.schedule),
    kickoffs: new KickoffCalendar(data.schedule),
    now: () => 0,
    schedule: data.schedule,
    weekly,
    currentWeek: week,
    seasonWeeks: Object.keys(data.schedule.byWeek).filter((k) => /^\d+$/.test(k)).map(Number).sort((a, b) => a - b),
    seasonProfiles,
    baselines,
    sleeperIDsByGSIS: sleeperIDsByGSIS(data.crosswalk),
    availabilityBySleeperID: availability,
    unsupportedPositions: [...unsupported].sort(),
    players: data.players,
    provenance: SNAPSHOT,
    sleeperProvenance: SNAPSHOT,
    staticProvenance: SNAPSHOT,
    inSeason,
  })
  // The team on the pregame projection line is who he played for that week;
  // the player index only knows today's team.
  const teamThatWeek = new Map<string, string>()
  for (const [id, p] of data.projections.get(week) ?? []) {
    const t = nflverseTeam(p.team)
    if (t) teamThatWeek.set(id, t)
  }
  context.teamThatWeek = teamThatWeek
  const defense = DefenseLookup.build(context)
  return { week, context, defense, projector: new CommandCenterProjector(context, defense, undefined, priorSeason(data, context)), teams }
}

const priorSeasonCache = new WeakMap<SeasonData, Map<string, Map<string, number>>>()

/**
 * Last season's points per game, in this context's scoring, by Sleeper id —
 * a completed season, so never lookahead. Players under the minimum games
 * for a line are left out, as they are from the baselines.
 */
function priorSeason(data: SeasonData, context: LeagueContext): Map<string, number> {
  const key = JSON.stringify(data.league.scoringSettings ?? {})
  let byScoring = priorSeasonCache.get(data)
  if (!byScoring) { byScoring = new Map(); priorSeasonCache.set(data, byScoring) }
  const cached = byScoring.get(key)
  if (cached) return cached
  const out = new Map<string, number>()
  const raw = data.weeklyJSON[data.season - 1]
  if (raw) {
    for (const p of runSeasonScan(new WeeklyFile(raw), context.scoring.profile)) {
      const id = context.sleeperIDsByGSIS[p.gsisID]
      if (id && p.games >= MINIMUM_GAMES_FOR_LINE) out.set(id, p.pointsPerGame)
    }
  }
  byScoring.set(key, out)
  return out
}

/** Rosters and starters exactly as each team had them in week N. */
export function teamsForWeek(data: SeasonData, week: number): LeagueTeam[] {
  const names = new Map(data.members.map((m) => [m.userID, memberLabel(m)] as const))
  return (data.matchups.get(week) ?? []).map((m) => {
    const ownerID = data.rosterOwners?.get(m.rosterID)
    const roster = (m.players ?? []).map((id) => {
      const p = data.players.players[id]
      return { id, position: p ? playerPosition(p) : undefined, team: (p && playerNflverseTeam(p)) ?? p?.team }
    })
    return {
      rosterID: m.rosterID,
      ownerID,
      manager: (ownerID && names.get(ownerID)) || `Roster ${m.rosterID}`,
      isUser: m.rosterID === data.userRosterID,
      roster,
      starterIDs: (m.starters ?? []).filter((id) => id && id !== '0'),
      rawStarters: m.starters ?? [],
      reserveIDs: [],
    }
  })
}
