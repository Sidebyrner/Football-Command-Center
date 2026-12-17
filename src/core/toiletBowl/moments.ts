/**
 * The week's big moments, worked out by comparing two snapshots of the
 * games: a lead changing hands, the Toilet Bowl's trailing team closing in
 * or escaping, the flush locking in, a starter reaching 20, 30 or 40, a team
 * passing its pregame projection.
 *
 * Pure: the server keeps the last snapshot and the moments found so far, and
 * calls this on each refresh. Every moment carries an id built from what it
 * is and the scores that made it, so finding it twice keeps it once.
 *
 * Imports stay relative so the Netlify bundler can follow them.
 */
import type { BowlGame, GameKind } from './games'
import type { BowlPlayer, Lineup } from './rules'
import type { PlaySize } from './live/plays'

/** How long after kickoff a player's game is taken to be over. */
export const GAME_LENGTH_MS = 4 * 3600_000

/** The Toilet Bowl's trailing team getting this close is a moment. */
export const CLOSING_IN = [10, 5] as const
/** A starter reaching these is a moment. */
export const MILESTONES = [20, 30, 40] as const

export interface GameSnap {
  id: string
  kind: GameKind
  teams: number[]
  /** The score that decides it (the Toilet Bowl's running total). */
  score: Record<number, number>
  /** This week's starters' totals. */
  totals: Record<number, number>
  leader?: number
  decided: boolean
  escape?: { rosterID: number; behindBy: number; legsLeft: number }
  /** Starters whose games haven't finished, per team. */
  toPlay: Record<number, number>
  /** Pregame projection of each team's starters, when the server has one. */
  projected?: Record<number, number>
}

export interface LiveSnapshot {
  week: number
  at: number
  games: GameSnap[]
  /** Each starter's points and team. */
  starters: Record<string, { points: number; rosterID: number }>
}

export type MomentKind = 'flush' | 'escape' | 'lead' | 'closing' | 'milestone' | 'projection'

export interface Moment {
  id: string
  week: number
  at: number
  gameID?: string
  kind: MomentKind
  size: PlaySize
  /** The team it's about. */
  rosterID?: number
  playerID?: string
  /** "The Exterminators take the lead". */
  title: string
  /** "88.4 – 86.1". */
  detail: string
}

/** Moments kept per week, newest first. */
export const MOMENTS_KEPT = 80

export interface SnapshotInput {
  week: number
  now: number
  games: readonly BowlGame[]
  lineups: Record<number, Lineup>
  rosters: Record<number, readonly BowlPlayer[]>
  points: Record<string, number>
  kickoffs: Record<string, number>
  /** Pregame projections per player, when saved. */
  projections?: Record<string, number>
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** The week's games as they stand, for comparing with the next refresh. */
export function snapshotWeek(input: SnapshotInput): LiveSnapshot {
  const starters: LiveSnapshot['starters'] = {}
  const toPlay: Record<number, number> = {}
  const projected: Record<number, number> = {}
  const teams = new Set(input.games.flatMap((g) => g.teams))
  for (const rid of teams) {
    const byID = new Map((input.rosters[rid] ?? []).map((p) => [p.id, p]))
    let left = 0
    let proj = 0
    let hasProj = false
    for (const id of input.lineups[rid] ?? []) {
      if (!id) continue
      starters[id] = { points: round2(input.points[id] ?? 0), rosterID: rid }
      const team = byID.get(id)?.team
      const k = team ? input.kickoffs[team] : undefined
      if (k !== undefined && input.now < k + GAME_LENGTH_MS) left++
      const p = input.projections?.[id]
      if (p !== undefined) { proj += p; hasProj = true }
    }
    toPlay[rid] = left
    if (hasProj) projected[rid] = round2(proj)
  }
  return {
    week: input.week,
    at: input.now,
    starters,
    games: input.games.filter((g) => g.teams.length === 2).map((g) => ({
      id: g.id,
      kind: g.kind,
      teams: g.teams,
      score: Object.fromEntries(g.teams.map((r) => [r, round2(g.score[r] ?? 0)])),
      totals: Object.fromEntries(g.teams.map((r) => [r, round2(g.totals[r] ?? 0)])),
      leader: g.leader,
      decided: g.decided,
      escape: g.escape,
      toPlay: Object.fromEntries(g.teams.map((r) => [r, toPlay[r] ?? 0])),
      projected: g.teams.every((r) => projected[r] !== undefined) ? Object.fromEntries(g.teams.map((r) => [r, projected[r]!])) : undefined,
    })),
  }
}

export interface Names {
  team: (rosterID: number) => string
  player: (id: string) => string
}

const fmt = (n: number) => n.toFixed(1)
const scoreLine = (g: GameSnap, first?: number) => {
  const [a, b] = first !== undefined && g.teams[1] === first ? [g.teams[1]!, g.teams[0]!] : [g.teams[0]!, g.teams[1]!]
  return `${fmt(g.score[a] ?? 0)} – ${fmt(g.score[b] ?? 0)}`
}
const scoreKey = (g: GameSnap) => g.teams.map((r) => Math.round((g.score[r] ?? 0) * 100)).join('-')

/**
 * What happened between two snapshots of the same week. Nothing is found
 * without an earlier snapshot: the first one only sets the baseline.
 */
export function detectMoments(prev: LiveSnapshot | undefined, next: LiveSnapshot, names: Names): Moment[] {
  if (!prev || prev.week !== next.week) return []
  const out: Moment[] = []
  const w = next.week
  const at = next.at
  const before = new Map(prev.games.map((g) => [g.id, g]))

  for (const g of next.games) {
    const p = before.get(g.id)
    if (!p || p.decided || g.decided) continue
    const other = (r: number) => g.teams.find((t) => t !== r)!

    if (g.kind === 'toilet') {
      const e = g.escape
      const pe = p.escape
      if (e && pe && e.rosterID !== pe.rosterID) {
        // The team that was on the bowl climbed out.
        out.push({
          id: `${w}:escape:${g.id}:${pe.rosterID}:${scoreKey(g)}`, week: w, at, gameID: g.id, kind: 'escape', size: 'big', rosterID: pe.rosterID,
          title: `${names.team(pe.rosterID)} climb out of the bowl`,
          detail: `${names.team(e.rosterID)} are on it now, ${fmt(e.behindBy)} behind`,
        })
      } else if (e && pe && e.rosterID === pe.rosterID) {
        // The closest threshold crossed, so a jump from 14 to 4 is "within 5".
        for (const t of [...CLOSING_IN].sort((a, b) => a - b)) {
          if (pe.behindBy > t && e.behindBy <= t && e.behindBy > 0) {
            out.push({
              id: `${w}:closing:${g.id}:${e.rosterID}:${t}:${scoreKey(g)}`, week: w, at, gameID: g.id, kind: 'closing', size: t === 5 ? 'big' : 'medium', rosterID: e.rosterID,
              title: `${names.team(e.rosterID)} within ${t}`,
              detail: `${fmt(e.behindBy)} from climbing out`,
            })
            break
          }
        }
      }
      // The last leg, the trailing team's games all over, still behind: flushed.
      const locked = (s: GameSnap) => s.escape !== undefined && s.escape.legsLeft === 0 && (s.toPlay[s.escape.rosterID] ?? 0) === 0
      if (e && locked(g) && !(locked(p) && pe?.rosterID === e.rosterID)) {
        out.push({
          id: `${w}:flush:${g.id}:${e.rosterID}`, week: w, at, gameID: g.id, kind: 'flush', size: 'big', rosterID: e.rosterID,
          title: `${names.team(e.rosterID)} are going down`,
          detail: `No one left to play, ${fmt(e.behindBy)} behind`,
        })
      }
    } else if (p.leader !== undefined && g.leader !== undefined && p.leader !== g.leader && g.teams.every((r) => (g.score[r] ?? 0) > 0)) {
      out.push({
        id: `${w}:lead:${g.id}:${g.leader}:${scoreKey(g)}`, week: w, at, gameID: g.id, kind: 'lead', size: 'big', rosterID: g.leader,
        title: `${names.team(g.leader)} take the lead`,
        detail: `${scoreLine(g, g.leader)} over ${names.team(other(g.leader))}`,
      })
    }

    // Passing the pregame projection, this week's total against it.
    if (g.projected && p.projected) {
      for (const r of g.teams) {
        const proj = g.projected[r]!
        if (proj > 0 && (p.totals[r] ?? 0) < proj && (g.totals[r] ?? 0) >= proj) {
          out.push({
            id: `${w}:projection:${g.id}:${r}`, week: w, at, gameID: g.id, kind: 'projection', size: 'medium', rosterID: r,
            title: `${names.team(r)} pass their projection`,
            detail: `${fmt(g.totals[r] ?? 0)}, projected ${fmt(proj)}`,
          })
        }
      }
    }
  }

  // A starter reaching 20, 30 or 40: the highest one crossed.
  const gameOf = (r: number) => next.games.find((g) => g.teams.includes(r))?.id
  for (const [id, s] of Object.entries(next.starters)) {
    const was = prev.starters[id]?.points ?? 0
    const crossed = [...MILESTONES].reverse().find((m) => was < m && s.points >= m)
    if (crossed === undefined) continue
    out.push({
      id: `${w}:milestone:${id}:${crossed}`, week: w, at, gameID: gameOf(s.rosterID), kind: 'milestone', size: crossed >= 30 ? 'big' : 'medium',
      rosterID: s.rosterID, playerID: id,
      title: `${names.player(id)} reaches ${crossed}`,
      detail: `${fmt(s.points)} points for ${names.team(s.rosterID)}`,
    })
  }
  return out
}

/** New moments into the kept list: by id, newest first, at most `MOMENTS_KEPT`. */
export function mergeMoments(kept: readonly Moment[], found: readonly Moment[]): Moment[] {
  const seen = new Set(kept.map((m) => m.id))
  const fresh = found.filter((m) => !seen.has(m.id) && (seen.add(m.id), true))
  if (!fresh.length) return kept as Moment[]
  return [...fresh, ...kept].sort((a, b) => b.at - a.at).slice(0, MOMENTS_KEPT)
}
