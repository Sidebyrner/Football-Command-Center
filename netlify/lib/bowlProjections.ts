/**
 * Pregame projections for the playoff hub from the app's own model, the
 * Command Center projection (`src/core/CommandCenterProjection.ts`). It is
 * built the way the backtest builds a week (`buildAsOfWeek`): from Sleeper
 * and the nflverse files on the repo's `data` branch, as they stood before
 * that week's games, in the league's own scoring. Every player on every
 * roster gets a number, so a lineup can change and its total still adds up.
 */
import { decodeSchedule } from '../../src/core/Schedule'
import { decodeWeekStat, type SleeperWeekStat } from '../../src/data/insightsModels'
import { decodeCrosswalk } from '../../src/data/playerIdCrosswalk'
import { buildPlayerIndex } from '../../src/data/playerIndex'
import { decodeLeague, decodeMember, decodeRoster, type SleeperMatchup } from '../../src/data/sleeperModels'
import { buildAsOfWeek, type SeasonData } from '../../src/backtest/asOfWeek'

const SLEEPER = 'https://api.sleeper.app'
const STATIC = 'https://raw.githubusercontent.com/Sidebyrner/Football-Command-Center/data/'
const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB']

/** Fetches JSON; a missing optional file is `undefined`, anything else that fails throws. */
export type GetJSON = (url: string, ttlMs: number) => Promise<unknown>

export interface WeekProjections {
  week: number
  computedAt: number
  /** Sleeper player id → projected points in league scoring. Players the model can't place are left out. */
  points: Record<string, number>
}

const optional = (p: Promise<unknown>) => p.catch(() => undefined)

/** Projects every rostered player for `week`, from Sleeper stat lines for the weeks before it. */
export async function projectWeek(
  get: GetJSON,
  opts: { leagueID: string; season: number; week: number; now: number; /** Players the hub froze onto a roster who may since have left it in Sleeper. */ alsoIDs?: readonly string[] },
): Promise<WeekProjections> {
  const { leagueID, season, week, now } = opts
  const statWeeks = Array.from({ length: Math.max(0, week - 1) }, (_, i) => i + 1)
  const [league, users, rosters, players, schedule, weeklyNow, weeklyLast, crosswalk, usage, injuries, ...weekStats] = await Promise.all([
    get(`${SLEEPER}/v1/league/${leagueID}`, 3600_000),
    get(`${SLEEPER}/v1/league/${leagueID}/users`, 3600_000),
    get(`${SLEEPER}/v1/league/${leagueID}/rosters`, 600_000),
    get(`${SLEEPER}/v1/players/nfl`, 3600_000),
    get(`${STATIC}schedule-${season}.json`, 3600_000),
    get(`${STATIC}weekly/${season}.json`, 3600_000),
    get(`${STATIC}weekly/${season - 1}.json`, 6 * 3600_000),
    get(`${STATIC}player-ids.json`, 6 * 3600_000),
    optional(get(`${STATIC}usage-${season}.json`, 3600_000)),
    optional(get(`${STATIC}injuries-${season}.json`, 3600_000)),
    ...statWeeks.map((w) => get(
      `${SLEEPER}/stats/nfl/${season}/${w}?season_type=regular${POSITIONS.map((p) => `&position%5B%5D=${p}`).join('')}&order_by=pts_std`,
      3600_000,
    )),
  ])

  const stats = new Map<number, Map<string, SleeperWeekStat>>()
  statWeeks.forEach((w, i) => {
    const byID = new Map<string, SleeperWeekStat>()
    for (const raw of (weekStats[i] as unknown[] | undefined) ?? []) {
      try {
        const line = decodeWeekStat(raw)
        if (!byID.has(line.playerID)) byID.set(line.playerID, line)
      } catch { /* a row Sleeper sent half-filled */ }
    }
    stats.set(w, byID)
  })

  const decodedRosters = (rosters as unknown[]).map(decodeRoster)
  // Each team as it stands now; who starts doesn't change a player's projection.
  const matchups: SleeperMatchup[] = decodedRosters.map((r) => ({ rosterID: r.rosterID, players: r.players ?? [], starters: [] }))
  const data: SeasonData = {
    season,
    league: decodeLeague(league),
    members: (users as unknown[]).map(decodeMember),
    players: buildPlayerIndex(players, now),
    schedule: decodeSchedule(schedule),
    crosswalk: decodeCrosswalk(crosswalk),
    weeklyJSON: { [season]: weeklyNow, [season - 1]: weeklyLast },
    usageJSON: usage,
    injuriesJSON: injuries,
    stats,
    projections: new Map(),
    matchups: new Map([[week, matchups]]),
    rosterOwners: new Map(decodedRosters.filter((r) => r.ownerID).map((r) => [r.rosterID, r.ownerID!] as const)),
  }

  const { projector } = buildAsOfWeek(data, week)
  const points: Record<string, number> = {}
  for (const id of new Set([...decodedRosters.flatMap((r) => r.players ?? []), ...(opts.alsoIDs ?? [])])) {
    const weekly = projector.project(id)?.weekly
    if (weekly !== undefined && Number.isFinite(weekly)) points[id] = Math.round(weekly * 10) / 10
  }
  return { week, computedAt: now, points }
}
