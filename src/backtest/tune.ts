/**
 * Tunes the Command Center's knobs on training weeks only. The objective is
 * ranking within position and week — what start/sit and waiver decisions run
 * on — over a pool that includes the players a manager actually weighs:
 * pregame-active (Sleeper > 0), rostered in the league or projected 3+, with
 * a week he didn't play scored as zero.
 */
import { DEFAULT_TUNING, type ProjectionTuning } from '@core/CommandCenterProjection'
import type { Position } from '@core/Position'
import { playerPosition } from '@data/playerIndex'
import { pregameActive, SKILL_POSITIONS } from './evaluate'
import { mae, spearman, type Pair } from './metrics'
import type { Backtest } from './sources'

export interface DecisionRow { week: number; id: string; position: Position; actual: number; sleeper: number }

/** The decision pool for one backtest's scoring. */
export function decisionPool(bt: Backtest, weeks: number[], positions: readonly Position[] = SKILL_POSITIONS): DecisionRow[] {
  const out: DecisionRow[] = []
  for (const week of weeks) {
    const rostered = new Set((bt.data.matchups.get(week) ?? []).flatMap((m) => m.players ?? []))
    for (const id of bt.data.projections.get(week)?.keys() ?? []) {
      const p = bt.data.players.players[id]
      const position = p ? playerPosition(p) : undefined
      if (!position || !positions.includes(position) || !pregameActive(bt, id, week)) continue
      const sleeper = bt.sources.sleeper.project(id, week)!
      if (!rostered.has(id) && sleeper < 3) continue
      out.push({ week, id, position, actual: bt.actual(id, week) ?? 0, sleeper })
    }
  }
  return out
}

export interface Objective { rho: number; mae: number; n: number }

/** Mean within-position-week Spearman, and MAE, for any projector over the pool. */
export function objective(rows: readonly DecisionRow[], project: (r: DecisionRow) => number | undefined): Objective {
  const groups = new Map<string, Pair[]>()
  const all: Pair[] = []
  for (const r of rows) {
    const v = project(r)
    if (v === undefined) continue
    const pair = { projected: v, actual: r.actual }
    all.push(pair)
    const k = `${r.week}|${r.position}`
    const g = groups.get(k) ?? []
    g.push(pair)
    groups.set(k, g)
  }
  const rhos = [...groups.values()].map(spearman).filter(Number.isFinite)
  return { rho: rhos.reduce((s, v) => s + v, 0) / Math.max(1, rhos.length), mae: mae(all), n: all.length }
}

/**
 * Every value each setting may take. `replacementPriorScale` stops above
 * zero on purpose: a rostered player with no games is never projected at
 * nothing, which would empty the waiver board of breakout candidates.
 */
export const TUNING_GRID = {
  replacementPriorScale: [1, 0.75, 0.5, 0.35, 0.2],
  xfpPriorMinWeeks: [3, 1],
  regressionGames: [4, 6, 8, 12],
  qbRegressionGames: [undefined, 8, 12, 20],
  xfpBlend: [0, 0.25, 0.5],
  usageFactor: [true, false],
  inSeasonLastSeasonPrior: [false, true],
  teamTotalWeight: [0, 0.25, 0.5, 1],
  doubtful: [1, 0.5],
  questionable: [1, 0.9],
} as const

export const DEFENSE_GRID = {
  defenseMatchup: [false, true],
  positionMeanPrior: [false, true],
  defenseVegasWeight: [0, 0.5, 1, 2],
} as const

type Knob = { name: string; values: readonly unknown[]; set: (t: ProjectionTuning, v: never) => ProjectionTuning }

const SKILL_KNOBS: Knob[] = [
  { name: 'replacementPriorScale', values: TUNING_GRID.replacementPriorScale, set: (t, v: number) => ({ ...t, replacementPriorScale: v }) },
  { name: 'xfpPriorMinWeeks', values: TUNING_GRID.xfpPriorMinWeeks, set: (t, v: number) => ({ ...t, xfpPriorMinWeeks: v }) },
  { name: 'regressionGames', values: TUNING_GRID.regressionGames, set: (t, v: number) => ({ ...t, regressionGames: v }) },
  { name: 'qbRegressionGames', values: TUNING_GRID.qbRegressionGames, set: (t, v: number | undefined) => ({ ...t, qbRegressionGames: v }) },
  { name: 'xfpBlend', values: TUNING_GRID.xfpBlend, set: (t, v: number) => ({ ...t, xfpBlend: v }) },
  { name: 'usageFactor', values: TUNING_GRID.usageFactor, set: (t, v: boolean) => ({ ...t, usageFactor: v }) },
  { name: 'inSeasonLastSeasonPrior', values: TUNING_GRID.inSeasonLastSeasonPrior, set: (t, v: boolean) => ({ ...t, inSeasonLastSeasonPrior: v }) },
  { name: 'teamTotalWeight', values: TUNING_GRID.teamTotalWeight, set: (t, v: number) => ({ ...t, teamTotalWeight: v }) },
  { name: 'doubtful', values: TUNING_GRID.doubtful, set: (t, v: number) => ({ ...t, availability: { ...t.availability, Out: 0, Doubtful: v } }) },
  { name: 'questionable', values: TUNING_GRID.questionable, set: (t, v: number) => ({ ...t, availability: { ...t.availability, Out: 0, Questionable: v } }) },
]

const DEFENSE_KNOBS: Knob[] = [
  { name: 'defenseMatchup', values: DEFENSE_GRID.defenseMatchup, set: (t, v: boolean) => ({ ...t, defenseMatchup: v }) },
  { name: 'positionMeanPrior', values: DEFENSE_GRID.positionMeanPrior, set: (t, v: boolean) => ({ ...t, positionMeanPrior: v }) },
  { name: 'defenseVegasWeight', values: DEFENSE_GRID.defenseVegasWeight, set: (t, v: number) => ({ ...t, defenseVegasWeight: v }) },
]

export interface TuningResult {
  best: ProjectionTuning
  /** Skill positions (QB/RB/WR/TE), training weeks. */
  train: { shipping: Objective; tuned: Objective; sleeper: Objective }
  /** Team defenses, training weeks. */
  trainDefense: { shipping: Objective; tuned: Objective; sleeper: Objective }
  /** Settings evaluated, and full passes over the knobs. */
  tried: number
  passes: number
}

const better = (a: Objective, b: Objective) => a.rho > b.rho + 1e-9 || (Math.abs(a.rho - b.rho) <= 1e-9 && a.mae < b.mae - 1e-9)

/**
 * Coordinate search from the shipping settings, training weeks only: try
 * every value of one setting with the others held, keep the best, move to
 * the next; repeat until a full pass changes nothing. Skill-position knobs
 * are scored on the skill pool, then the team-defense knobs on the DEF pool.
 * Highest mean rank correlation across every scoring wins, ties to lower
 * MAE, then to the earlier (closer to shipping) value.
 */
export function tune(backtests: readonly Backtest[], trainWeeks: number[], maxPasses = 5): TuningResult {
  const mean = (objs: Objective[]): Objective => ({
    rho: objs.reduce((s, o) => s + o.rho, 0) / objs.length,
    mae: objs.reduce((s, o) => s + o.mae, 0) / objs.length,
    n: objs.reduce((s, o) => s + o.n, 0),
  })
  const scorer = (pools: DecisionRow[][]) => (tuning: ProjectionTuning) =>
    mean(backtests.map((bt, i) => objective(pools[i]!, (r) => bt.commandCenter(r.id, r.week, tuning))))
  const sleeperOn = (pools: DecisionRow[][]) => mean(backtests.map((_, i) => objective(pools[i]!, (r) => r.sleeper)))
  let tried = 0
  let passes = 0
  const search = (start: ProjectionTuning, knobs: Knob[], score: (t: ProjectionTuning) => Objective) => {
    let best = start
    let bestScore = score(start)
    tried++
    for (let pass = 0; pass < maxPasses; pass++) {
      passes++
      let changed = false
      for (const knob of knobs) {
        for (const v of knob.values) {
          const c = knob.set(best, v as never)
          tried++
          const s = score(c)
          if (better(s, bestScore)) { best = c; bestScore = s; changed = true }
        }
      }
      if (!changed) break
    }
    return { best, bestScore }
  }

  const skillPools = backtests.map((bt) => decisionPool(bt, trainWeeks))
  const skill = scorer(skillPools)
  const shipping = skill(DEFAULT_TUNING)
  const skillResult = search(DEFAULT_TUNING, SKILL_KNOBS, skill)

  const defensePools = backtests.map((bt) => decisionPool(bt, trainWeeks, ['DEF']))
  const defense = scorer(defensePools)
  const defenseResult = search(skillResult.best, DEFENSE_KNOBS, defense)
  const best = defenseResult.best
  return {
    best,
    train: { shipping, tuned: skill(best), sleeper: sleeperOn(skillPools) },
    trainDefense: { shipping: defense(DEFAULT_TUNING), tuned: defenseResult.bestScore, sleeper: sleeperOn(defensePools) },
    tried,
    passes,
  }
}

/** The hybrid's candidates, in order of preference on a tie. */
export const HYBRID_CANDIDATES = ['sleeperCalibrated', 'commandCenterTuned'] as const

/**
 * For each position, the candidate that ranks it best on training weeks —
 * decided once, before any held-out week is scored.
 */
export function chooseHybrid(bt: Backtest, trainWeeks: number[], positions: readonly Position[] = [...SKILL_POSITIONS, 'K', 'DEF']): Partial<Record<Position, (typeof HYBRID_CANDIDATES)[number]>> {
  const out: Partial<Record<Position, (typeof HYBRID_CANDIDATES)[number]>> = {}
  for (const position of positions) {
    const pool = decisionPool(bt, trainWeeks, [position])
    let best: (typeof HYBRID_CANDIDATES)[number] = HYBRID_CANDIDATES[0]
    let bestScore: Objective | undefined
    for (const c of HYBRID_CANDIDATES) {
      const o = objective(pool, (r) => bt.sources[c].project(r.id, r.week))
      if (!bestScore || better(o, bestScore)) { best = c; bestScore = o }
    }
    out[position] = best
  }
  return out
}
