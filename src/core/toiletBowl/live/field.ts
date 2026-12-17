/**
 * Where things are on a football field, for the live field and its play
 * scenes. x runs from -60 to 60 in yards along the field, 0 at midfield: the
 * goal lines are at ±50 and the end lines at ±60. The home team attacks to
 * the right (+x).
 */
import type { NflGame } from './espn'
import type { PlayHit } from './plays'

export const GOAL_LINE = 50
export const END_LINE = 60
/** The red zone: inside the 20. */
export const RED_ZONE = 20

/** +1 if this team attacks to the right (home), -1 if to the left. */
export const direction = (game: NflGame, team: string | undefined): 1 | -1 => (team === game.away ? -1 : 1)

/** The other team in the game. */
export const opponent = (game: NflGame, team: string | undefined): string => (team === game.home ? game.away : game.home)

/** A spot `toGo` yards from the end zone `team` is driving at. */
export function fieldX(game: NflGame, team: string | undefined, toGo: number | undefined): number | undefined {
  if (toGo === undefined || !team || !Number.isFinite(toGo)) return undefined
  const clamped = Math.min(100, Math.max(0, toGo))
  return direction(game, team) * (GOAL_LINE - clamped)
}

/** The ball, the line to gain and who has it, as the field draws them. */
export interface BallSpot {
  possession?: string
  /** The line of scrimmage. */
  ballX?: number
  firstDownX?: number
  redZone: boolean
  /** "2nd & 6 at SF 22". */
  text?: string
}

/**
 * Where the ball is: the scoreboard's situation while the game is live, else
 * where the latest play we know of ended.
 */
export function ballSpot(game: NflGame, latest?: PlayHit): BallSpot {
  const s = game.situation
  if (s?.possession && s.yardsToEndzone !== undefined) {
    const ballX = fieldX(game, s.possession, s.yardsToEndzone)
    const firstDownX = s.distance !== undefined && s.distance < s.yardsToEndzone
      ? fieldX(game, s.possession, s.yardsToEndzone - s.distance)
      : undefined
    return { possession: s.possession, ballX, firstDownX, redZone: s.isRedZone, text: s.downDistanceText }
  }
  if (latest?.offense && latest.endToGo !== undefined && !latest.touchdown) {
    const ballX = fieldX(game, latest.offense, latest.endToGo)
    return { possession: latest.offense, ballX, redZone: latest.endToGo <= RED_ZONE }
  }
  return { redZone: false }
}

export type SceneKind = 'pass' | 'run' | 'kick' | 'turnover' | 'sack' | 'other'

/** One play, drawn: where it started and ended, and how the ball got there. */
export interface SceneSpec {
  kind: SceneKind
  /** The line of scrimmage. */
  fromX: number
  /** Where the ball ended up. */
  toX: number
  /** The team that has the ball at the end. */
  team?: string
  touchdown: boolean
  /** The player the scene follows. */
  playerID: string
}

export function sceneKind(hit: Pick<PlayHit, 'turnover' | 'role' | 'text'>): SceneKind {
  if (hit.turnover) return 'turnover'
  if (hit.role === 'kicker' || /field goal|extra point/i.test(hit.text)) return 'kick'
  if (/\bsacked\b/i.test(hit.text)) return 'sack'
  if (hit.role === 'passer' || hit.role === 'receiver' || /\bpass\b/i.test(hit.text)) return 'pass'
  if (hit.role === 'rusher' || /\b(rush|up the middle|left end|right end|left tackle|right tackle|left guard|right guard|scrambles)\b/i.test(hit.text)) return 'run'
  return 'other'
}

const clampField = (x: number) => Math.min(GOAL_LINE, Math.max(-GOAL_LINE, x))

/**
 * A play as a scene. On a turnover ESPN counts the play for the team that took
 * the ball, so the snap is spotted for the other team.
 */
export function sceneFor(hit: PlayHit, game: NflGame): SceneSpec {
  const kind = sceneKind(hit)
  const team = hit.offense
  const snapTeam = hit.turnover ? opponent(game, team) : team
  const dir = direction(game, team)
  const from = fieldX(game, snapTeam, hit.startToGo)
  let to = hit.touchdown ? dir * (GOAL_LINE + 5) : fieldX(game, team, hit.endToGo)
  if (kind === 'kick') to = direction(game, snapTeam) * END_LINE
  if (from === undefined) {
    const at = to ?? 0
    return { kind: 'other', fromX: clampField(at), toX: clampField(at), team, touchdown: hit.touchdown, playerID: hit.playerID }
  }
  if (to === undefined) to = from
  return {
    kind,
    fromX: from,
    toX: hit.touchdown || kind === 'kick' ? to : clampField(to),
    team,
    touchdown: hit.touchdown,
    playerID: hit.playerID,
  }
}

const STATE_ORDER = { in: 0, pre: 1, post: 2 } as const

/** Red-zone games first, then the rest of the live ones, then those still to come, then the finished. */
export function orderGames(games: NflGame[]): NflGame[] {
  const rank = (g: NflGame) => (g.state === 'in' && g.situation?.isRedZone ? -1 : STATE_ORDER[g.state])
  return [...games].sort((a, b) => rank(a) - rank(b) || (a.kickoff ?? 0) - (b.kickoff ?? 0) || a.eventID.localeCompare(b.eventID))
}

/** The field in words, for screen readers and the caption: "SF @ LAC, 8:41 - 3rd. LAC ball, 2nd & 6 at SF 22, in the red zone." */
export function describeGame(game: NflGame, spot: BallSpot): string {
  const head = `${game.away} @ ${game.home}, ${game.away} ${game.score[game.away] ?? 0}, ${game.home} ${game.score[game.home] ?? 0}`
  const when = game.detail ? `, ${game.detail}` : ''
  if (game.state !== 'in') return `${head}${when}.`
  const ball = spot.possession ? ` ${spot.possession} ball${spot.text ? `, ${spot.text}` : ''}${spot.redZone ? ', in the red zone' : ''}.` : ''
  return `${head}${when}.${ball}`
}
