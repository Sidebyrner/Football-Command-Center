/**
 * The Toilet Bowl's rules — pure functions shared by the Netlify function that
 * keeps the official state and the web screen that shows it.
 *
 * Imports stay relative (no `@core` alias) so the function bundler can follow
 * them without the app's Vite config.
 */
import { positionFromSleeper, type Position } from '../Position'
import { nflverseTeam } from '../NFLTeams'
import { roundHalfUp } from '../rounding'

// MARK: - Players and slots

/** A rostered player as the bowl knows him, frozen with the roster. */
export interface BowlPlayer {
  id: string
  name: string
  /** Every fantasy position he's eligible at, in the app's dialect. */
  positions: Position[]
  /** Sleeper team code (`LAR`, `MIN`); undefined for a free agent. */
  team?: string
}

/** Roster slots that don't start: bench, injured reserve, taxi. */
const NON_STARTING = new Set(['BN', 'IR', 'TAXI'])

/** The league's starting slots, in Sleeper's order. */
export function startingSlots(rosterPositions: readonly string[]): string[] {
  return rosterPositions.filter((s) => !NON_STARTING.has(s))
}

const SLOT_ACCEPTS: Record<string, readonly Position[]> = {
  FLEX: ['RB', 'WR', 'TE'],
  WRRB_FLEX: ['RB', 'WR'],
  REC_FLEX: ['WR', 'TE'],
  SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
  IDP_FLEX: ['DL', 'LB', 'DB'],
}

/** Whether a player with these positions may fill this slot. */
export function slotAccepts(slot: string, positions: readonly Position[]): boolean {
  const accepted = SLOT_ACCEPTS[slot] ?? [positionFromSleeper(slot)].filter((p): p is Position => p !== undefined)
  return positions.some((p) => accepted.includes(p))
}

/** Sleeper's `fantasy_positions` (or `position`) to the app's positions, deduplicated. */
export function positionsFromSleeper(codes: readonly (string | null | undefined)[]): Position[] {
  const out: Position[] = []
  for (const c of codes) {
    const p = positionFromSleeper(c)
    if (p && !out.includes(p)) out.push(p)
  }
  return out
}

// MARK: - Kickoffs and locks

/** Minutes New York is ahead of UTC at an instant (−300 in winter). */
function newYorkOffsetMinutes(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(ms)
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const asUTC = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'))
  return Math.round((asUTC - ms) / 60000)
}

/**
 * A schedule kickoff (`2026-12-24`, `20:15`, Eastern as nflverse records it)
 * as epoch milliseconds; undefined when the date is missing or malformed.
 */
export function kickoffMs(date: string | undefined, time: string | undefined): number | undefined {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined
  const t = time && /^\d{1,2}:\d{2}$/.test(time) ? time.padStart(5, '0') : '13:00'
  const naive = Date.parse(`${date}T${t}:00Z`)
  if (!Number.isFinite(naive)) return undefined
  return naive - newYorkOffsetMinutes(naive + 5 * 3600_000) * 60_000
}

/** One week's games, as the schedule file lists them. */
export interface ScheduleGame {
  home?: string
  away?: string
  kickoff?: string
  time?: string
}

/** Kickoff per nflverse team code for one week. */
export function weekKickoffs(games: readonly ScheduleGame[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const g of games) {
    const ms = kickoffMs(g.kickoff, g.time)
    if (ms === undefined) continue
    if (g.home) out[g.home] = ms
    if (g.away) out[g.away] = ms
  }
  return out
}

/** A player's kickoff this week; undefined when his team doesn't play (or he has none). */
export function playerKickoff(player: BowlPlayer | undefined, kickoffs: Record<string, number>): number | undefined {
  const team = nflverseTeam(player?.team)
  return team ? kickoffs[team] : undefined
}

/** A player is locked once his game has kicked off. */
export function isLocked(player: BowlPlayer | undefined, kickoffs: Record<string, number>, now: number): boolean {
  const k = playerKickoff(player, kickoffs)
  return k !== undefined && now >= k
}

/** The week's first kickoff; undefined for an empty week. */
export function firstKickoff(kickoffs: Record<string, number>): number | undefined {
  const all = Object.values(kickoffs)
  return all.length ? Math.min(...all) : undefined
}

// MARK: - Lineups

/** One player ID (or null for an empty slot) per starting slot, in slot order. */
export type Lineup = (string | null)[]

/** Sleeper's starters array, with its `'0'` empty-slot marker, as a lineup. */
export function lineupFromSleeper(starters: readonly string[] | undefined, slotCount: number): Lineup | undefined {
  if (!starters || starters.length === 0) return undefined
  return Array.from({ length: slotCount }, (_, i) => {
    const id = starters[i]
    return id && id !== '0' ? id : null
  })
}

/** Keeps only players still on the frozen roster; anyone else becomes an empty slot. */
export function restrictToRoster(lineup: Lineup, roster: readonly BowlPlayer[]): Lineup {
  const ids = new Set(roster.map((p) => p.id))
  return lineup.map((id) => (id && ids.has(id) ? id : null))
}

export type LineupCheck = { ok: true } | { ok: false; error: string }

/**
 * Whether `next` may replace `previous`. Every starter must be on the frozen
 * roster, fit his slot and appear once; and no slot may change if the player
 * leaving it or the player entering it has already kicked off.
 */
export function checkLineup(args: {
  slots: readonly string[]
  next: Lineup
  previous: Lineup
  roster: readonly BowlPlayer[]
  kickoffs: Record<string, number>
  now: number
}): LineupCheck {
  const { slots, next, previous, roster, kickoffs, now } = args
  if (next.length !== slots.length) return { ok: false, error: `Expected ${slots.length} lineup slots.` }
  const byID = new Map(roster.map((p) => [p.id, p]))
  const seen = new Set<string>()
  for (let i = 0; i < slots.length; i++) {
    const id = next[i]
    if (id === null || id === undefined) continue
    const player = byID.get(id)
    if (!player) return { ok: false, error: `That player isn't on your frozen roster.` }
    if (seen.has(id)) return { ok: false, error: `${player.name} is in the lineup twice.` }
    seen.add(id)
    if (!slotAccepts(slots[i]!, player.positions)) return { ok: false, error: `${player.name} can't play ${slotLabel(slots[i]!)}.` }
  }
  for (let i = 0; i < slots.length; i++) {
    const before = previous[i] ?? null
    const after = next[i] ?? null
    if (before === after) continue
    for (const id of [before, after]) {
      if (id && isLocked(byID.get(id), kickoffs, now)) {
        return { ok: false, error: `${byID.get(id)?.name ?? 'That player'}'s game has started, so his slot is locked.` }
      }
    }
  }
  return { ok: true }
}

/** Short slot names for the screen. */
export function slotLabel(slot: string): string {
  switch (slot) {
    case 'SUPER_FLEX': return 'SF'
    case 'IDP_FLEX': return 'IDP'
    case 'WRRB_FLEX': return 'W/R'
    case 'REC_FLEX': return 'W/T'
    default: return slot
  }
}

/** A lineup's points; empty slots and players without a line score 0. */
export function lineupTotal(lineup: Lineup, points: Record<string, number>): number {
  let sum = 0
  for (const id of lineup) if (id) sum += points[id] ?? 0
  return roundHalfUp(sum, 2)
}

// MARK: - Standings

/** A week's official totals: the admin's override, then the Tuesday stamp, then live. */
export function effectiveTotal(week: { live?: number; final?: number; override?: number }): number | undefined {
  return week.override ?? week.final ?? week.live
}

export interface BowlStanding {
  /** The weeks that count — just the first when the multi-week offer is void. */
  countedWeeks: number[]
  totals: { rosterID: number; total: number }[]
  /** Lowest cumulative total: the team headed for the flush. */
  onTheBowl?: number
  /** True once every counted week is stamped final. */
  decided: boolean
}

/**
 * The commissioner's rules: add each team's weekly starter totals across the
 * counted weeks; the lowest total is flushed. Void means week one alone.
 */
export function bowlStanding(args: {
  rosterIDs: readonly number[]
  weeks: readonly number[]
  isVoid: boolean
  weekTotal: (week: number, rosterID: number) => number | undefined
  isFinal: (week: number) => boolean
}): BowlStanding {
  const countedWeeks = args.isVoid ? args.weeks.slice(0, 1) : [...args.weeks]
  const totals = args.rosterIDs.map((rosterID) => ({
    rosterID,
    total: roundHalfUp(countedWeeks.reduce((s, w) => s + (args.weekTotal(w, rosterID) ?? 0), 0), 2),
  }))
  const sorted = [...totals].sort((a, b) => a.total - b.total)
  const tied = sorted.length > 1 && sorted[0]!.total === sorted[1]!.total
  return {
    countedWeeks,
    totals,
    onTheBowl: sorted.length && !tied ? sorted[0]!.rosterID : undefined,
    decided: countedWeeks.every(args.isFinal),
  }
}

// MARK: - Sewer Line

/** One match of Sleeper's `/winners_bracket`. */
export interface BracketMatch {
  r: number
  m: number
  t1?: number | null
  t2?: number | null
  w?: number | null
  l?: number | null
  /** Set on placement games (5th, 3rd, 1st); absent on elimination games. */
  p?: number | null
  /** Where a slot's team comes from before Sleeper fills it in: the winner or loser of match `w`/`l`. */
  t1_from?: { w?: number; l?: number } | null
  t2_from?: { w?: number; l?: number } | null
}

/**
 * Playoff teams knocked out before `week`: the losers of every elimination
 * game played in an earlier week. Round r is played in `firstWeek + r - 1`.
 */
export function sewerLineMembers(bracket: readonly BracketMatch[], week: number, firstWeek: number): number[] {
  const out: number[] = []
  for (const m of bracket) {
    if (m.p !== undefined && m.p !== null) continue
    if (firstWeek + m.r - 1 >= week) continue
    if (typeof m.l === 'number' && !out.includes(m.l)) out.push(m.l)
  }
  return out.sort((a, b) => a - b)
}
