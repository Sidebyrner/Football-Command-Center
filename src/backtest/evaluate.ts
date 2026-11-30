/**
 * Accuracy: every source scored on one pool of player-weeks.
 *
 * A player-week is in the pool when the player took the field, Sleeper's
 * pregame projection had him active (> 0 — the only pregame availability
 * signal every source can share), and every compared source has a number.
 */
import type { Position } from '@core/Position'
import { playerPosition } from '@data/playerIndex'
import { bias, bootstrap, mae, rmse, signTest, spearman, topNHitRate, type Interval, type Pair, type SignTest } from './metrics'
import type { Backtest, SourceID } from './sources'

export const SKILL_POSITIONS: Position[] = ['QB', 'RB', 'WR', 'TE']

export interface PlayerWeek {
  week: number
  id: string
  position: Position
  rostered: boolean
  actual: number
  projected: Partial<Record<SourceID, number>>
}

export type PoolID = 'rostered' | 'relevant'
export const POOL_LABEL: Record<PoolID, string> = {
  rostered: 'Players on a roster in your league that week',
  relevant: 'Every player Sleeper projected for 3+ points',
}

/** Sleeper's pregame projection says he's playing. */
export function pregameActive(bt: Backtest, id: string, week: number): boolean {
  const p = bt.sources.sleeper.project(id, week)
  return p !== undefined && p > 0
}

export function collectPlayerWeeks(bt: Backtest, weeks: number[], sources: SourceID[], positions = SKILL_POSITIONS): PlayerWeek[] {
  const out: PlayerWeek[] = []
  for (const week of weeks) {
    const rostered = new Set((bt.data.matchups.get(week) ?? []).flatMap((m) => m.players ?? []))
    const candidates = new Set([...(bt.data.projections.get(week)?.keys() ?? [])])
    for (const id of candidates) {
      const p = bt.data.players.players[id]
      const position = p ? playerPosition(p) : undefined
      if (!position || !positions.includes(position)) continue
      if (!pregameActive(bt, id, week)) continue
      const actual = bt.actual(id, week)
      if (actual === undefined) continue
      const projected: Partial<Record<SourceID, number>> = {}
      let complete = true
      for (const s of sources) {
        const v = bt.sources[s].project(id, week)
        if (v === undefined || !Number.isFinite(v)) { complete = false; break }
        projected[s] = v
      }
      if (!complete) continue
      out.push({ week, id, position, rostered: rostered.has(id), actual, projected })
    }
  }
  return out
}

export function inPool(pw: PlayerWeek, pool: PoolID, bt: Backtest): boolean {
  if (pool === 'rostered') return pw.rostered
  return (bt.sources.sleeper.project(pw.id, pw.week) ?? 0) >= 3
}

export interface SourceAccuracy {
  source: SourceID
  n: number
  mae: Interval
  rmse: number
  bias: number
  /** Mean over position-weeks of Spearman within the position and week. */
  spearman: number
  /** Top-12 (QB/TE) or top-24 (RB/WR) hit rate, mean over position-weeks. */
  topHit: number
}

export interface Comparison {
  /** Command Center against `other`: player-weeks where CC was closer, farther, equal. */
  other: SourceID
  closer: SignTest
  /** Mean of (other's abs error − CC's abs error), with a week-block bootstrap interval. */
  maeEdge: Interval
}

export interface AccuracyBlock {
  label: string
  n: number
  sources: SourceAccuracy[]
  comparisons: Comparison[]
}

const pairsOf = (pws: readonly PlayerWeek[], s: SourceID): Pair[] => pws.map((p) => ({ projected: p.projected[s]!, actual: p.actual }))
const byWeek = <T extends { week: number }>(xs: readonly T[]) => {
  const m = new Map<number, T[]>()
  for (const x of xs) { const a = m.get(x.week) ?? []; a.push(x); m.set(x.week, a) }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
}

export function accuracy(label: string, pws: readonly PlayerWeek[], sources: SourceID[]): AccuracyBlock {
  const clusters = byWeek(pws)
  const groups = new Map<string, PlayerWeek[]>()
  for (const p of pws) { const k = `${p.week}|${p.position}`; const a = groups.get(k) ?? []; a.push(p); groups.set(k, a) }
  const out: SourceAccuracy[] = sources.map((s) => {
    const rhos: number[] = []
    const hits: number[] = []
    for (const g of groups.values()) {
      const pairs = pairsOf(g, s)
      const r = spearman(pairs)
      if (Number.isFinite(r)) rhos.push(r)
      const n = g[0]!.position === 'QB' || g[0]!.position === 'TE' ? 12 : 24
      const h = topNHitRate(pairs, n)
      if (Number.isFinite(h)) hits.push(h)
    }
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
    return {
      source: s,
      n: pws.length,
      mae: bootstrap(clusters, (items: PlayerWeek[]) => mae(pairsOf(items, s))),
      rmse: rmse(pairsOf(pws, s)),
      bias: bias(pairsOf(pws, s)),
      spearman: avg(rhos),
      topHit: avg(hits),
    }
  })
  const comparisons: Comparison[] = sources.filter((s) => s !== 'commandCenter').map((other) => {
    let w = 0, l = 0, t = 0
    for (const p of pws) {
      const cc = Math.abs(p.projected.commandCenter! - p.actual)
      const o = Math.abs(p.projected[other]! - p.actual)
      if (Math.abs(cc - o) < 1e-9) t++
      else if (cc < o) w++
      else l++
    }
    return {
      other,
      closer: signTest(w, l, t),
      maeEdge: bootstrap(clusters, (items: PlayerWeek[]) => mae(pairsOf(items, other)) - mae(pairsOf(items, 'commandCenter'))),
    }
  })
  return { label, n: pws.length, sources: out, comparisons }
}

export interface WeekRow { week: number; n: number; mae: Partial<Record<SourceID, number>> }

export function weekByWeek(pws: readonly PlayerWeek[], sources: SourceID[]): WeekRow[] {
  return byWeek(pws).map((items) => ({
    week: items[0]!.week,
    n: items.length,
    mae: Object.fromEntries(sources.map((s) => [s, mae(pairsOf(items, s))])) as Partial<Record<SourceID, number>>,
  }))
}
