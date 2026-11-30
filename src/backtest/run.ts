/**
 * The whole backtest, end to end, from the snapshot to one results object.
 * Deterministic: the same snapshot gives byte-identical results.
 */
import { DEFAULT_TUNING, projectCommandCenter, type ProjectionTuning } from '@core/CommandCenterProjection'
import { playerPosition } from '@data/playerIndex'
import { accuracy, collectPlayerWeeks, inPool, weekByWeek, type AccuracyBlock, type WeekRow } from './evaluate'
import { closeCalls, simulateLineups, summariseLineups, waiverPicks, type CloseCallResult, type LineupSummary, type WaiverResult } from './decisions'
import { espnPoints, espnToSleeperStats, espnUnmappedKeys } from './espnStats'
import type { Snapshot } from './snapshot'
import { scoreSleeperStats } from '@core/SleeperStatScoring'
import { played } from '@data/insightsModels'
import { Backtest, SLEEPER_PPR, SOURCE_LABEL, type ESPNPoints, type Scoring, type SourceID } from './sources'
import { chooseHybrid, decisionPool, DEFENSE_GRID, objective, tune, TUNING_GRID, type Objective, type TuningResult } from './tune'
import type { Position } from '@core/Position'

const noESPN = (sources: SourceID[]) => sources.filter((s) => s !== 'espn')

export const TRAIN_WEEKS = [2, 3, 4, 5, 6, 7]
export const TEST_WEEKS = [8, 9, 10, 11]
export const ALL_WEEKS = [...TRAIN_WEEKS, ...TEST_WEEKS]

export interface CaseStudy { week: number; name: string; position: string; actual: number; commandCenter: number; sleeper: number }

export interface Results {
  meta: { season: number; league: string; teams: number; snapshotAt?: string; trainWeeks: number[]; testWeeks: number[]; excludedWeeks: string; commit: string; sourceLabels: Record<string, string> }
  tuning: { shipping: ProjectionTuning; tuned: ProjectionTuning; tried: number; grid: typeof TUNING_GRID & typeof DEFENSE_GRID; result: Omit<TuningResult, 'best' | 'tried'> }
  /** Per position, which source the hybrid uses, chosen on training weeks (league scoring). */
  hybrid: Partial<Record<Position, SourceID>>
  /** Held-out weeks: every source, both scorings. */
  test: {
    ranking: Record<'ppr' | 'league', Partial<Record<SourceID, Objective>>>
    defense: Partial<Record<SourceID, Objective>>
    accuracy: Record<'ppr' | 'league', AccuracyBlock>
    closeCalls: { pairs: number; results: CloseCallResult[] }
    lineups: LineupSummary[]
    waivers: WaiverResult[]
    /** Each change switched back to shipping, one at a time, on held-out weeks (league scoring). */
    ablation: { change: string; skill: Objective; defense: Objective; lineupGain: number }[]
  }
  /** The shipping engine over the whole sample, against every outside source. */
  season: {
    accuracy: Record<'ppr' | 'league', Record<'rostered' | 'relevant', AccuracyBlock>>
    weeks: WeekRow[]
    closeCalls: { pairs: number; results: CloseCallResult[]; versus: Record<string, { wins: number; losses: number; pValue: number }> }
    lineups: LineupSummary[]
    waivers: WaiverResult[]
  }
  calibration: { ratios: Record<string, number>; firstDowns: { sleeperActual: number[]; nflverse: number[]; sleeperProjected: number[]; playerWeeks: number } }
  noHistory: { examples: { week: number; name: string; position: string; shipping: number; tuned: number; sleeper: number; actual: number }[] }
  cases: { wins: CaseStudy[]; misses: CaseStudy[] }
  /** Where each platform's points go wrong in this league's settings. */
  customScoring: CustomScoring
}

export interface SettingRow { key: string; rate: number; sleeper: number; espn?: number; actual: number }
export interface CustomScoring {
  /** Weeks 2–11, skill players who played and whom Sleeper projected 3+. Points per player-week. */
  playerWeeks: number
  settings: SettingRow[]
  totals: { sleeper: number; espn: number; actual: number }
  /** League-paid keys ESPN has no projection for, and what they're worth per player-week in actual points. */
  espnUnmapped: { keys: string[]; actualPoints: number }
  /** The same rescoring under standard PPR: the control. */
  pprControl: { sleeper: Objective; sleeperCalibrated: Objective; espn: Objective }
  /** The same rescoring under this league's settings, held-out weeks. */
  leagueTest: { sleeper: Objective; sleeperCalibrated: Objective; espn: Objective }
  /** Players to compare by hand against what the Sleeper app showed, week 11. */
  spotCheck: { name: string; position: string; week: number; sleeperPPR: number; sleeperLeague: number; sleeperCalibrated: number; espnLeague?: number; actual: number }[]
}

const round = (v: number, d = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v)
/** Rounds every number so the JSON diff stays readable and stable. */
function tidy<T>(v: T): T { return JSON.parse(JSON.stringify(v, (_, x) => (typeof x === 'number' ? round(x) : x))) }

export function runBacktest(snap: Snapshot, commit: string): Results {
  const { data } = snap
  const ppr: Scoring = { id: 'ppr', label: 'Standard PPR', settings: SLEEPER_PPR }
  const leagueScoring: Scoring = { id: 'league', label: `${data.league.name ?? 'League'} scoring`, settings: data.league.scoringSettings ?? {} }
  // ESPN's projected stats, scored exactly like every other source. Skill
  // positions only: ESPN's kicker and D/ST stat ids aren't mapped.
  const espnIn = (scoring: Scoring): ESPNPoints => new Map([...snap.espn].map(([w, m]) => [w, new Map([...m]
    .filter(([, r]) => ['QB', 'RB', 'WR', 'TE'].includes(r.position ?? ''))
    .map(([id, r]) => [id, espnPoints(r.stats, scoring.settings)]))]))
  const bts = { ppr: new Backtest(data, ppr, espnIn(ppr)), league: new Backtest(data, leagueScoring, espnIn(leagueScoring)) }

  // 1. Tune on training weeks only, then freeze.
  const tuning = tune([bts.ppr, bts.league], TRAIN_WEEKS)
  for (const bt of Object.values(bts)) {
    bt.tuning = tuning.best
    bt.calibrate(TRAIN_WEEKS)
    bt.hybridChoice = chooseHybrid(bt, TRAIN_WEEKS)
  }

  // 2. Held-out weeks.
  const outside = (_: 'ppr' | 'league'): SourceID[] => ['sleeper', 'sleeperCalibrated', 'espn', 'seasonAverage', 'lastWeek']
  const testSources = (id: 'ppr' | 'league'): SourceID[] => ['hybrid', 'commandCenterTuned', 'commandCenter', ...outside(id)]
  const ranking = (bt: Backtest, positions?: Parameters<typeof decisionPool>[2]) => {
    const pool = decisionPool(bt, TEST_WEEKS, positions)
    const sources = testSources(bt.scoring.id).filter((s) => s !== 'espn' || bt.espn)
    return Object.fromEntries(sources.map((s) => [s, objective(pool, (r) => bt.sources[s].project(r.id, r.week))]))
  }
  const testAccuracy = (key: 'ppr' | 'league') => {
    const bt = bts[key]
    const pws = collectPlayerWeeks(bt, TEST_WEEKS, testSources(key))
    return accuracy(`${bt.scoring.label}, weeks ${TEST_WEEKS[0]}–${TEST_WEEKS.at(-1)}`, pws.filter((p) => inPool(p, 'rostered', bt)), testSources(key))
  }
  const leagueTestSources: SourceID[] = ['hybrid', 'commandCenterTuned', 'commandCenter', 'sleeper', 'sleeperCalibrated', 'espn', 'seasonAverage', 'lastWeek']
  const testPws = collectPlayerWeeks(bts.league, TEST_WEEKS, leagueTestSources).filter((p) => p.rostered)
  const testClose = closeCalls(testPws, leagueTestSources)

  // 3. The shipping engine over the whole sample.
  const seasonAccuracy = (key: 'ppr' | 'league') => {
    const bt = bts[key]
    const sources: SourceID[] = ['commandCenter', ...outside(key).filter((s) => s !== 'sleeperCalibrated')]
    const pws = collectPlayerWeeks(bt, ALL_WEEKS, sources)
    return {
      rostered: accuracy(`${bt.scoring.label}, rostered`, pws.filter((p) => inPool(p, 'rostered', bt)), sources),
      relevant: accuracy(`${bt.scoring.label}, projected 3+`, pws.filter((p) => inPool(p, 'relevant', bt)), sources),
    }
  }
  const seasonSources: SourceID[] = ['commandCenter', 'sleeper', 'espn', 'seasonAverage', 'lastWeek']
  const pprSeason = collectPlayerWeeks(bts.ppr, ALL_WEEKS, ['commandCenter', 'sleeper', 'espn', 'seasonAverage', 'lastWeek'])
  const seasonPws = collectPlayerWeeks(bts.league, ALL_WEEKS, seasonSources).filter((p) => p.rostered)
  const seasonClose = closeCalls(seasonPws, seasonSources)

  // 4. Calibration and the first-down check.
  const firstDowns = firstDownCheck(snap, ALL_WEEKS)

  // 5. Examples: the no-history prior, and the biggest held-out wins and misses.
  const noHistory: Results['noHistory']['examples'] = []
  for (const week of TEST_WEEKS) {
    for (const r of decisionPool(bts.league, [week])) {
      const inputs = bts.league.inputs(r.id, week)
      if (!inputs || inputs.thisSeasonGames > 0 || inputs.lastSeasonPointsPerGame !== undefined) continue
      const shipping = projectCommandCenter(inputs, 'xfp', DEFAULT_TUNING).weekly
      const tuned = projectCommandCenter(inputs, 'xfp', tuning.best).weekly
      if (shipping === undefined || tuned === undefined || shipping - r.sleeper < 8) continue
      noHistory.push({ week, name: nameOf(snap, r.id), position: r.position, shipping, tuned, sleeper: r.sleeper, actual: r.actual })
    }
  }
  noHistory.sort((a, b) => (b.shipping - b.sleeper) - (a.shipping - a.sleeper))

  const cases = testPws.map((p): CaseStudy => ({
    week: p.week, name: nameOf(snap, p.id), position: p.position, actual: p.actual,
    commandCenter: p.projected.commandCenterTuned!, sleeper: p.projected.sleeper!,
  }))
  const edge = (c: CaseStudy) => Math.abs(c.sleeper - c.actual) - Math.abs(c.commandCenter - c.actual)
  cases.sort((a, b) => edge(b) - edge(a))

  return tidy({
    meta: {
      season: data.season, league: data.league.name ?? 'League', teams: data.league.totalRosters ?? 0,
      snapshotAt: (snap.manifest as { updatedAt?: string } | undefined)?.updatedAt?.slice(0, 10),
      trainWeeks: TRAIN_WEEKS, testWeeks: TEST_WEEKS,
      excludedWeeks: 'Week 1 (no in-season history for the naive baselines) and week 12 (only partly played when snapshotted).',
      commit, sourceLabels: { ...SOURCE_LABEL, setLineup: 'Lineup the manager set', hindsight: 'Perfect hindsight' },
    },
    tuning: { shipping: DEFAULT_TUNING, tuned: tuning.best, tried: tuning.tried, grid: { ...TUNING_GRID, ...DEFENSE_GRID }, result: { train: tuning.train, trainDefense: tuning.trainDefense, passes: tuning.passes } },
    hybrid: bts.league.hybridChoice,
    test: {
      ranking: { ppr: ranking(bts.ppr), league: ranking(bts.league) },
      defense: ranking(bts.league, ['DEF']),
      accuracy: { ppr: testAccuracy('ppr'), league: testAccuracy('league') },
      closeCalls: { pairs: testClose.pairs, results: testClose.results },
      // ESPN has no kicker or defense projections mapped, so it can't fill a full lineup.
      lineups: summariseLineups(simulateLineups(bts.league, TEST_WEEKS, noESPN(leagueTestSources)), noESPN(leagueTestSources)),
      waivers: waiverPicks(bts.league, TEST_WEEKS, leagueTestSources).results,
      ablation: ablation(bts.league, tuning.best),
    },
    season: {
      accuracy: { ppr: seasonAccuracy('ppr'), league: seasonAccuracy('league') },
      weeks: weekByWeek(pprSeason.filter((p) => p.rostered), ['commandCenter', 'sleeper', 'espn', 'seasonAverage', 'lastWeek']),
      closeCalls: { pairs: seasonClose.pairs, results: seasonClose.results, versus: Object.fromEntries(Object.entries(seasonClose.versus).map(([k, v]) => [k, { wins: v!.wins, losses: v!.losses, pValue: v!.pValue }])) },
      lineups: summariseLineups(simulateLineups(bts.league, ALL_WEEKS, noESPN(seasonSources)), noESPN(seasonSources)),
      waivers: waiverPicks(bts.league, ALL_WEEKS, seasonSources).results,
    },
    calibration: { ratios: Object.fromEntries(Object.entries(bts.league.calibration).filter(([, v]) => Math.abs(v - 1) >= 0.15)), firstDowns },
    noHistory: { examples: noHistory.slice(0, 8) },
    cases: { wins: cases.slice(0, 6), misses: cases.slice(-6).reverse() },
    customScoring: customScoring(snap, bts),
  })
}

/** What each change is worth: the tuned settings with one change switched back to shipping. */
function ablation(bt: Backtest, tuned: ProjectionTuning): Results['test']['ablation'] {
  const variants: [string, ProjectionTuning][] = [
    ['All tuned settings', tuned],
    ['Without betting lines', { ...tuned, teamTotalWeight: DEFAULT_TUNING.teamTotalWeight, defenseVegasWeight: DEFAULT_TUNING.defenseVegasWeight }],
    ['Without the smaller no-history prior', { ...tuned, replacementPriorScale: DEFAULT_TUNING.replacementPriorScale }],
    ['Without last season as a prior', { ...tuned, inSeasonLastSeasonPrior: DEFAULT_TUNING.inSeasonLastSeasonPrior }],
    ['Without the defense prior', { ...tuned, positionMeanPrior: DEFAULT_TUNING.positionMeanPrior }],
    ['Without the injury report', { ...tuned, availability: DEFAULT_TUNING.availability }],
    ['Without the expected-points blend', { ...tuned, xfpBlend: DEFAULT_TUNING.xfpBlend }],
    ['Also dropping the usage factor', { ...tuned, usageFactor: false }],
    ['Also a separate QB regression (20 games)', { ...tuned, qbRegressionGames: 20 }],
    ['Shipping settings', DEFAULT_TUNING],
  ]
  const skill = decisionPool(bt, TEST_WEEKS)
  const defense = decisionPool(bt, TEST_WEEKS, ['DEF'])
  const saved = bt.tuning
  const out = variants.map(([change, t]) => {
    bt.tuning = t
    const lineup = summariseLineups(simulateLineups(bt, TEST_WEEKS, ['commandCenterTuned']), ['commandCenterTuned'])
    return {
      change,
      skill: objective(skill, (r) => bt.commandCenter(r.id, r.week, t)),
      defense: objective(defense, (r) => bt.commandCenter(r.id, r.week, t)),
      lineupGain: lineup.find((x) => x.source === 'commandCenterTuned')!.gainPerWeek,
    }
  })
  bt.tuning = saved
  return out
}

/**
 * Setting by setting, what Sleeper and ESPN projected against what players
 * recorded, in this league's scoring. No tuning is involved, so every week
 * counts. Then the rescoring's control (standard PPR) and its held-out test.
 */
function customScoring(snap: Snapshot, bts: { ppr: Backtest; league: Backtest }): CustomScoring {
  const { data } = snap
  const settings = bts.league.scoring.settings
  const keys = Object.keys(settings).filter((k) => settings[k])
  const sl: Record<string, number> = {}, es: Record<string, number> = {}, ac: Record<string, number> = {}
  let n = 0
  for (const week of ALL_WEEKS) {
    for (const [id, proj] of data.projections.get(week) ?? []) {
      const p = data.players.players[id]
      const position = p ? playerPosition(p) : undefined
      const line = data.stats.get(week)?.get(id)
      const espn = snap.espn.get(week)?.get(id)
      if (!position || !['QB', 'RB', 'WR', 'TE'].includes(position) || !line || !played(line) || !espn) continue
      if (scoreSleeperStats(proj.stats, SLEEPER_PPR).points < 3) continue
      n++
      const espnStats = espnToSleeperStats(espn.stats)
      for (const k of keys) {
        sl[k] = (sl[k] ?? 0) + (proj.stats[k] ?? 0) * settings[k]!
        es[k] = (es[k] ?? 0) + (espnStats[k] ?? 0) * settings[k]!
        ac[k] = (ac[k] ?? 0) + (line.stats[k] ?? 0) * settings[k]!
      }
    }
  }
  const per = (v: number | undefined) => (v ?? 0) / Math.max(1, n)
  const unmapped = new Set(espnUnmappedKeys(settings))
  const rows: SettingRow[] = keys
    .map((key) => ({ key, rate: settings[key]!, sleeper: per(sl[key]), espn: unmapped.has(key) ? undefined : per(es[key]), actual: per(ac[key]) }))
    .filter((r) => Math.abs(r.sleeper) + Math.abs(r.espn ?? 0) + Math.abs(r.actual) >= 0.05)
    .sort((a, b) => Math.abs(b.sleeper - b.actual) - Math.abs(a.sleeper - a.actual))
  const sum = (f: (r: SettingRow) => number) => rows.reduce((s, r) => s + f(r), 0)

  const pool = (bt: Backtest, weeks: number[]) => decisionPool(bt, weeks)
  const trio = (bt: Backtest, weeks: number[]) => {
    const rowsP = pool(bt, weeks)
    const o = (s: SourceID) => objective(rowsP, (r) => bt.sources[s].project(r.id, r.week))
    return { sleeper: o('sleeper'), sleeperCalibrated: o('sleeperCalibrated'), espn: o('espn') }
  }

  // Hand check: the most-rostered players of the last full week.
  const week = TEST_WEEKS.at(-1)!
  const rostered = new Map<string, number>()
  for (const m of data.matchups.get(week) ?? []) for (const id of m.starters ?? []) rostered.set(id, 1)
  const spotCheck = [...rostered.keys()].flatMap((id) => {
    const p = data.players.players[id]
    const position = p ? playerPosition(p) : undefined
    const proj = data.projections.get(week)?.get(id)
    const actual = bts.league.actual(id, week)
    if (!p || !position || !['QB', 'RB', 'WR', 'TE'].includes(position) || !proj || actual === undefined) return []
    return [{
      name: p.name, position, week,
      sleeperPPR: scoreSleeperStats(proj.stats, SLEEPER_PPR).points,
      sleeperLeague: bts.league.sources.sleeper.project(id, week)!,
      sleeperCalibrated: bts.league.sources.sleeperCalibrated.project(id, week)!,
      espnLeague: bts.league.sources.espn.project(id, week),
      actual,
    }]
  }).sort((a, b) => b.sleeperLeague - a.sleeperLeague).slice(0, 8)

  return {
    playerWeeks: n,
    settings: rows.slice(0, 12),
    totals: { sleeper: sum((r) => r.sleeper), espn: sum((r) => r.espn ?? 0), actual: sum((r) => r.actual) },
    espnUnmapped: { keys: [...unmapped].filter((k) => rows.some((r) => r.key === k)), actualPoints: sum((r) => (unmapped.has(r.key) ? r.actual : 0)) },
    pprControl: trio(bts.ppr, TEST_WEEKS),
    leagueTest: trio(bts.league, TEST_WEEKS),
    spotCheck,
  }
}

const nameOf = (snap: Snapshot, id: string) => snap.data.players.players[id]?.name ?? id

/** Sleeper's projected and actual first downs against nflverse's play-by-play counts. */
function firstDownCheck(snap: Snapshot, weeks: number[]) {
  const raw = snap.data.weeklyJSON[snap.data.season] as { fields: string[]; players: Record<string, (number | string | null)[][]> }
  const f = (k: string) => raw.fields.indexOf(k)
  const keys = ['pass_fd', 'rush_fd', 'rec_fd'] as const
  const sleeperActual = [0, 0, 0], nflverse = [0, 0, 0], sleeperProjected = [0, 0, 0]
  let playerWeeks = 0
  const bySleeper = new Map(Object.entries(snap.data.crosswalk.players).flatMap(([sid, e]) => (e.gsisId ? [[sid, e.gsisId] as const] : [])))
  for (const week of weeks) {
    for (const [id, line] of snap.data.stats.get(week) ?? []) {
      const gsis = bySleeper.get(id)
      const row = gsis ? raw.players[gsis]?.find((r) => r[f('week')] === week) : undefined
      const proj = snap.data.projections.get(week)?.get(id)
      const p = snap.data.players.players[id]
      if (!row || !proj || !(line.stats.gp! > 0) || !p || playerPosition(p) === 'DEF') continue
      playerWeeks++
      keys.forEach((k, i) => {
        sleeperActual[i]! += line.stats[k] ?? 0
        nflverse[i]! += Number(row[f(k)] ?? 0)
        sleeperProjected[i]! += proj.stats[k] ?? 0
      })
    }
  }
  return { sleeperActual, nflverse, sleeperProjected, playerWeeks }
}

