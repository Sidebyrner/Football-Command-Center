/**
 * What a real NFL play meant for the players in a fantasy matchup: who was
 * in it, what they did ("58-yd TD catch"), roughly what it's worth under the
 * league's scoring, and how big a moment it is.
 *
 * The estimate is the play turned into Sleeper stat keys and scored with the
 * league's own settings, the way Sleeper scores a whole game. Sleeper's own
 * number stays the official one; this only sizes the reaction and says "≈".
 *
 * Imports stay relative so the Netlify bundler could follow them too.
 */
import { scoreSleeperStats } from '../../SleeperStatScoring'
import type { EspnPlay } from './espn'

export type PlaySize = 'small' | 'medium' | 'big'

/** Bigger first. */
export const SIZE_RANK: Record<PlaySize, number> = { big: 3, medium: 2, small: 1 }

/** A starter (or bench player) in the matchup being watched. */
export interface WatchedPlayer {
  /** Sleeper id; a team defence's is its team code ("BUF"). */
  id: string
  rosterID: number
  espnID?: string
  /** Sleeper team code. */
  team?: string
  isDefense: boolean
  /** Fantasy positions, for dealing recorded plays in local dev. */
  positions?: readonly string[]
}

export type PlayRole = 'passer' | 'receiver' | 'rusher' | 'kicker' | 'defender' | 'defense'

export interface PlayHit {
  /** `<event>:<play>:<player>`: the same play for the same player is one hit. */
  key: string
  eventID: string
  playID: string
  playerID: string
  rosterID: number
  role: PlayRole
  /** "58-yd TD catch", "Interception thrown". */
  line: string
  /** The play in Sleeper's stat keys. */
  stats: Record<string, number>
  /** Fantasy points under the league's scoring, rounded to a tenth. */
  estimate: number
  size: PlaySize
  touchdown: boolean
  turnover: boolean
  redZone: boolean
  sequence: number
  at?: number
  text: string
  yards: number
  startToGo?: number
  endToGo?: number
  offense?: string
}

/** Big: 6 points or more either way. Medium: 3 or more. */
export const BIG_POINTS = 6
export const MEDIUM_POINTS = 3

export function sizeFor(points: number, flags: { touchdown?: boolean; turnover?: boolean; medium?: boolean } = {}): PlaySize {
  const p = Math.abs(points)
  if (flags.touchdown || flags.turnover || p >= BIG_POINTS) return 'big'
  if (flags.medium || p >= MEDIUM_POINTS) return 'medium'
  return 'small'
}

const bucket = (y: number, edges: [number, string][]): string | undefined => {
  for (const [min, key] of edges) if (y >= min) return key
  return undefined
}

const REC_BUCKETS: [number, string][] = [[40, 'rec_40p'], [30, 'rec_30_39'], [20, 'rec_20_29'], [10, 'rec_10_19'], [5, 'rec_5_9'], [0, 'rec_0_4']]
const FG_MADE: [number, string][] = [[60, 'fgm_60p'], [50, 'fgm_50_59'], [40, 'fgm_40_49'], [30, 'fgm_30_39'], [20, 'fgm_20_29'], [0, 'fgm_0_19']]
const FG_MISS: [number, string][] = [[60, 'fgmiss_60p'], [50, 'fgmiss_50_59'], [40, 'fgmiss_40_49'], [30, 'fgmiss_30_39'], [20, 'fgmiss_20_29'], [0, 'fgmiss_0_19']]

/** A long touchdown's bonus key: `_40p` for 40–49 yards, `_50p` from 50. */
const longTD = (prefix: string, y: number): Record<string, number> =>
  y >= 50 ? { [`${prefix}_50p`]: 1 } : y >= 40 ? { [`${prefix}_40p`]: 1 } : {}

interface Credit { role: PlayRole; stats: Record<string, number>; line: string }

/**
 * Every player credited in a play, by ESPN id, plus the team defence on the
 * other side (`DEF:<team>`). Plays that didn't count, or that the hub can't
 * read with confidence, credit no one.
 */
export function playCredits(play: EspnPlay): Map<string, Credit> {
  const out = new Map<string, Credit>()
  if (play.penalty && !play.scoring) return out
  const t = play.type.toLowerCase()
  const y = play.yards
  const first = play.distance !== undefined && y >= play.distance
  const who = (role: string) => play.participants.filter((p) => p.role === role).map((p) => p.espnID)
  const one = (role: string) => who(role)[0]
  const add = (id: string | undefined, c: Credit) => {
    if (!id) return
    const had = out.get(id)
    if (!had) { out.set(id, c); return }
    for (const [k, v] of Object.entries(c.stats)) had.stats[k] = (had.stats[k] ?? 0) + v
  }
  const def = (stats: Record<string, number>, line: string) => {
    if (play.defense) add(`DEF:${play.defense}`, { role: 'defense', stats, line })
  }
  const yd = (n: number) => `${n}-yd`

  if (t === 'pass reception' || t === 'passing touchdown') {
    const td = t === 'passing touchdown'
    add(one('passer'), {
      role: 'passer', line: td ? `${yd(y)} TD pass` : `${yd(y)} completion`,
      stats: { pass_att: 1, pass_cmp: 1, pass_yd: y, ...(first || td ? { pass_fd: 1 } : {}), ...(y >= 40 ? { pass_cmp_40p: 1 } : {}), ...(td ? { pass_td: 1, ...longTD('pass_td', y) } : {}) },
    })
    const rb = bucket(y, REC_BUCKETS)
    add(one('receiver'), {
      role: 'receiver', line: td ? `${yd(y)} TD catch` : `${yd(y)} catch`,
      stats: { rec: 1, rec_yd: y, ...(rb ? { [rb]: 1 } : {}), ...(first || td ? { rec_fd: 1 } : {}), ...(td ? { rec_td: 1, ...longTD('rec_td', y) } : {}) },
    })
  } else if (t === 'pass incompletion') {
    add(one('passer'), { role: 'passer', line: 'Incomplete', stats: { pass_att: 1, pass_inc: 1 } })
  } else if (t === 'rush' || t === 'rushing touchdown') {
    const td = t === 'rushing touchdown'
    add(one('rusher'), {
      role: 'rusher', line: td ? `${yd(y)} TD run` : y < 0 ? `Run for a loss of ${-y}` : `${yd(y)} run`,
      stats: { rush_att: 1, rush_yd: y, ...(first || td ? { rush_fd: 1 } : {}), ...(y >= 40 ? { rush_40p: 1 } : {}), ...(td ? { rush_td: 1, ...longTD('rush_td', y) } : {}) },
    })
  } else if (t === 'sack') {
    add(one('passer'), { role: 'passer', line: y < 0 ? `Sacked for ${-y}` : 'Sacked', stats: { pass_sack: 1 } })
    const by = who('sackedBy')
    for (const id of by) add(id, { role: 'defender', line: 'Sack', stats: { idp_sack: 1 / by.length } })
    def({ sack: 1 }, 'Sack')
  } else if (t.includes('interception')) {
    const td = play.scoring || t.includes('touchdown')
    add(one('passer'), { role: 'passer', line: td ? 'Pick-six thrown' : 'Interception thrown', stats: { pass_int: 1, ...(td ? { pass_int_td: 1 } : {}) } })
    add(one('returner') ?? one('interceptor'), { role: 'defender', line: td ? 'Pick-six' : 'Interception', stats: { idp_int: 1, ...(td ? { idp_def_td: 1 } : {}) } })
    def({ int: 1, ...(td ? { def_td: 1 } : {}) }, td ? 'Pick-six' : 'Interception')
  } else if (t === 'fumble recovery (opponent)' || t === 'fumble return touchdown') {
    const td = play.scoring || t.includes('touchdown')
    add(one('fumbler'), { role: one('rusher') === one('fumbler') ? 'rusher' : one('passer') === one('fumbler') ? 'passer' : 'receiver', line: 'Fumble lost', stats: { fum: 1, fum_lost: 1 } })
    add(one('recoverer'), { role: 'defender', line: td ? 'Fumble return TD' : 'Fumble recovery', stats: { idp_fum_rec: 1, ...(td ? { idp_def_td: 1 } : {}) } })
    add(one('forcedBy'), { role: 'defender', line: 'Forced fumble', stats: { idp_ff: 1 } })
    def({ fum_rec: 1, ...(td ? { def_td: 1 } : {}) }, td ? 'Fumble return TD' : 'Fumble recovery')
  } else if (t === 'fumble recovery (own)') {
    add(one('fumbler'), { role: 'rusher', line: 'Fumble, recovered', stats: { fum: 1 } })
  } else if (t === 'field goal good') {
    const k = bucket(y, FG_MADE)
    add(one('kicker'), { role: 'kicker', line: `${yd(y)} field goal`, stats: { fgm: 1, fgm_yds: y, ...(k ? { [k]: 1 } : {}), ...(y >= 50 ? { fgm_50p: 1 } : {}) } })
  } else if (t === 'field goal missed' || t === 'blocked field goal') {
    const k = bucket(y, FG_MISS)
    add(one('kicker'), { role: 'kicker', line: `${yd(y)} field goal missed`, stats: { fgmiss: 1, ...(k ? { [k]: 1 } : {}), ...(y >= 50 ? { fgmiss_50p: 1 } : {}) } })
  }

  // The kick after a touchdown.
  if (play.pat) {
    const kicker = one('patScorer') ?? one('kicker')
    add(kicker, { role: 'kicker', line: play.pat === 'good' ? 'Extra point' : 'Extra point missed', stats: play.pat === 'good' ? { xpm: 1 } : { xpmiss: 1 } })
  }

  // Tackles, for IDP starters; a sack already credits its tackler.
  if (t !== 'sack') {
    const assisted = who('assistedBy')
    for (const id of who('tackler')) add(id, { role: 'defender', line: 'Tackle', stats: assisted.length ? { idp_tkl_ast: 1 } : { idp_tkl_solo: 1 } })
    for (const id of assisted) add(id, { role: 'defender', line: 'Assisted tackle', stats: { idp_tkl_ast: 1 } })
  }
  return out
}

const TOUCHDOWN_KEYS = ['pass_td', 'rec_td', 'rush_td', 'idp_def_td', 'def_td']
const TURNOVER_KEYS = ['pass_int', 'fum_lost', 'idp_int', 'idp_fum_rec', 'int', 'fum_rec']

/**
 * The play's hits on the watched players: one per player involved, with the
 * estimate and the size. A team defence is matched by its team.
 */
export function classifyPlay(play: EspnPlay, watched: readonly WatchedPlayer[], scoring: Record<string, number>): PlayHit[] {
  const credits = playCredits(play)
  if (!credits.size) return []
  const hits: PlayHit[] = []
  for (const w of watched) {
    const c = w.isDefense ? (w.team ? credits.get(`DEF:${w.team}`) : undefined) : w.espnID ? credits.get(w.espnID) : undefined
    if (!c) continue
    const estimate = Math.round(scoreSleeperStats(c.stats, scoring).points * 10) / 10
    const touchdown = TOUCHDOWN_KEYS.some((k) => c.stats[k])
    const turnover = TURNOVER_KEYS.some((k) => c.stats[k])
    // A trip inside the 20, for the players moving the ball.
    const offenseRole = c.role === 'passer' || c.role === 'receiver' || c.role === 'rusher'
    const redZone = offenseRole && !touchdown && play.startToGo !== undefined && play.endToGo !== undefined &&
      play.startToGo > 20 && play.endToGo > 0 && play.endToGo <= 20
    hits.push({
      key: `${play.eventID}:${play.id}:${w.id}`,
      eventID: play.eventID,
      playID: play.id,
      playerID: w.id,
      rosterID: w.rosterID,
      role: c.role,
      line: c.line,
      stats: c.stats,
      estimate,
      size: sizeFor(estimate, { touchdown, turnover, medium: redZone || Boolean(c.stats.pass_sack) }),
      touchdown,
      turnover,
      redZone,
      sequence: play.sequence,
      at: play.at,
      text: play.text,
      yards: play.yards,
      startToGo: play.startToGo,
      endToGo: play.endToGo,
      offense: play.offense,
    })
  }
  return hits
}

/** A player's points moved between two refreshes, as Sleeper reports them. */
export interface PointBurst {
  playerID: string
  rosterID: number
  delta: number
  size: PlaySize
}

/**
 * Sleeper's fallback: each watched player's change in points between two
 * refreshes, sized the same way as a play. Changes under a hundredth are
 * rounding, not plays.
 */
export function sleeperBursts(prev: Record<string, number>, next: Record<string, number>, watched: readonly Pick<WatchedPlayer, 'id' | 'rosterID'>[]): PointBurst[] {
  const out: PointBurst[] = []
  for (const w of watched) {
    if (prev[w.id] === undefined && next[w.id] === undefined) continue
    const delta = Math.round(((next[w.id] ?? 0) - (prev[w.id] ?? 0)) * 100) / 100
    if (Math.abs(delta) < 0.01) continue
    out.push({ playerID: w.id, rosterID: w.rosterID, delta, size: sizeFor(delta) })
  }
  return out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
}
