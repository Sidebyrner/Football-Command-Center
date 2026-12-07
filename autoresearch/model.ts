/**
 * THE ONLY FILE THE AUTORESEARCH LOOP MAY EDIT. Starts as a copy of
 * model.baseline.ts (today's shipping projection for QB/RB/WR/TE).
 *
 *   src/core/RobustPace.ts                     → robustMean
 *   src/models/player/CommandCenterProjector.ts → this season / xFP inputs
 *   src/core/CommandCenterProjection.ts         → projectCommandCenter, DEFAULT_TUNING
 *
 * Contract: pure function of the pregame view. Import only types from './view'.
 * Return projected fantasy points, or null for no projection (never a fake 0).
 */
import type { PregameView, ScoringInfo, SkillPosition } from './view'

// Robust pace (RobustPace.ts)
const ROBUST_MIN_GAMES = 3
const ROBUST_MIN_BAND = 10
// Projection (DEFAULT_TUNING + constants in CommandCenterProjection.ts)
const XFP_PRIOR_MIN_WEEKS = 3
const REPLACEMENT_PRIOR_SCALE = 0.2
const REGRESSION_GAMES = 8
// When both exist, the prior is this share last season, the rest his xFP level.
const LAST_SEASON_PRIOR_WEIGHT = 0.5
const XFP_BLEND = 0.5
const SCHEDULE_BOUNDS: [number, number] = [0.75, 1.25]
const SCHEDULE_WEIGHT = 0.25
const TEAM_TOTAL_WEIGHT = 0.6
const AVAILABILITY = { Out: 0, Doubtful: 1, Questionable: 0.9 } as const
// Role bump: this share of an Out/Doubtful same-position teammate's xFP (league scale) moves to him.
const ROLE_BUMP: Record<SkillPosition, number> = { QB: 0.25, RB: 0.25, WR: 0, TE: 0 }

const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(Math.max(v, lo), hi)
const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length
const roundHalfUp = (v: number, places: number) => {
  if (!Number.isFinite(v)) return Number.NaN
  const f = 10 ** places
  return Math.floor(v * f + 0.5) / f
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 0 ? (s[mid - 1]! + s[mid]!) / 2 : s[mid]!
}

/** Winsorized mean: each game clipped to median ± max(|median|, 10), from 3 games on. */
function robustMean(points: number[]): number | undefined {
  if (points.length === 0) return undefined
  if (points.length < ROBUST_MIN_GAMES) return mean(points)
  const med = median(points)
  const half = Math.max(Math.abs(med), ROBUST_MIN_BAND)
  return mean(points.map((p) => clamp(p, [med - half, med + half])))
}

/** Expected points freed up by same-position teammates who are Out or Doubtful. */
function roleBump(view: PregameView): number {
  const share = ROLE_BUMP[view.position]
  const scale = view.leagueScale
  if (share <= 0 || scale === undefined || scale <= 0) return 0
  const freed = view.teammatesOut
    .filter((t) => t.position === view.position && t.xfpPerGame !== undefined)
    .reduce((s, t) => s + t.xfpPerGame!, 0)
  return share * freed * scale
}

export function project(view: PregameView, _scoring: ScoringInfo): number | null {
  // This season's pace and the games behind it.
  const points = view.games.map((g) => g.points)
  const thisSeason = robustMean(points)
  const games = points.length

  // Expected points (full PPR) this season.
  const xfp = view.usage.map((u) => u.xfp).filter((x): x is number => x !== undefined)
  const xfpSeason = xfp.length ? mean(xfp) : undefined
  const scale = view.leagueScale

  // Prior: last season and his xFP level in league scoring (averaged when both exist),
  // else part of the replacement line. Last season stays in play all year.
  const lastSeason = view.lastSeasonPointsPerGame ?? view.priorSeasonPointsPerGame
  const xfpPrior = xfp.length >= XFP_PRIOR_MIN_WEEKS
    && xfpSeason !== undefined && scale !== undefined && scale > 0 ? xfpSeason * scale : undefined
  const replacementScale = view.usageLoaded ? REPLACEMENT_PRIOR_SCALE : 1
  const replacementPrior = view.replacementLine !== undefined ? view.replacementLine * replacementScale : undefined
  const prior = lastSeason !== undefined && xfpPrior !== undefined
    ? LAST_SEASON_PRIOR_WEIGHT * lastSeason + (1 - LAST_SEASON_PRIOR_WEIGHT) * xfpPrior
    : lastSeason ?? xfpPrior ?? replacementPrior

  let pace: number
  if (thisSeason !== undefined && prior !== undefined) {
    const w = games / (games + REGRESSION_GAMES)
    pace = w * thisSeason + (1 - w) * prior
  } else if (thisSeason !== undefined) {
    pace = thisSeason
  } else if (prior !== undefined) {
    pace = prior
  } else {
    return null
  }

  // Pull toward his usage-based level.
  if (XFP_BLEND > 0 && xfpSeason !== undefined && scale !== undefined && scale > 0 && xfp.length > 0) {
    pace = (1 - XFP_BLEND) * pace + XFP_BLEND * xfpSeason * scale
  }

  pace += roleBump(view)

  const { opponentAllowedPerGame: allowed, leagueAverageAllowed: avg } = view
  const matchup = allowed !== undefined && avg !== undefined && avg > 0
    ? clamp(1 + (SCHEDULE_WEIGHT * (allowed - avg)) / avg, SCHEDULE_BOUNDS) : 1

  const { teamImpliedPoints: team, averageImpliedPoints: avgImplied } = view
  const environment = avgImplied !== undefined && avgImplied > 0 && team !== undefined && TEAM_TOTAL_WEIGHT > 0
    ? clamp(1 + (TEAM_TOTAL_WEIGHT * (team - avgImplied)) / avgImplied, SCHEDULE_BOUNDS) : 1

  const availability = view.designation ? AVAILABILITY[view.designation] : 1

  const weekly = roundHalfUp(pace * matchup * environment * availability, 1)
  return Number.isFinite(weekly) ? weekly : null
}
