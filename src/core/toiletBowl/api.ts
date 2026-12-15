/**
 * What the Toilet Bowl function sends the page, and what the page sends back.
 * Shared so both sides agree on the shape.
 */
import type { BowlPlayer, BowlStanding, Lineup } from './rules'

export const BOWL_ENDPOINT = '/.netlify/functions/toilet-bowl'

/** Whack-A-Mole: the league the hub was built for. */
export const BOWL_LEAGUE_ID = '1312132440550039552'

export interface BowlTeam {
  rosterID: number
  name: string
  owner?: string
  /** Sleeper avatar id. */
  avatar?: string
}

/** Where a week's lineup came from. */
export type LineupSource = 'hub' | 'sleeper' | 'carried' | 'none'

export interface BowlWeekLineup {
  lineup: Lineup
  source: LineupSource
  updatedAt?: number
}

export interface BowlWeek {
  week: number
  /** Kickoff per nflverse team code, epoch ms. */
  kickoffs: Record<string, number>
  firstKickoff?: number
  /** Hub lineups count this week (every week after the first, which Sleeper runs). */
  hubOpen: boolean
  /** Points per player ID, league scoring. */
  points: Record<string, number>
  lineups: Record<number, BowlWeekLineup>
  live: Record<number, number>
  /** The admin's Tuesday stamp, once made. */
  final?: Record<number, number>
  overrides?: Record<number, number>
  stampedAt?: number
  /** Playoff teams knocked out before this week. */
  sewer: number[]
}

export interface BowlState {
  season: number
  leagueID: string
  leagueName: string
  slots: string[]
  now: number
  currentWeek: number
  bowl: number[]
  weeks: number[]
  isVoid: boolean
  punishment?: string
  /** Rosters stop following Sleeper at the first kickoff of the first week. */
  frozenAt?: number
  teams: Record<number, BowlTeam>
  rosters: Record<number, BowlPlayer[]>
  weekData: Record<number, BowlWeek>
  standing: BowlStanding
  /** The signed-in manager's team, when the request carried a valid link token. */
  you?: number
  /** Present only for the admin. */
  admin?: { emails: Record<number, string> }
  /** No commissioner password yet: the page offers to set one. */
  needsAdminSetup?: boolean
}

export type AdminAction =
  | { action: 'setEmails'; emails: Record<number, string> }
  | { action: 'setVoid'; isVoid: boolean }
  | { action: 'setPunishment'; punishment: string }
  | { action: 'finalize'; week: number }
  | { action: 'unfinalize'; week: number }
  | { action: 'override'; week: number; rosterID: number; total: number | null }
  | { action: 'link'; rosterID: number }
  | { action: 'revoke'; rosterID: number }
  | { action: 'refreeze' }

/** Where the sign-in link lands. */
export const CLAIM_PARAM = 'claim'
