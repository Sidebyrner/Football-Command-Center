/**
 * The Command Center's own projection — a port of FCCore
 * `CommandCenterProjection`. A separate, named number that never blends with
 * Rotowire's. The formula (`DEFAULT_TUNING`), so it can be argued with:
 *
 *     pace     = w × robust + (1 − w) × prior,  w = games / (games + 8)
 *     robust   = mean(clamp(week, median ± max(|median|, 10)))   (3+ games; else the plain mean)
 *     prior    = QB RB WR TE: 0.5 × last season's pts/gm + 0.5 × xFP/gm × leagueScale(pos)
 *                  when he has both (3+ weeks of xFP), else whichever he has;
 *                otherwise 0.2 × the replacement line (kickers, or no usage file: the whole line),
 *                else the position's league average (team defenses)
 *     pace     = 0.5 × pace + 0.5 × xFP/gm × leagueScale(pos)   (when he has xFP)
 *     role     = 0.25 × the xFP/gm × leagueScale of teammates at his position
 *                listed Out or Doubtful this week   (QB and RB only; else 0)
 *     schedule = clamp(1 + 0.25 × (allowed − average) / average, 0.75 … 1.25)   (K and DEF: 0.5)
 *     game     = clamp(1 + 0.6 × (team implied − average) / average, 0.75 … 1.25)   (QB RB WR TE)
 *              = clamp(1 + (average − opponent implied) / average, 0.75 … 1.25)     (team defenses)
 *     status   = 0 when Out, 0.9 when Questionable on the injury report, else 1
 *     weekly   = (pace + role) × schedule(this opponent) × game × status
 *     ROS/gm   = pace × mean(schedule(each remaining opponent))
 *
 * The settings were tuned on 2026 weeks 2–7 and validated on 2025 weeks 2–17
 * (`npm run backtest:validate`), then retuned by the December 2026
 * autoresearch run (autoresearch/REPORT.md). `PRE_AUTORESEARCH_TUNING` is the
 * formula before that run; `LEGACY_TUNING` is the one before 2026's tuning.
 */
import type { InjuryDesignation } from './InSeasonFiles'
import type { Position } from './Position'
import { outlierNote, type RobustPace } from './RobustPace'
import { roundHalfUp } from './rounding'

export interface CommandCenterInputs {
  position?: Position
  /** This season's points per game in the league's scoring, and the games behind it. */
  thisSeasonPointsPerGame?: number
  thisSeasonGames: number
  /** The plain mean behind a robust `thisSeasonPointsPerGame`, for the detail text. */
  thisSeasonRawPointsPerGame?: number
  /** The robust pace itself: which weeks were capped, and the outlier flag. */
  thisSeasonPace?: RobustPace
  lastSeasonPointsPerGame?: number
  /** The prior for someone with no last season. */
  replacementLine?: number
  expectedPointsRecent?: number
  expectedPointsSeason?: number
  /** Weeks of expected points behind `expectedPointsSeason`. */
  expectedPointsWeeks?: number
  /** League points ÷ full-PPR xFP at his position this season. */
  leagueScale?: number
  /** For a team defense: what defenses score against this week's opponent, and the average. */
  defenseMatchup?: { allowed: number; average: number }
  /**
   * Last season's points per game in league scoring, offered even once this
   * season is the stats season (when `lastSeasonPointsPerGame` goes blank).
   * Read only with `ProjectionTuning.inSeasonLastSeasonPrior`.
   */
  priorSeasonPointsPerGame?: number
  /** Implied points from the betting lines: his team, its opponent, and the week's mean. */
  teamImpliedPoints?: number
  opponentImpliedPoints?: number
  averageImpliedPoints?: number
  /** The position's league-wide points per game this season, a last-resort prior. */
  positionAverage?: number
  /**
   * Whether the league has an expected-points (usage) file at all. Without
   * one, no xFP is no evidence he's a backup, so the replacement line is
   * used whole. `undefined` counts as loaded.
   */
  usageLoaded?: boolean
  /** The official injury report's game designation this week, when there is one. */
  designation?: InjuryDesignation
  opponentAllowedPerGame?: number
  leagueAverageAllowed?: number
  remainingOpponents?: { allowed: number; average: number }[]
  /**
   * Full-PPR expected points per game of his same-position teammates listed
   * Out or Doubtful this week, summed. Read only with `ProjectionTuning.roleBump`.
   */
  teammatesOutExpectedPoints?: number
}

export interface ProjectionFactor {
  name: string
  /** A multiplier, or for the pace the points it starts from. */
  value: number
  detail: string
}

export interface CommandCenterProjection {
  weekly?: number
  restOfSeasonPerGame?: number
  pace?: number
  factors: ProjectionFactor[]
  /** Why there's no number, when there's none. */
  note?: string
  /** Things worth knowing about a number that exists — the outlier cap. */
  notes: string[]
}

/** Where the pace regresses to when there's no last season. */
export type PriorSource = 'xfp' | 'replacement'
export const DEFAULT_PRIOR_SOURCE: PriorSource = 'xfp'
export const XFP_PRIOR_MIN_WEEKS = 3


/** `LEGACY_TUNING`'s regression; the shipping value is `DEFAULT_TUNING.regressionGames`. */
export const REGRESSION_GAMES = 4
export const USAGE_BOUNDS: [number, number] = [0.8, 1.2]
export const SCHEDULE_BOUNDS: [number, number] = [0.75, 1.25]
export const SCHEDULE_WEIGHT = 0.5
export const PROJECTION_SOURCE_LABEL = 'Command Center projection'

/**
 * Knobs the season backtest tunes. `DEFAULT_TUNING` is the shipping formula,
 * matching FCCore's; any other set is an experiment until it is validated out
 * of sample and ported to Swift.
 */
export interface ProjectionTuning {
  /** Multiplier on the replacement line when it is the prior (no last season, no xFP prior). */
  replacementPriorScale: number
  /**
   * The same for kickers and team defenses, which have no xFP prior to fall
   * back on; `undefined` = `replacementPriorScale`.
   */
  specialistReplacementPriorScale?: number
  /** Weeks of xFP needed before his own expected points can be the prior. */
  xfpPriorMinWeeks: number
  /** Games of evidence at which this season and the prior weigh equally. */
  regressionGames: number
  /** Share of the pace pulled toward his expected points in league scoring, when known. */
  xfpBlend: number
  /** Multiplier per injury-report designation. */
  availability: Readonly<Record<InjuryDesignation, number>>
  /** Give a team defense a matchup term from what defenses score against its opponent. */
  defenseMatchup: boolean
  /** With no other prior, regress toward the position's league average. */
  positionMeanPrior: boolean
  /** Skill players: weight on (team implied − average) ÷ average. 0 = off. */
  teamTotalWeight: number
  /** Team defenses: weight on (average − opponent implied) ÷ average. 0 = off. */
  defenseVegasWeight: number
  /** Keep last season as the prior after this season becomes the stats season. */
  inSeasonLastSeasonPrior: boolean
  /** Quarterbacks' own regression strength; `undefined` = `regressionGames`. */
  qbRegressionGames?: number
  /** Apply the recent-vs-season usage multiplier. */
  usageFactor: boolean
  /**
   * QB, RB, WR and TE only: keep last season as a prior all year, and when he
   * also has an xFP prior, use this share of last season and the rest of his
   * expected points. `undefined` = last season alone, and only before this
   * season is the stats season.
   */
  lastSeasonPriorWeight?: number
  /** QB, RB, WR and TE: weight on (opponent allowed − average) ÷ average; `undefined` = `SCHEDULE_WEIGHT`. */
  matchupWeight?: number
  /**
   * This week only: the share of an Out/Doubtful same-position teammate's
   * expected points (league scoring) added to his. Missing position = none.
   */
  roleBump?: Readonly<Partial<Record<Position, number>>>
}

/** The formula before the 2026 tuning — the backtest's "shipping" baseline, so its reports reproduce. */
export const LEGACY_TUNING: ProjectionTuning = {
  replacementPriorScale: 1,
  xfpPriorMinWeeks: XFP_PRIOR_MIN_WEEKS,
  regressionGames: REGRESSION_GAMES,
  xfpBlend: 0,
  availability: { Out: 1, Doubtful: 1, Questionable: 1 },
  defenseMatchup: false,
  positionMeanPrior: false,
  teamTotalWeight: 0,
  defenseVegasWeight: 0,
  inSeasonLastSeasonPrior: false,
  qbRegressionGames: undefined,
  usageFactor: true,
}

/**
 * Tuned on 2026 weeks 2–7, then frozen and checked on all of 2025 (weeks
 * 2–17), which it never saw: better same-position ranking (0.38 → 0.44),
 * team defenses (0.11 → 0.25) and lineups (+4.3 points a week) than
 * `LEGACY_TUNING`, at about the same average miss. The tuned set's
 * in-season last-season prior is left off: it lost a little in both seasons.
 * Kickers keep the full replacement line: the smaller prior was tuned on QB,
 * RB, WR and TE only, and on 2026's training weeks it left kickers 15 points
 * a week low (average miss 14.8 → 18.7).
 *
 * December 2026 autoresearch (autoresearch/REPORT.md), QB/RB/WR/TE only:
 * - round 1: half the way to expected points (was 25%), last season blended
 *   50/50 with expected points all year, no usage multiplier, 0.6 on the
 *   implied team total. Dev 2025 MAE 4.9724 → 4.8203; holdout 2026 weeks
 *   1–13 5.0326 → 4.8810.
 * - round 2: matchup weight 0.25 (was 0.5) and the QB/RB role bump. Dev
 *   4.8203 → 4.7942. Not yet checked on held-out weeks.
 */
export const DEFAULT_TUNING: ProjectionTuning = {
  replacementPriorScale: 0.2,
  specialistReplacementPriorScale: 1,
  xfpPriorMinWeeks: XFP_PRIOR_MIN_WEEKS,
  regressionGames: 8,
  xfpBlend: 0.5,
  availability: { Out: 0, Doubtful: 1, Questionable: 0.9 },
  defenseMatchup: false,
  positionMeanPrior: true,
  teamTotalWeight: 0.6,
  defenseVegasWeight: 1,
  inSeasonLastSeasonPrior: false,
  qbRegressionGames: undefined,
  usageFactor: false,
  lastSeasonPriorWeight: 0.5,
  matchupWeight: 0.25,
  roleBump: { QB: 0.25, RB: 0.25 },
}

/** `DEFAULT_TUNING` before the December 2026 autoresearch run, kept so old reports reproduce. */
export const PRE_AUTORESEARCH_TUNING: ProjectionTuning = {
  ...DEFAULT_TUNING,
  xfpBlend: 0.25,
  teamTotalWeight: 1,
  usageFactor: true,
  lastSeasonPriorWeight: undefined,
  matchupWeight: undefined,
  roleBump: undefined,
}

export const isValued = (p: CommandCenterProjection) => p.weekly !== undefined

const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(Math.max(v, lo), hi)
const f1 = (v: number) => v.toFixed(1)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function scheduleFactor(allowed: number, average: number, weight: number = SCHEDULE_WEIGHT): number {
  if (!(average > 0)) return 1
  return clamp(1 + (weight * (allowed - average)) / average, SCHEDULE_BOUNDS)
}

export function projectCommandCenter(
  inputs: CommandCenterInputs,
  priorSource: PriorSource = DEFAULT_PRIOR_SOURCE,
  tuning: ProjectionTuning = DEFAULT_TUNING,
): CommandCenterProjection {
  const factors: ProjectionFactor[] = []
  const notes: string[] = []
  const note = outlierNote(inputs.thisSeasonPace)
  if (note) notes.push(note)

  const { expectedPointsSeason: xfpSeason, leagueScale: scale } = inputs
  const skill = inputs.position === 'QB' || inputs.position === 'RB' || inputs.position === 'WR' || inputs.position === 'TE'
  const blendWeight = skill ? tuning.lastSeasonPriorWeight : undefined
  const lastSeason = inputs.lastSeasonPointsPerGame
    ?? (tuning.inSeasonLastSeasonPrior || blendWeight !== undefined ? inputs.priorSeasonPointsPerGame : undefined)
  const xfpPrior = priorSource === 'xfp' && (lastSeason === undefined || blendWeight !== undefined)
    && (inputs.expectedPointsWeeks ?? 0) >= tuning.xfpPriorMinWeeks
    && xfpSeason !== undefined && scale !== undefined && scale > 0
    ? { prior: xfpSeason * scale, xfp: xfpSeason, scale } : undefined
  const replacementScale = inputs.usageLoaded === false ? 1
    : inputs.position === 'K' || inputs.position === 'DEF'
      ? tuning.specialistReplacementPriorScale ?? tuning.replacementPriorScale : tuning.replacementPriorScale
  const replacementPrior = inputs.replacementLine !== undefined ? inputs.replacementLine * replacementScale : undefined
  const replacementName = replacementScale === 1
    ? 'the replacement line' : `${(replacementScale * 100).toFixed(0)}% of the replacement line`
  const meanPrior = tuning.positionMeanPrior ? inputs.positionAverage : undefined
  const blended = blendWeight !== undefined && lastSeason !== undefined && xfpPrior
    ? blendWeight * lastSeason + (1 - blendWeight) * xfpPrior.prior : undefined
  const prior = blended ?? lastSeason ?? xfpPrior?.prior ?? replacementPrior ?? meanPrior
  const priorName = blended !== undefined && lastSeason !== undefined && xfpPrior
    ? `${(blendWeight! * 100).toFixed(0)}% last season's ${f1(lastSeason)}, ${((1 - blendWeight!) * 100).toFixed(0)}% his expected points ${f1(xfpPrior.prior)}`
    : lastSeason !== undefined ? 'last season'
    : xfpPrior ? `his expected points, ${f1(xfpPrior.xfp)} × league scale ${xfpPrior.scale.toFixed(2)}`
    : replacementPrior !== undefined ? replacementName
    : 'the position average'
  const thisSeason = inputs.thisSeasonPointsPerGame

  // "13.5 this season over 6 games (11.6 after capping 1 outlier week at 22.1)"
  const seasonPhrase = (value: number) => {
    const gamesText = plural(inputs.thisSeasonGames, 'game')
    const robust = inputs.thisSeasonPace
    if (!robust || robust.clippedWeeks.length === 0) return `${f1(value)} this season over ${gamesText}`
    const raw = inputs.thisSeasonRawPointsPerGame ?? robust.rawMean
    const n = robust.clippedWeeks.length
    const caps = [...new Set(robust.clippedWeeks.map((c) => f1(c.counted)))]
    const r1 = (v: number) => roundHalfUp(roundHalfUp(v, 2), 1).toFixed(1)
    return `${r1(raw)} this season over ${gamesText} (${r1(value)} after capping ${n} outlier week${n === 1 ? '' : 's'} at ${caps.join(' and ')})`
  }

  let pace: number
  if (thisSeason !== undefined && prior !== undefined) {
    const games = Math.max(0, inputs.thisSeasonGames)
    const regression = inputs.position === 'QB' ? tuning.qbRegressionGames ?? tuning.regressionGames : tuning.regressionGames
    const weight = games / (games + regression)
    pace = weight * thisSeason + (1 - weight) * prior
    factors.push({
      name: 'Pace', value: pace,
      detail: `${seasonPhrase(thisSeason)}, regressed ${((1 - weight) * 100).toFixed(0)}% toward ${f1(prior)} (${priorName})`,
    })
  } else if (thisSeason !== undefined) {
    pace = thisSeason
    factors.push({ name: 'Pace', value: thisSeason, detail: `${seasonPhrase(thisSeason)}, nothing to regress toward` })
  } else if (prior !== undefined) {
    pace = prior
    factors.push({
      name: 'Pace', value: prior,
      detail: blended !== undefined ? `no games yet this season — ${f1(prior)} (${priorName})`
        : lastSeason !== undefined
        ? `no games yet this season — last season's ${f1(prior)}`
        : xfpPrior ? `no games yet this season — ${f1(prior)} (${priorName})`
        : replacementPrior !== undefined ? `no line either season — ${replacementName}, ${f1(prior)}`
        : `no line either season — the position average, ${f1(prior)}`,
    })
  } else {
    return { factors: [], notes: [], note: 'No points per game this season or last, and no replacement line at his position.' }
  }

  // Optional pull toward his usage-based level, in league scoring.
  if (tuning.xfpBlend > 0 && xfpSeason !== undefined && scale !== undefined && scale > 0 && (inputs.expectedPointsWeeks ?? 0) > 0) {
    const level = xfpSeason * scale
    pace = (1 - tuning.xfpBlend) * pace + tuning.xfpBlend * level
    factors.push({ name: 'Expected points', value: level, detail: `${(tuning.xfpBlend * 100).toFixed(0)}% toward his expected points in league scoring, ${f1(level)}` })
  }

  let usage = 1
  const { expectedPointsRecent: recent, expectedPointsSeason: season } = inputs
  if (tuning.usageFactor && recent !== undefined && season !== undefined && season > 0) {
    usage = clamp(recent / season, USAGE_BOUNDS)
    factors.push({ name: 'Usage', value: usage, detail: `expected points last 4 (${f1(recent)}) against the season (${f1(season)})` })
  } else if (tuning.usageFactor) {
    factors.push({ name: 'Usage', value: 1, detail: 'no expected-points data — no adjustment' })
  }

  // This week only: a share of the expected points a sidelined same-position teammate leaves behind.
  let roleBump = 0
  const bumpShare = inputs.position ? tuning.roleBump?.[inputs.position] ?? 0 : 0
  const freed = inputs.teammatesOutExpectedPoints
  if (bumpShare > 0 && freed !== undefined && freed > 0 && scale !== undefined && scale > 0) {
    roleBump = bumpShare * freed * scale
    factors.push({
      name: 'Role', value: roleBump,
      detail: `this week, ${(bumpShare * 100).toFixed(0)}% of the ${f1(freed * scale)} expected points a game of teammates at his position listed Out or Doubtful`,
    })
  }

  const matchupWeight = skill ? tuning.matchupWeight ?? SCHEDULE_WEIGHT : SCHEDULE_WEIGHT
  let thisWeek = 1
  const defenseCell = tuning.defenseMatchup ? inputs.defenseMatchup : undefined
  const { opponentAllowedPerGame: allowed, leagueAverageAllowed: average } = defenseCell
    ? { opponentAllowedPerGame: defenseCell.allowed, leagueAverageAllowed: defenseCell.average } : inputs
  if (allowed !== undefined && average !== undefined) {
    thisWeek = scheduleFactor(allowed, average, matchupWeight)
    factors.push({ name: 'Matchup', value: thisWeek, detail: `opponent allows ${f1(allowed)} pts/gm to his position against a ${f1(average)} average` })
  } else {
    factors.push({ name: 'Matchup', value: 1, detail: 'no defense-vs-position for this opponent — no adjustment' })
  }

  const remaining = (inputs.remainingOpponents ?? []).map((o) => scheduleFactor(o.allowed, o.average, matchupWeight))
  const rosSchedule = remaining.length ? remaining.reduce((s, v) => s + v, 0) / remaining.length : 1
  if (remaining.length) {
    factors.push({ name: 'Remaining schedule', value: rosSchedule, detail: `mean matchup factor over ${plural(remaining.length, 'remaining game')}` })
  }
  // Game environment from the betting lines, bounded like the matchup.
  let environment = 1
  const { teamImpliedPoints: team, opponentImpliedPoints: opp, averageImpliedPoints: avgImplied } = inputs
  if (avgImplied !== undefined && avgImplied > 0) {
    if (inputs.position === 'DEF' && tuning.defenseVegasWeight > 0 && opp !== undefined) {
      environment = clamp(1 + (tuning.defenseVegasWeight * (avgImplied - opp)) / avgImplied, SCHEDULE_BOUNDS)
      factors.push({ name: 'Game environment', value: environment, detail: `opponent implied for ${f1(opp)} against a ${f1(avgImplied)} average` })
    } else if (inputs.position !== 'DEF' && inputs.position !== 'K' && tuning.teamTotalWeight > 0 && team !== undefined) {
      environment = clamp(1 + (tuning.teamTotalWeight * (team - avgImplied)) / avgImplied, SCHEDULE_BOUNDS)
      factors.push({ name: 'Game environment', value: environment, detail: `team implied for ${f1(team)} against a ${f1(avgImplied)} average` })
    }
  }

  const availability = inputs.designation ? tuning.availability[inputs.designation] : 1
  if (availability !== 1) {
    factors.push({ name: 'Availability', value: availability, detail: `listed ${inputs.designation} on the injury report` })
  }
  return {
    weekly: roundHalfUp((pace + roleBump) * usage * thisWeek * environment * availability, 1),
    restOfSeasonPerGame: roundHalfUp(pace * usage * rosSchedule, 1),
    pace: roundHalfUp(pace, 2),
    factors,
    notes,
  }
}
