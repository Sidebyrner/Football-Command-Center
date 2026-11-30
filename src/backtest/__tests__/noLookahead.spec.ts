/**
 * The backtest's core promise: week N's projection cannot see week N or
 * later. Runs against the committed snapshot; skips if it isn't present.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_TUNING } from '@core/CommandCenterProjection'
import type { SleeperWeekStat } from '@data/insightsModels'
import { rowsBeforeWeek, type SeasonData } from '../asOfWeek'
import { collectPlayerWeeks } from '../evaluate'
import { loadSnapshot } from '../snapshot'
import { Backtest, SLEEPER_PPR, type SourceID } from '../sources'

const root = join(__dirname, '../../../backtest-data')
const hasSnapshot = existsSync(join(root, '2026/league/league.json'))

describe('rowsBeforeWeek', () => {
  it('keeps only rows from earlier weeks and trims the meta', () => {
    const json = { fields: ['week', 'pts'], players: { a: [[1, 5], [2, 7], [3, 9]], b: [[3, 1]] }, _meta: { weeks: [1, 2, 3] } }
    const cut = rowsBeforeWeek(json, 3)
    expect(cut.players).toEqual({ a: [[1, 5], [2, 7]] })
    expect(cut._meta?.weeks).toEqual([1, 2])
    expect(json.players.a).toHaveLength(3) // the input is untouched
  })
})

/** Scales every number in rows at or after `week`, so any leak changes the answer. */
function corruptRows(json: unknown, week: number): unknown {
  const o = json as { fields: string[]; players: Record<string, unknown[][]> }
  const w = o.fields.indexOf('week')
  const players = Object.fromEntries(Object.entries(o.players).map(([id, rows]) => [id,
    rows.map((r) => ((r[w] as number) >= week ? r.map((v, i) => (i !== w && typeof v === 'number' ? v * 7 + 3 : v)) : r))]))
  return { ...o, players }
}

function corrupt(data: SeasonData, week: number): SeasonData {
  const stats = new Map([...data.stats].map(([w, byID]) => [w, w < week ? byID : new Map([...byID].map(([id, line]) => [id, {
    ...line, stats: Object.fromEntries(Object.entries(line.stats).map(([k, v]) => [k, k === 'gp' ? v : v * 7 + 3])),
  } as SleeperWeekStat]))]))
  return {
    ...data,
    stats,
    weeklyJSON: { ...data.weeklyJSON, [data.season]: corruptRows(data.weeklyJSON[data.season], week) },
    usageJSON: data.usageJSON ? corruptRows(data.usageJSON, week) : undefined,
  }
}

describe.skipIf(!hasSnapshot)('no lookahead against the snapshot', () => {
  const snap = hasSnapshot ? loadSnapshot(root, { repoRoot: join(__dirname, '../../..') }) : undefined
  const tuned = { ...DEFAULT_TUNING, replacementPriorScale: 0.5, xfpBlend: 0.25, teamTotalWeight: 0.5, defenseVegasWeight: 1, positionMeanPrior: true, defenseMatchup: true, inSeasonLastSeasonPrior: true, qbRegressionGames: 12, usageFactor: false, availability: { Out: 0, Doubtful: 0.5, Questionable: 0.9 } }

  for (const week of [2, 5, 9]) {
    it(`week ${week} projections ignore week ${week} and later`, () => {
      const scoring = { id: 'league' as const, label: 'League', settings: snap!.data.league.scoringSettings! }
      const clean = new Backtest(snap!.data, scoring)
      const dirty = new Backtest(corrupt(snap!.data, week), scoring)
      const ids = [...snap!.data.projections.get(week)!.keys()].slice(0, 400)
      let compared = 0
      for (const id of ids) {
        expect(dirty.commandCenter(id, week), id).toBe(clean.commandCenter(id, week))
        expect(dirty.commandCenter(id, week, tuned), id).toBe(clean.commandCenter(id, week, tuned))
        expect(dirty.sources.seasonAverage.project(id, week)).toBe(clean.sources.seasonAverage.project(id, week))
        if (clean.commandCenter(id, week) !== undefined) compared++
      }
      expect(compared).toBeGreaterThan(100)
      // And the corruption is real: the week itself does change.
      const someone = ids.find((id) => clean.actual(id, week) !== undefined)!
      expect(dirty.actual(someone, week)).not.toBe(clean.actual(someone, week))
    })
  }

  it('scores every source on the same player-weeks', () => {
    const bt = new Backtest(snap!.data, { id: 'ppr', label: 'PPR', settings: SLEEPER_PPR })
    const sources: SourceID[] = ['commandCenter', 'sleeper', 'seasonAverage', 'lastWeek']
    const pws = collectPlayerWeeks(bt, [4, 5], sources)
    expect(pws.length).toBeGreaterThan(200)
    for (const p of pws) for (const s of sources) expect(Number.isFinite(p.projected[s]), `${p.id} ${s}`).toBe(true)
  })
})
