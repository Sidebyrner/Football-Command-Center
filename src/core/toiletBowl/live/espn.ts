/**
 * ESPN's public NFL feeds, read straight from the viewer's browser: the
 * scoreboard (every game's state, and the ball's spot while it's live) and a
 * game's plays (every play, with the players in it by ESPN id).
 *
 * ESPN doesn't document these feeds, so everything here is defensive: a
 * payload that doesn't look the way it should parses to `undefined`, and the
 * hub falls back to Sleeper's points. Nothing is guessed: a field that isn't
 * there stays undefined.
 *
 * Imports stay relative so the Netlify bundler could follow them too.
 */

export const ESPN_SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard'

/** One page of a game's plays, oldest first. ESPN numbers pages from 1. */
export function espnPlaysURL(eventID: string, page = 1, limit = 50): string {
  return `https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/${eventID}/competitions/${eventID}/plays?limit=${limit}&page=${page}`
}

/** ESPN's team abbreviations where Sleeper spells them differently. */
const TO_SLEEPER: Record<string, string> = { WSH: 'WAS' }

/** An ESPN team abbreviation as Sleeper writes it (`WSH` → `WAS`). */
export function sleeperTeam(espn: string): string {
  const up = espn.toUpperCase()
  return TO_SLEEPER[up] ?? up
}

export type NflGameState = 'pre' | 'in' | 'post'

/** Where the ball is, while a game is live. */
export interface NflSituation {
  /** The team with the ball, Sleeper code. */
  possession?: string
  down?: number
  distance?: number
  /** Yards from the offense's goal line it's driving to. */
  yardsToEndzone?: number
  /** "1st & 10 at KC 35". */
  downDistanceText?: string
  isRedZone: boolean
  lastPlayID?: string
  lastPlayText?: string
}

/** An NFL game as the scoreboard tells it. */
export interface NflGame {
  eventID: string
  /** Sleeper codes. */
  home: string
  away: string
  /** ESPN team id → Sleeper code, for reading plays. */
  teamIDs: Record<string, string>
  score: Record<string, number>
  /** Each team's colour, "#0080c6", when ESPN gives one. */
  colors?: Record<string, string>
  state: NflGameState
  period?: number
  /** "8:41 - 3rd", "Final", "Sun 1:00 PM". */
  detail?: string
  kickoff?: number
  situation?: NflSituation
}

const obj = (v: unknown): Record<string, unknown> | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : undefined)
const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) ? n : undefined
}
const time = (v: unknown): number | undefined => {
  const s = str(v)
  const t = s ? Date.parse(s) : NaN
  return Number.isFinite(t) ? t : undefined
}

/**
 * Yards to the end zone from ESPN's spot ("KC 35", "50") and the team with the
 * ball: at its own 35 it has 65 to go, at the other side's 35 it has 35.
 */
export function toGo(spot: string | undefined, possession: string | undefined): number | undefined {
  if (!spot) return undefined
  const m = spot.trim().match(/^(?:([A-Z]{2,3})\s+)?(\d{1,2})$/)
  if (!m) return undefined
  const line = Number(m[2])
  if (line === 50) return 50
  if (!m[1] || !possession) return undefined
  return sleeperTeam(m[1]) === possession ? 100 - line : line
}

/** The NFL scoreboard, or undefined when it isn't shaped like one. */
export function parseScoreboard(raw: unknown): NflGame[] | undefined {
  const events = obj(raw)?.events
  if (!Array.isArray(events)) return undefined
  const games: NflGame[] = []
  for (const e of events) {
    const event = obj(e)
    const comp = obj(Array.isArray(event?.competitions) ? event!.competitions[0] : undefined)
    const eventID = str(event?.id)
    if (!event || !comp || !eventID || !Array.isArray(comp.competitors)) return undefined
    const teamIDs: Record<string, string> = {}
    const score: Record<string, number> = {}
    const colors: Record<string, string> = {}
    let home: string | undefined
    let away: string | undefined
    for (const c of comp.competitors) {
      const competitor = obj(c)
      const team = obj(competitor?.team)
      const abbr = str(team?.abbreviation)
      const id = str(team?.id)
      if (!competitor || !abbr || !id) return undefined
      const code = sleeperTeam(abbr)
      teamIDs[id] = code
      score[code] = num(competitor.score) ?? 0
      const color = str(team?.color)
      if (color && /^[0-9a-f]{6}$/i.test(color)) colors[code] = `#${color.toLowerCase()}`
      if (competitor.homeAway === 'home') home = code
      else if (competitor.homeAway === 'away') away = code
    }
    if (!home || !away) return undefined
    const status = obj(comp.status)
    const type = obj(status?.type)
    const state = type?.state
    if (state !== 'pre' && state !== 'in' && state !== 'post') return undefined
    const sit = obj(comp.situation)
    let situation: NflSituation | undefined
    if (sit && state === 'in') {
      const last = obj(sit.lastPlay)
      const possessionID = str(sit.possession)
      const possession = possessionID ? teamIDs[possessionID] : undefined
      situation = {
        possession,
        down: num(sit.down),
        distance: num(sit.distance),
        yardsToEndzone: toGo(str(sit.possessionText), possession),
        downDistanceText: str(sit.downDistanceText),
        isRedZone: sit.isRedZone === true,
        lastPlayID: str(last?.id),
        lastPlayText: str(last?.text),
      }
    }
    games.push({
      eventID, home, away, teamIDs, score, state,
      colors: Object.keys(colors).length ? colors : undefined,
      period: num(status?.period),
      detail: str(type?.shortDetail) ?? str(type?.detail),
      kickoff: time(comp.date) ?? time(event.date),
      situation,
    })
  }
  return games
}

/** What a player did in a play, in ESPN's words: `passer`, `receiver`, `rusher`, `kicker`, `sackedBy`... */
export interface PlayParticipant { espnID: string; role: string }

export interface EspnPlay {
  id: string
  eventID: string
  sequence: number
  /** ESPN's play type: "Pass Reception", "Rushing Touchdown", "Sack". */
  type: string
  text: string
  period?: number
  clock?: string
  /** When it happened, epoch ms, when ESPN says. */
  at?: number
  scoring: boolean
  /** Yards gained, or the kick's length for a field goal. */
  yards: number
  /** The teams, Sleeper codes. On a turnover ESPN credits the play to the team that took the ball. */
  offense?: string
  defense?: string
  turnover: boolean
  penalty: boolean
  /** Before the snap: the distance to a first down, and to the end zone. */
  distance?: number
  startToGo?: number
  endToGo?: number
  /** The kick after a touchdown, when there was one. */
  pat?: 'good' | 'missed'
  participants: PlayParticipant[]
  /** Each team's score after the play, Sleeper codes. */
  score?: Record<string, number>
}

const idFromRef = (ref: unknown, kind: 'athletes' | 'teams'): string | undefined => {
  const m = typeof ref === 'string' ? ref.match(new RegExp(`/${kind}/(\\d+)`)) : null
  return m ? m[1] : undefined
}

/** Turnover plays, by ESPN type: credited to the team that took the ball. */
const TURNOVER_TYPES = /interception|fumble recovery \(opponent\)|fumble return touchdown|blocked/i

/** One page of a game's plays, or undefined when it isn't shaped like one. */
export function parsePlays(raw: unknown, game: Pick<NflGame, 'eventID' | 'home' | 'away' | 'teamIDs'>): { count: number; pageCount: number; plays: EspnPlay[] } | undefined {
  const body = obj(raw)
  const items = body?.items
  const count = num(body?.count)
  if (!Array.isArray(items) || count === undefined) return undefined
  const plays: EspnPlay[] = []
  for (const item of items) {
    const p = obj(item)
    const id = str(p?.id)
    const type = str(obj(p?.type)?.text)
    if (!p || !id || !type) return undefined
    const teamCode = game.teamIDs[idFromRef(obj(p.team)?.$ref, 'teams') ?? '']
    const turnover = p.isTurnover === true || TURNOVER_TYPES.test(type)
    const other = teamCode === game.home ? game.away : teamCode === game.away ? game.home : undefined
    const start = obj(p.start)
    const end = obj(p.end)
    const patText = str(obj(p.pointAfterAttempt)?.text)
    const participants: PlayParticipant[] = []
    if (Array.isArray(p.participants)) {
      for (const x of p.participants) {
        const part = obj(x)
        const espnID = idFromRef(obj(part?.athlete)?.$ref, 'athletes')
        const role = str(part?.type)
        if (espnID && role) participants.push({ espnID, role })
      }
    }
    const home = num(p.homeScore)
    const away = num(p.awayScore)
    plays.push({
      id,
      eventID: game.eventID,
      sequence: num(p.sequenceNumber) ?? 0,
      type,
      text: str(p.text) ?? type,
      period: num(obj(p.period)?.number),
      clock: str(obj(p.clock)?.displayValue),
      at: time(p.wallclock),
      scoring: p.scoringPlay === true,
      yards: num(p.statYardage) ?? 0,
      offense: turnover ? other : teamCode,
      defense: turnover ? teamCode : other,
      turnover,
      penalty: p.isPenalty === true || /^penalty$/i.test(type),
      distance: num(start?.distance),
      startToGo: num(start?.yardsToEndzone),
      endToGo: num(end?.yardsToEndzone),
      pat: patText ? (/good/i.test(patText) ? 'good' : /miss|no good|blocked/i.test(patText) ? 'missed' : undefined) : undefined,
      participants,
      score: home !== undefined && away !== undefined ? { [game.home]: home, [game.away]: away } : undefined,
    })
  }
  plays.sort((a, b) => a.sequence - b.sequence)
  return { count, pageCount: num(body?.pageCount) ?? 1, plays }
}
