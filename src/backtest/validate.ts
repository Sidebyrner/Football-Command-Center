/**
 * Out-of-sample validation: the settings learned on one season's training
 * weeks, frozen, applied to a different season none of them saw.
 *
 * Nothing here learns from the validation season. The tuning, Sleeper's
 * per-stat rescoring ratios and the hybrid's per-position choice all come
 * from `freeze` on the source season; the validation season only scores them.
 * The one exception is reported separately and labelled: the rescoring
 * ratios *measured* on the validation season, to see whether Sleeper's
 * bias is the same year to year.
 */
import { DEFAULT_TUNING, LEGACY_TUNING, type ProjectionTuning } from '@core/CommandCenterProjection'
import type { Position } from '@core/Position'
import { accuracy, collectPlayerWeeks, inPool, type AccuracyBlock } from './evaluate'
import { closeCalls, simulateLineups, summariseLineups, type CloseCallResult, type LineupSummary } from './decisions'
import { espnPoints } from './espnStats'
import type { Snapshot } from './snapshot'
import { Backtest, SLEEPER_PPR, type ESPNPoints, type Scoring, type SourceID } from './sources'
import { chooseHybrid, decisionPool, objective, tune, type Objective } from './tune'
import { mae } from './metrics'

type ScoringID = 'ppr' | 'league'

export interface Frozen {
  season: number
  trainWeeks: number[]
  tuning: ProjectionTuning
  calibration: Record<ScoringID, Record<string, number>>
  hybrid: Record<ScoringID, Partial<Record<Position, SourceID>>>
}

function backtests(snap: Snapshot): Record<ScoringID, Backtest> {
  const { data } = snap
  const ppr: Scoring = { id: 'ppr', label: 'Standard PPR', settings: SLEEPER_PPR }
  const league: Scoring = { id: 'league', label: `${data.league.name ?? 'League'} scoring`, settings: data.league.scoringSettings ?? {} }
  const espnIn = (scoring: Scoring): ESPNPoints => new Map([...snap.espn].map(([w, m]) => [w, new Map([...m]
    .filter(([, r]) => ['QB', 'RB', 'WR', 'TE'].includes(r.position ?? ''))
    .map(([id, r]) => [id, espnPoints(r.stats, scoring.settings)]))]))
  return { ppr: new Backtest(data, ppr, espnIn(ppr)), league: new Backtest(data, league, espnIn(league)) }
}

/** Learns everything on `trainWeeks` of the source season, exactly as the season backtest does. */
export function freeze(snap: Snapshot, trainWeeks: number[]): Frozen {
  const bts = backtests(snap)
  const tuning = tune([bts.ppr, bts.league], trainWeeks).best
  for (const bt of Object.values(bts)) {
    bt.tuning = tuning
    bt.calibrate(trainWeeks)
    bt.hybridChoice = chooseHybrid(bt, trainWeeks)
  }
  return {
    season: snap.data.season, trainWeeks, tuning,
    calibration: { ppr: bts.ppr.calibration, league: bts.league.calibration },
    hybrid: { ppr: bts.ppr.hybridChoice, league: bts.league.hybridChoice },
  }
}

export interface Validation {
  meta: { season: number; league: string; teams: number; weeks: number[]; frozenFrom: { season: number; trainWeeks: number[] }; espnWeeks: number[]; commit: string }
  frozen: Frozen
  /** Same-position, same-week rank correlation and MAE, skill positions with a Sleeper projection. */
  ranking: Record<ScoringID, Partial<Record<SourceID, Objective>>>
  byPosition: Record<ScoringID, Partial<Record<Position, Partial<Record<SourceID, Objective>>>>>
  defense: Partial<Record<SourceID, Objective>>
  /** Rostered skill players, bootstrap intervals; comparisons are against the shipping engine. */
  accuracy: Record<ScoringID, AccuracyBlock>
  /** The tuned engine against shipping, same pool — the question the 2026 test couldn't answer cleanly. */
  tunedVsShipping: Record<ScoringID, AccuracyBlock>
  closeCalls: { pairs: number; results: CloseCallResult[] }
  lineups: LineupSummary[]
  ablation: { change: string; skill: Objective; defense: Objective }[]
  /**
   * The settings the app ships (`DEFAULT_TUNING` at this commit): the frozen
   * tuning with the changes made after this check. Same pools as `ranking`,
   * `defense` and `lineups`, league scoring.
   */
  shipped: {
    tuning: ProjectionTuning; skill: Objective; defense: Objective; kicker: Objective; lineupGain: number
    /** Average miss on exactly the player-weeks of `accuracy.league`: as shipped, and the frozen tuning. */
    rosteredMiss: { shipped: number; tuned: number }
  }
  /** Sleeper's actual ÷ projected per stat, measured on this season (league-paid stats, |ratio − 1| ≥ 0.15), next to the frozen ratios. */
  calibrationDrift: { key: string; frozen?: number; measured: number }[]
}

const round = (v: number, d = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v)
const tidy = <T>(v: T): T => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === 'number' ? round(x) : x)))

export function validate(snap: Snapshot, frozen: Frozen, weeks: number[], commit: string): Validation {
  const bts = backtests(snap)
  for (const key of ['ppr', 'league'] as const) {
    bts[key].tuning = frozen.tuning
    bts[key].calibration = frozen.calibration[key]
    bts[key].hybridChoice = frozen.hybrid[key]
  }
  const espnWeeks = weeks.filter((w) => (snap.espn.get(w)?.size ?? 0) > 0)
  const hasESPN = espnWeeks.length === weeks.length

  const outside: SourceID[] = ['sleeper', 'sleeperCalibrated', ...(hasESPN ? ['espn' as const] : []), 'seasonAverage', 'lastWeek']
  const sources: SourceID[] = ['commandCenter', 'commandCenterTuned', 'hybrid', ...outside]
  const rank = (bt: Backtest, positions?: Position[]) => {
    const pool = decisionPool(bt, weeks, positions)
    return Object.fromEntries(sources.map((s) => [s, objective(pool, (r) => bt.sources[s].project(r.id, r.week))]))
  }
  const byPosition = (bt: Backtest) => Object.fromEntries((['QB', 'RB', 'WR', 'TE', 'K'] as Position[]).map((p) => [p, rank(bt, [p])]))
  const acc = (key: ScoringID, list: SourceID[]) => {
    const bt = bts[key]
    const pws = collectPlayerWeeks(bt, weeks, list).filter((p) => inPool(p, 'rostered', bt))
    return accuracy(`${bt.scoring.label}, ${snap.data.season} weeks ${weeks[0]}–${weeks.at(-1)}`, pws, list)
  }
  const leaguePws = collectPlayerWeeks(bts.league, weeks, sources).filter((p) => p.rostered)
  const close = closeCalls(leaguePws, sources)
  const lineupSources = sources.filter((s) => s !== 'espn')

  // Drift: what this season says Sleeper's ratios are, on a throwaway backtest.
  const probe = backtests(snap).league
  const measured = probe.calibrate(weeks)
  const calibrationDrift = Object.entries(measured)
    .filter(([k, v]) => Math.abs(v - 1) >= 0.15 || Math.abs((frozen.calibration.league[k] ?? 1) - 1) >= 0.15)
    .map(([key, v]) => ({ key, frozen: frozen.calibration.league[key], measured: v }))
    .sort((a, b) => Math.abs(b.measured - 1) - Math.abs(a.measured - 1))

  return tidy({
    meta: {
      season: snap.data.season, league: snap.data.league.name ?? 'League', teams: snap.data.league.totalRosters ?? 0,
      weeks, frozenFrom: { season: frozen.season, trainWeeks: frozen.trainWeeks }, espnWeeks, commit,
    },
    frozen,
    ranking: { ppr: rank(bts.ppr), league: rank(bts.league) },
    byPosition: { ppr: byPosition(bts.ppr), league: byPosition(bts.league) },
    defense: Object.fromEntries((['commandCenter', 'commandCenterTuned', 'hybrid', 'sleeper', 'sleeperCalibrated', 'seasonAverage', 'lastWeek'] as SourceID[])
      .map((s) => [s, objective(decisionPool(bts.league, weeks, ['DEF']), (r) => bts.league.sources[s].project(r.id, r.week))])),
    accuracy: { ppr: acc('ppr', ['commandCenter', ...outside]), league: acc('league', ['commandCenter', ...outside]) },
    tunedVsShipping: { ppr: acc('ppr', ['commandCenter', 'commandCenterTuned', 'hybrid']), league: acc('league', ['commandCenter', 'commandCenterTuned', 'hybrid']) },
    closeCalls: { pairs: close.pairs, results: close.results },
    lineups: summariseLineups(simulateLineups(bts.league, weeks, lineupSources), lineupSources),
    ablation: ablation(bts.league, frozen.tuning, weeks),
    shipped: shippedSettings(bts.league, weeks, frozen.tuning, ['commandCenter', ...outside]),
    calibrationDrift,
  })
}

function shippedSettings(bt: Backtest, weeks: number[], tuned: ProjectionTuning, accuracySources: SourceID[]): Validation['shipped'] {
  const pool = collectPlayerWeeks(bt, weeks, accuracySources).filter((p) => inPool(p, 'rostered', bt))
  const miss = (t: ProjectionTuning) => mae(pool.map((p) => ({ projected: bt.commandCenter(p.id, p.week, t) ?? NaN, actual: p.actual })))
  const saved = bt.tuning
  bt.tuning = DEFAULT_TUNING
  const lineup = summariseLineups(simulateLineups(bt, weeks, ['commandCenterTuned']), ['commandCenterTuned'])
  bt.tuning = saved
  const on = (positions?: Position[]) => objective(decisionPool(bt, weeks, positions), (r) => bt.commandCenter(r.id, r.week, DEFAULT_TUNING))
  return {
    tuning: DEFAULT_TUNING, skill: on(), defense: on(['DEF']), kicker: on(['K']),
    lineupGain: lineup.find((x) => x.source === 'commandCenterTuned')!.gainPerWeek,
    rosteredMiss: { shipped: miss(DEFAULT_TUNING), tuned: miss(tuned) },
  }
}

function ablation(bt: Backtest, tuned: ProjectionTuning, weeks: number[]): Validation['ablation'] {
  const variants: [string, ProjectionTuning][] = [
    ['All tuned settings', tuned],
    ['Without betting lines', { ...tuned, teamTotalWeight: LEGACY_TUNING.teamTotalWeight, defenseVegasWeight: LEGACY_TUNING.defenseVegasWeight }],
    ['Without the smaller no-history prior', { ...tuned, replacementPriorScale: LEGACY_TUNING.replacementPriorScale }],
    ['Without last season as a prior', { ...tuned, inSeasonLastSeasonPrior: LEGACY_TUNING.inSeasonLastSeasonPrior }],
    ['Without the defense prior', { ...tuned, positionMeanPrior: LEGACY_TUNING.positionMeanPrior }],
    ['Without the injury report', { ...tuned, availability: LEGACY_TUNING.availability }],
    ['Without the expected-points blend', { ...tuned, xfpBlend: LEGACY_TUNING.xfpBlend }],
    ['Without the longer regression', { ...tuned, regressionGames: LEGACY_TUNING.regressionGames, qbRegressionGames: LEGACY_TUNING.qbRegressionGames }],
    ['Settings before tuning', LEGACY_TUNING],
  ]
  const skill = decisionPool(bt, weeks)
  const defense = decisionPool(bt, weeks, ['DEF'])
  return variants.map(([change, t]) => ({
    change,
    skill: objective(skill, (r) => bt.commandCenter(r.id, r.week, t)),
    defense: objective(defense, (r) => bt.commandCenter(r.id, r.week, t)),
  }))
}
