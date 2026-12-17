/**
 * What the Toilet Bowl function sends the page, and what the page sends back.
 * Shared so both sides agree on the shape.
 */
import type { BowlPlayer, BowlStanding, Lineup } from './rules'
import type { BadgeTitle, HallEntry, HallTeam, WeekAwards } from './cup'
import type { BowlGame, GameKind } from './games'
import type { Moment } from './moments'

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

/** Where a week's lineup came from. `sleeperGame`: the team plays a Sleeper placement game that week, so the hub mirrors it. */
export type LineupSource = 'hub' | 'sleeper' | 'carried' | 'none' | 'sleeperGame'

export interface BowlWeekLineup {
  lineup: Lineup
  source: LineupSource
  updatedAt?: number
  /** The manager can change it here this week. */
  editable: boolean
  /** "the 5th-place game", when the team still plays one in Sleeper this week. */
  sleeperGame?: string
}

export interface BowlWeek {
  week: number
  /** Kickoff per nflverse team code, epoch ms. */
  kickoffs: Record<string, number>
  /** Opponent per nflverse team code; a team that isn't listed is on bye. */
  opponents?: Record<string, string>
  /**
   * Hub-run players who can't start or might not (Sleeper's tag and the
   * official report, under the app's rules), while the week can still change.
   * `out`: don't start him. Clear players are left out.
   */
  injuries?: Record<string, { badge: string; out: boolean }>
  firstKickoff?: number
  /** Hub lineups count this week (every week after the first, which Sleeper runs). */
  hubOpen: boolean
  /** Points per player ID, league scoring. */
  points: Record<string, number>
  lineups: Record<number, BowlWeekLineup>
  /** Each playing team's roster this week (Sewer teams' can differ from the bowl freeze). */
  rosters: Record<number, BowlPlayer[]>
  live: Record<number, number>
  /** The admin's Tuesday stamp, once made. */
  final?: Record<number, number>
  overrides?: Record<number, number>
  stampedAt?: number
  /** Playoff teams knocked out before this week. */
  sewer: number[]
  /** Once the week has kicked off. */
  awards?: WeekAwards
  /** From the first kickoff until the last game should be over, before the stamp: the page refreshes faster. */
  inProgress?: boolean
  /** The week's big moments so far, newest first (lead changes, the Toilet Bowl's escape and flush, milestones). */
  moments?: Moment[]
  /**
   * Each game's score through the week, for the momentum chart:
   * `[time, score of game.teams[0], score of game.teams[1]]`, a point whenever a score changed.
   */
  momentum?: Record<string, number[][]>
  /** Every game this week: Sleeper's bracket games, the Toilet Bowl and, in Bowl Week, the Plunger Bowl. */
  games: BowlGame[]
  /** Teams with no game this week. */
  byes: number[]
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
  /** The commissioner has turned reactions off. */
  reactionsOff?: boolean
  /** Rosters stop following Sleeper at the first kickoff of the first week. */
  frozenAt?: number
  teams: Record<number, BowlTeam>
  rosters: Record<number, BowlPlayer[]>
  weekData: Record<number, BowlWeek>
  standing: BowlStanding
  /** Regular-season seeds, 1 = best. */
  seeds: Record<number, number>
  /** Every season's titles, newest first. */
  hall: HallEntry[]
  /** Who carries each badge (🏆 champion, 🥉 bronze, 🪠 Plunger Cup) until it's won again. */
  badges: Partial<Record<BadgeTitle, HallTeam>>
  /** The league's scoring settings, for sizing live plays. */
  scoring: Record<string, number>
  /** ESPN's id for each rostered player, by Sleeper id, for matching ESPN's plays. */
  espnIDs: Record<string, string>
  /** The signed-in manager's team, when the request carried a valid link token. */
  you?: number
  /** The hub's saved copy of the signed-in manager's roster. */
  yourCopy?: YourCopy
  /** Sleeper isn't answering: the hub is working from the league as Sleeper last sent it, at `since`. */
  sleeperDown?: { since: number }
  /** Present only for the admin. */
  admin?: { emails: Record<number, string>; copies?: Record<number, CopySummary> }
  /** No commissioner password yet: the page offers to set one. */
  needsAdminSetup?: boolean
}

/**
 * The hub's copy of a manager's roster. It follows Sleeper until the team's
 * roster locks (`locksAt`, then `lockedAt`); from then on it's the team the hub
 * manages, whatever happens in Sleeper.
 */
export interface YourCopy {
  players: BowlPlayer[]
  /** Last written: when Sleeper's roster last changed it, or when it locked. */
  savedAt: number
  /** When the manager said it's their team. */
  confirmedAt?: number
  /** When it stops following Sleeper, while that's still ahead. */
  locksAt?: number
  lockedAt?: number
  /** The hub runs this team's lineup in at least one week; otherwise it's set in Sleeper. */
  hubRun: boolean
}

/** One team's copy, for the commissioner's list. */
export interface CopySummary {
  savedAt: number
  confirmedAt?: number
  lockedAt?: number
  count: number
}

export type AdminAction =
  | { action: 'setEmails'; emails: Record<number, string> }
  | { action: 'setVoid'; isVoid: boolean }
  | { action: 'setReactions'; on: boolean }
  | { action: 'setPunishment'; punishment: string }
  | { action: 'setStakes'; kind: GameKind; text: string }
  | { action: 'finalize'; week: number }
  | { action: 'unfinalize'; week: number }
  | { action: 'override'; week: number; rosterID: number; total: number | null }
  | { action: 'link'; rosterID: number }
  | { action: 'revoke'; rosterID: number }
  | { action: 'refreeze' }

/** Where the sign-in link lands. */
export const CLAIM_PARAM = 'claim'
