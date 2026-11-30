/**
 * Converts nflverse expected fantasy points into this league's scoring, one
 * factor per position — a port of FCApp `LeagueScale`.
 *
 * xFP is ffopportunity's full-PPR `total_fantasy_points_exp`, so it can't be a
 * level in a league with other scoring. The scale is the ratio over every
 * player-week at the position that has both a played Sleeper line and an xFP row:
 *
 *     leagueScale(pos) = Σ league points ÷ Σ xFP
 */
import type { Position } from '@core/Position'
import { linePosition, played, scoreLine } from '@data/insightsModels'
import { playerPosition } from '@data/playerIndex'
import type { LeagueContext } from '../league/LeagueContext'

export interface LeagueScale {
  byPosition: Partial<Record<Position, number>>
  /** Player-weeks behind each factor. */
  playerWeeks: Partial<Record<Position, number>>
}

export const EMPTY_LEAGUE_SCALE: LeagueScale = { byPosition: {}, playerWeeks: {} }

export const scaleFor = (scale: LeagueScale, position: Position | undefined) =>
  position ? scale.byPosition[position] : undefined

export function buildLeagueScale(context: LeagueContext): LeagueScale {
  const usage = context.inSeason.usage
  if (!usage) return EMPTY_LEAGUE_SCALE
  const scoring = context.league.scoringSettings ?? {}
  const xfpByGSIS = new Map<string, Map<number, number>>()
  const xfp = (gsis: string, week: number) => {
    let byWeek = xfpByGSIS.get(gsis)
    if (!byWeek) {
      byWeek = new Map()
      for (const w of usage.weeks(gsis)) if (w.expectedPoints !== undefined) byWeek.set(w.week, w.expectedPoints)
      xfpByGSIS.set(gsis, byWeek)
    }
    return byWeek.get(week)
  }
  const points: Partial<Record<Position, number>> = {}
  const expected: Partial<Record<Position, number>> = {}
  const count: Partial<Record<Position, number>> = {}
  for (const [week, lines] of context.inSeason.weekStats) {
    for (const [id, line] of lines) {
      if (!played(line)) continue
      const player = context.players.players[id]
      const position = (player ? playerPosition(player) : undefined) ?? linePosition(line)
      const gsis = context.gsisIDsBySleeper.get(id)
      const x = gsis !== undefined ? xfp(gsis, week) : undefined
      if (!position || x === undefined) continue
      points[position] = (points[position] ?? 0) + scoreLine(line, scoring).points
      expected[position] = (expected[position] ?? 0) + x
      count[position] = (count[position] ?? 0) + 1
    }
  }
  const byPosition: Partial<Record<Position, number>> = {}
  for (const [position, x] of Object.entries(expected) as [Position, number][]) {
    if (x > 0) byPosition[position] = (points[position] ?? 0) / x
  }
  return { byPosition, playerWeeks: count }
}
