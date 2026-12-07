/**
 * LOCKED. What the model is allowed to know about one player the morning of
 * week W: built by `build_views.ts` from data cut to weeks before W (via the
 * app's `buildAsOfWeek`), plus that week's pregame facts (betting lines,
 * injury report, opponent). Nothing here is from week W's games.
 *
 * Missing is never zero: an unknown value is `undefined`.
 */

export type SkillPosition = 'QB' | 'RB' | 'WR' | 'TE'
export type Designation = 'Out' | 'Doubtful' | 'Questionable'

/** One played game before week W this season, scored in the grading scoring. */
export interface GameLine {
  week: number
  points: number
  targets?: number
  carries?: number
  receptions?: number
  passAttempts?: number
  /** Share of team targets / air yards that game (nflverse). */
  targetShare?: number
  airYardsShare?: number
}

/** One usage-file row before week W this season (snaps + ffopportunity expected points, full PPR). */
export interface UsageWeek {
  week: number
  xfp?: number
  snaps?: number
  snapShare?: number
  targets?: number
  carries?: number
}

export interface Teammate {
  id: string
  position: SkillPosition
  designation: Designation
  /** His expected points per game this season before W (full PPR), when known. */
  xfpPerGame?: number
}

export interface PregameView {
  id: string
  name?: string
  position: SkillPosition
  season: number
  week: number
  team?: string
  opponent?: string

  /** Played games before week W this season, ascending. */
  games: GameLine[]
  /** Usage rows before week W this season, ascending (the app reads these for xFP). */
  usage: UsageWeek[]

  /** Last season's points per game, offered only while last season is the app's stats season (weeks 1–3). */
  lastSeasonPointsPerGame?: number
  /** Last season's points per game whatever the week (players with enough games). */
  priorSeasonPointsPerGame?: number
  /** Last season's weekly points, ascending. */
  lastSeasonGames: number[]

  /** League context at his position, as the app computes it from weeks before W. */
  replacementLine?: number
  leagueScale?: number
  /** Whether a usage (xFP) file exists at all; without one the app uses the whole replacement line. */
  usageLoaded: boolean

  /** This week's official injury-report game designation. */
  designation?: Designation

  /** Points his position scores against this week's opponent, and the league average (weeks before W). */
  opponentAllowedPerGame?: number
  leagueAverageAllowed?: number

  /** Closing lines for this week's game. Spread is positive when his team is favored. */
  teamImpliedPoints?: number
  opponentImpliedPoints?: number
  averageImpliedPoints?: number
  teamSpread?: number

  /** Teammates at QB/RB/WR/TE listed Out or Doubtful this week. */
  teammatesOut: Teammate[]
}

/** The grading scoring, summarized for models that care (e.g. reception value). */
export interface ScoringInfo {
  id: string
  pointsPerReception: number
}
