/**
 * The hub's bragging rights: Sleeper's bracket helpers, the best possible
 * lineup, weekly awards and the Hall of Flush. Pure rules, shared by the
 * function and the page. The games themselves are in games.ts.
 */
import { roundHalfUp } from '../rounding'
import { slotAccepts, type BowlPlayer, type BracketMatch, type Lineup } from './rules'

// MARK: - Sleeper's placement games

/** A team in a match, by Sleeper's ID or by "the winner/loser of match m". */
function resolve(bracket: readonly BracketMatch[], id: number | null | undefined, from: BracketMatch['t1_from']): number | undefined {
  if (typeof id === 'number') return id
  if (!from) return undefined
  const ref = bracket.find((m) => m.m === (from.w ?? from.l))
  const team = from.w !== undefined ? ref?.w : ref?.l
  return typeof team === 'number' ? team : undefined
}

/** The teams in a match, as far as the bracket has settled them. */
export function teamsInMatch(bracket: readonly BracketMatch[], m: BracketMatch): number[] {
  return [resolve(bracket, m.t1, m.t1_from), resolve(bracket, m.t2, m.t2_from)].filter((t): t is number => t !== undefined)
}

/** The Sleeper game a team plays in `week`, if any. Round r is played in `firstWeek + r - 1`. */
export function sleeperGame(bracket: readonly BracketMatch[], team: number, week: number, firstWeek: number): BracketMatch | undefined {
  const round = week - firstWeek + 1
  return bracket.find((m) => m.r === round && teamsInMatch(bracket, m).includes(team))
}

export function placementLabel(p: number | null | undefined): string {
  if (p === 1) return 'the final'
  if (p === undefined || p === null) return 'a playoff game'
  const suffix = p % 10 === 1 && p !== 11 ? 'st' : p % 10 === 2 && p !== 12 ? 'nd' : p % 10 === 3 && p !== 13 ? 'rd' : 'th'
  return `the ${p}${suffix}-place game`
}

// MARK: - Best possible lineup

/**
 * Minimum-cost assignment of rows to columns (rows ≤ columns), the Hungarian
 * method. Returns the column for each row.
 */
function assign(cost: number[][]): number[] {
  const n = cost.length
  const m = cost[0]?.length ?? 0
  const u = new Array<number>(n + 1).fill(0)
  const v = new Array<number>(m + 1).fill(0)
  const p = new Array<number>(m + 1).fill(0)
  const way = new Array<number>(m + 1).fill(0)
  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    const minv = new Array<number>(m + 1).fill(Infinity)
    const used = new Array<boolean>(m + 1).fill(false)
    do {
      used[j0] = true
      const i0 = p[j0]!
      let delta = Infinity
      let j1 = 0
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue
        const cur = cost[i0 - 1]![j - 1]! - u[i0]! - v[j]!
        if (cur < minv[j]!) { minv[j] = cur; way[j] = j0 }
        if (minv[j]! < delta) { delta = minv[j]!; j1 = j }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) { u[p[j]!]! += delta; v[j]! -= delta } else minv[j]! -= delta
      }
      j0 = j1
    } while (p[j0] !== 0)
    do { const j1 = way[j0]!; p[j0] = p[j1]!; j0 = j1 } while (j0)
  }
  const out = new Array<number>(n).fill(-1)
  for (let j = 1; j <= m; j++) if (p[j]) out[p[j]! - 1] = j - 1
  return out
}

/** The highest-scoring legal lineup from a roster: what a manager could have started. */
export function bestLineup(slots: readonly string[], roster: readonly BowlPlayer[], points: Record<string, number>): { lineup: Lineup; total: number } {
  if (slots.length === 0) return { lineup: [], total: 0 }
  const NO = 1e9
  // One column per player plus one "leave it empty" column per slot, so every slot has a legal choice.
  const cols = roster.length + slots.length
  const cost = slots.map((slot) => {
    const row = new Array<number>(cols).fill(0)
    roster.forEach((p, j) => { row[j] = slotAccepts(slot, p.positions) ? -(points[p.id] ?? 0) : NO })
    return row
  })
  const pick = assign(cost)
  const lineup: Lineup = pick.map((j, i) => (j >= 0 && j < roster.length && cost[i]![j]! < NO ? roster[j]!.id : null))
  const total = roundHalfUp(lineup.reduce((s, id) => s + (id ? points[id] ?? 0 : 0), 0), 2)
  return { lineup, total }
}

// MARK: - Helpers

/** The one with the strictly highest (or lowest) value, or undefined on a tie. */
function only<T>(items: readonly T[], value: (t: T) => number, pick: 'max' | 'min'): T | undefined {
  if (items.length === 0) return undefined
  const sorted = [...items].sort((a, b) => (pick === 'max' ? value(b) - value(a) : value(a) - value(b)))
  return sorted.length > 1 && value(sorted[0]!) === value(sorted[1]!) ? undefined : sorted[0]
}

// MARK: - Weekly awards

export interface WeekAwards {
  /** Highest starters' total among the teams on the hub that week. */
  top?: { rosterID: number; total: number }
  /** Bowl Week: the top-scoring player in the league. */
  mvp?: { rosterID: number; playerID: string; points: number }
  /** Bowl Week: the lowest team score in the league, champions included. */
  sewerRat?: { rosterID: number; total: number }
  /** Most points left on the bench: the best lineup the roster allowed, minus the one started. */
  benchBlunder?: { rosterID: number; left: number; best: number; actual: number }
  /** The lowest-scoring starter whose game has kicked off. */
  dud?: { rosterID: number; playerID: string; points: number }
}

export function weekAwards(args: {
  teams: readonly number[]
  slots: readonly string[]
  lineups: Record<number, Lineup>
  rosters: Record<number, readonly BowlPlayer[]>
  points: Record<string, number>
  totals: Record<number, number>
  /** True once a player's game has kicked off. */
  played: (playerID: string) => boolean
  /** The last week: add the Bowl Week MVP and Sewer Rat. */
  bowlWeek?: boolean
}): WeekAwards {
  const out: WeekAwards = {}
  if (args.teams.length === 0) return out

  const top = only(args.teams, (r) => args.totals[r] ?? 0, 'max')
  if (top !== undefined && (args.totals[top] ?? 0) > 0) out.top = { rosterID: top, total: args.totals[top] ?? 0 }

  const blunders = args.teams.map((rosterID) => {
    const actual = roundHalfUp((args.lineups[rosterID] ?? []).reduce((s, id) => s + (id ? args.points[id] ?? 0 : 0), 0), 2)
    const best = bestLineup(args.slots, args.rosters[rosterID] ?? [], args.points).total
    return { rosterID, actual, best, left: roundHalfUp(Math.max(0, best - actual), 2) }
  })
  const worst = only(blunders, (b) => b.left, 'max')
  if (worst && worst.left > 0) out.benchBlunder = worst

  const starters = args.teams.flatMap((rosterID) =>
    (args.lineups[rosterID] ?? [])
      .filter((id): id is string => Boolean(id) && args.played(id!))
      .map((playerID) => ({ rosterID, playerID, points: args.points[playerID] ?? 0 })))
  const dud = only(starters, (s) => s.points, 'min')
  if (dud) out.dud = dud

  if (args.bowlWeek) {
    const mvp = only(starters, (s) => s.points, 'max')
    if (mvp && mvp.points > 0) out.mvp = mvp
    const rat = only(args.teams, (r) => args.totals[r] ?? 0, 'min')
    if (rat !== undefined && starters.length > 0) out.sewerRat = { rosterID: rat, total: args.totals[rat] ?? 0 }
  }

  return out
}

// MARK: - Hall of Flush

export interface HallTeam { name: string; owner?: string }

/** One season's titles, kept from year to year. */
export interface HallEntry {
  season: number
  champion?: HallTeam
  bronze?: HallTeam
  plungerCup?: HallTeam
  flushed?: HallTeam
  /** Bowl Week's lowest team score. */
  sewerRat?: HallTeam
}

export type BadgeTitle = 'champion' | 'bronze' | 'plungerCup'

/** Who carries each badge: the newest season on record with that title, until the next one is won. */
export function titleHolders(hall: readonly HallEntry[]): Partial<Record<BadgeTitle, HallTeam>> {
  const newest = [...hall].sort((a, b) => b.season - a.season)
  const out: Partial<Record<BadgeTitle, HallTeam>> = {}
  for (const t of ['champion', 'bronze', 'plungerCup'] as const) {
    const holder = newest.find((e) => e[t])?.[t]
    if (holder) out[t] = holder
  }
  return out
}

/** Whether a Hall team is this team: by Sleeper username when both have one, else by team name. */
export const sameTeam = (h: HallTeam, team: { name: string; owner?: string }) => (h.owner && team.owner ? h.owner === team.owner : h.name === team.name)
