/**
 * A season pace that one fluky game can't carry — a port of FCCore
 * `RobustPace`.
 *
 * In a league with long-play bonuses one long touchdown is worth 18 points,
 * so a plain mean of a handful of games can be mostly one game. Each week is
 * clipped (winsorized) into a band around the median, then averaged. Clipping
 * runs both ways: a −2 fumble game or a 0.4 injury exit is noise too.
 *
 *     band       = [median − h, median + h],  h = max(|median|, ROBUST_MIN_BAND)
 *     robustMean = mean(clamp(week, band))
 *     outlier    = best week ÷ total ≥ max(OUTLIER_SHARE_FLOOR, OUTLIER_SHARE_GAMES ÷ games)
 *
 * Descriptive numbers stay raw and carry the `outlier` flag; predictive
 * numbers use `robustMean`.
 */
import { roundHalfUp } from './rounding'

/** Below this many games there's no stable median, so nothing is clipped. */
export const ROBUST_MIN_GAMES = 3
/** Points; the narrowest half-width of the band around the median. */
export const ROBUST_MIN_BAND = 10
/** Flag when the top game is at least this share of the total… */
export const OUTLIER_SHARE_FLOOR = 0.35
/** …or at least 1.5 ÷ games, whichever is larger. */
export const OUTLIER_SHARE_GAMES = 1.5

export interface PaceWeek { week: number; points: number }
export interface ClippedWeek { week: number; raw: number; counted: number }

export interface RobustPace {
  rawMean: number
  /** The mean after clipping. */
  robustMean: number
  median: number
  /** [median − h, median + h], h = max(|median|, ROBUST_MIN_BAND). */
  band: [number, number]
  clippedWeeks: ClippedWeek[]
  /** Best week ÷ season total, when the total is above zero. */
  topGameShare?: number
  outlier: boolean
  /** The best week, raw, for the "one game is …" note. */
  topWeek?: PaceWeek
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!
}

/** The robust pace over the games a player actually played; `undefined` for none. */
export function robustPace(weeks: readonly PaceWeek[]): RobustPace | undefined {
  if (weeks.length === 0) return undefined
  const points = weeks.map((w) => w.points)
  const total = points.reduce((s, v) => s + v, 0)
  const rawMean = total / points.length
  const med = median(points)
  const half = Math.max(Math.abs(med), ROBUST_MIN_BAND)
  const band: [number, number] = [med - half, med + half]
  // Swift's `max(by:)` keeps the last of equal maxima, so `>=` takes the later week on ties.
  let top: PaceWeek | undefined
  for (const w of weeks) if (!top || w.points >= top.points) top = { week: w.week, points: w.points }
  const topGameShare = total > 0 && top ? top.points / total : undefined

  if (weeks.length < ROBUST_MIN_GAMES) {
    return { rawMean, robustMean: rawMean, median: med, band, clippedWeeks: [], topGameShare, outlier: false, topWeek: top }
  }
  const clippedWeeks: ClippedWeek[] = []
  let counted = 0
  for (const w of weeks) {
    const c = Math.min(Math.max(w.points, band[0]), band[1])
    if (c !== w.points) clippedWeeks.push({ week: w.week, raw: w.points, counted: c })
    counted += c
  }
  const threshold = Math.max(OUTLIER_SHARE_FLOOR, OUTLIER_SHARE_GAMES / weeks.length)
  return {
    rawMean, robustMean: counted / weeks.length, median: med, band, clippedWeeks, topGameShare,
    outlier: topGameShare !== undefined && topGameShare >= threshold, topWeek: top,
  }
}

const percent = (share: number) => roundHalfUp(share * 100, 0)

/** "1 game = 41% of points", for a quiet badge; `undefined` unless flagged. */
export function outlierBadge(pace: RobustPace | undefined): string | undefined {
  if (!pace?.outlier || pace.topGameShare === undefined) return undefined
  return `1 game = ${percent(pace.topGameShare)}% of points`
}

/** "One game is 41% of his points (Week 7: 33.0) — projection caps it". */
export function outlierNote(pace: RobustPace | undefined): string | undefined {
  if (!pace?.outlier || pace.topGameShare === undefined || !pace.topWeek) return undefined
  return `One game is ${percent(pace.topGameShare)}% of his points (Week ${pace.topWeek.week}: ${pace.topWeek.points.toFixed(1)}) — projection caps it`
}
