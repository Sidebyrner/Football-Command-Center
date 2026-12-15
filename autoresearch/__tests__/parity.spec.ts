/**
 * LOCKED. Two promises:
 *  1. `model.baseline.ts` gives the app's numbers. On the recorded Sleeper
 *     snapshots (backtest-data/2025, 2026), views are built through the same
 *     `viewsForWeek` the grader uses, and the baseline must equal
 *     `Backtest.commandCenter(…, DEFAULT_TUNING)` — the shipping projector —
 *     for every QB/RB/WR/TE player-week, in half PPR and the league's scoring.
 *  2. The nflverse → Sleeper stat mapper scores like Sleeper's own lines.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_TUNING } from '@core/CommandCenterProjection'
import { scoreSleeperStats } from '@core/SleeperStatScoring'
import { played } from '@data/insightsModels'
import { loadSnapshot } from '../../src/backtest/snapshot'
import { Backtest, type Scoring } from '../../src/backtest/sources'
import { HALF_PPR, isSkill, nflverseSeasonData, RAW, viewsForWeek } from '../build_views'
import { project } from '../model.baseline'

const repo = join(__dirname, '../..')
const root = join(repo, 'backtest-data')
const hasSnap = (s: number) => existsSync(join(root, `${s}/league/league.json`))
const hasRaw = existsSync(join(RAW, '2025/weekly/2025.json'))

for (const season of [2025, 2026]) {
  describe.skipIf(!hasSnap(season))(`baseline model = shipping projector, ${season} snapshot`, () => {
    const snap = hasSnap(season) ? loadSnapshot(root, { season, repoRoot: repo }) : undefined
    const scorings: Scoring[] = snap ? [
      { id: 'ppr', label: 'Half PPR', settings: HALF_PPR },
      { id: 'league', label: 'League', settings: snap.data.league.scoringSettings! },
    ] : []
    for (const scoring of scorings) {
      it(`every QB/RB/WR/TE player-week matches (${scoring.label})`, () => {
        const bt = new Backtest(snap!.data, scoring)
        let compared = 0
        const mismatches: string[] = []
        for (const week of snap!.weeks.filter((w) => w >= 1 && w <= 18)) {
          const ids = [...(snap!.data.projections.get(week)?.keys() ?? [])]
            .filter((id) => isSkill(bt.week(week).context.position(id)))
          for (const view of viewsForWeek(bt, week, ids)) {
            const app = bt.commandCenter(view.id, week, DEFAULT_TUNING)
            const ours = project(view, { id: scoring.id, pointsPerReception: scoring.settings.rec ?? 0 })
            compared++
            if ((app ?? null) !== ours) mismatches.push(`wk${week} ${view.id} ${view.name}: app ${app} model ${ours}`)
          }
        }
        expect(mismatches.slice(0, 20), `${mismatches.length} of ${compared} differ`).toEqual([])
        expect(compared).toBeGreaterThan(1000)
      })
    }
  })
}

describe.skipIf(!hasSnap(2025) || !hasRaw)('nflverse lines score like Sleeper lines (2025)', () => {
  it('half PPR within 0.1 pt on ≥ 98% of matched skill player-weeks', () => {
    const snap = loadSnapshot(root, { season: 2025, repoRoot: repo })
    const nfl = nflverseSeasonData(2025, HALF_PPR)
    const gsisBySleeper = new Map(Object.entries(snap.data.crosswalk.players).flatMap(([s, e]) => (e.gsisId ? [[s, e.gsisId] as const] : [])))
    let matched = 0
    let close = 0
    const worst: { d: number; s: string }[] = []
    for (const [week, lines] of snap.data.stats) {
      for (const [sid, line] of lines) {
        if (!played(line)) continue
        const gsis = gsisBySleeper.get(sid)
        const n = gsis ? nfl.stats.get(week)?.get(gsis) : undefined
        const pos = snap.data.players.players[sid]?.positionCode
        if (!n || !isSkill(pos)) continue
        const a = scoreSleeperStats(line.stats, HALF_PPR).points
        const b = scoreSleeperStats(n.stats, HALF_PPR).points
        matched++
        const d = Math.abs(a - b)
        if (d <= 0.1 + 1e-9) close++
        else worst.push({ d, s: `wk${week} ${sid} ${pos}: sleeper ${a} nflverse ${b}` })
      }
    }
    worst.sort((x, y) => y.d - x.d)
    console.log(`mapper: ${close}/${matched} within 0.1 (${((close / matched) * 100).toFixed(2)}%); worst: ${worst.slice(0, 5).map((w) => w.s).join(' | ')}`)
    expect(matched).toBeGreaterThan(4000)
    expect(close / matched).toBeGreaterThanOrEqual(0.98)
  })
})
