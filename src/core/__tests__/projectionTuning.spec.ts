/**
 * The backtest's tuning options. `LEGACY_TUNING` (imported here as `DEFAULT_TUNING`) must reproduce the
 * formula before the 2026 tuning exactly; every option is inert until switched on.
 */
import { describe, expect, it } from 'vitest'
import { LEGACY_TUNING as DEFAULT_TUNING, DEFAULT_TUNING as SHIPPING_TUNING, projectCommandCenter, type CommandCenterInputs, type ProjectionTuning } from '../CommandCenterProjection'

const base: CommandCenterInputs = {
  position: 'WR', thisSeasonPointsPerGame: 12, thisSeasonGames: 4, replacementLine: 10,
  expectedPointsRecent: 12, expectedPointsSeason: 10, expectedPointsWeeks: 4, leagueScale: 1,
  priorSeasonPointsPerGame: 16, designation: 'Questionable',
  teamImpliedPoints: 27, opponentImpliedPoints: 17, averageImpliedPoints: 22,
  defenseMatchup: { allowed: 12, average: 8 }, positionAverage: 9,
}
const tuned = (o: Partial<ProjectionTuning>) => ({ ...DEFAULT_TUNING, ...o })
const weekly = (i: CommandCenterInputs, t: ProjectionTuning = DEFAULT_TUNING) => projectCommandCenter(i, 'xfp', t).weekly!

describe('projection tuning options', () => {
  it('defaults ignore every experimental input', () => {
    const plain: CommandCenterInputs = { ...base, priorSeasonPointsPerGame: undefined, designation: undefined, teamImpliedPoints: undefined, opponentImpliedPoints: undefined, averageImpliedPoints: undefined, defenseMatchup: undefined, positionAverage: undefined }
    expect(weekly(base)).toBe(weekly(plain))
    expect(projectCommandCenter(base, 'xfp', DEFAULT_TUNING).factors.map((f) => f.name)).toEqual(['Pace', 'Usage', 'Matchup'])
  })

  it('keeps last season as the prior in-season only when switched on', () => {
    // 4 games, 4 regression games: half this season, half the prior.
    const on = projectCommandCenter(base, 'xfp', tuned({ inSeasonLastSeasonPrior: true }))
    expect(on.pace).toBeCloseTo(0.5 * 12 + 0.5 * 16, 6)
    expect(on.factors[0]!.detail).toContain('(last season)')
    // An actual last-season line always wins over the in-season one.
    expect(projectCommandCenter({ ...base, lastSeasonPointsPerGame: 14 }, 'xfp', tuned({ inSeasonLastSeasonPrior: true })).pace).toBeCloseTo(13, 6)
  })

  it('applies the quarterback regression only to quarterbacks', () => {
    const t = tuned({ qbRegressionGames: 12, xfpPriorMinWeeks: 99 })
    expect(projectCommandCenter({ ...base, position: 'QB' }, 'xfp', t).pace).toBeCloseTo((4 / 16) * 12 + (12 / 16) * 10, 6)
    expect(projectCommandCenter(base, 'xfp', t).pace).toBeCloseTo(0.5 * 12 + 0.5 * 10, 6)
  })

  it('can drop the usage factor', () => {
    const off = projectCommandCenter(base, 'xfp', tuned({ usageFactor: false }))
    expect(off.factors.find((f) => f.name === 'Usage')).toBeUndefined()
    expect(weekly(base)).toBeGreaterThan(off.weekly!)
  })

  it('scales the replacement prior and the injury designation', () => {
    const rookie: CommandCenterInputs = { position: 'RB', thisSeasonGames: 0, replacementLine: 20, designation: 'Questionable' }
    expect(weekly(rookie, tuned({ replacementPriorScale: 0.2 }))).toBe(4)
    expect(weekly(rookie, tuned({ availability: { Out: 0, Doubtful: 0.5, Questionable: 0.9 } }))).toBe(18)
  })

  it('bounds the betting-line environment like the matchup', () => {
    // Team implied 27 vs 22: +22.7% at weight 1, inside ±25%.
    const env = projectCommandCenter(base, 'xfp', tuned({ teamTotalWeight: 1 })).factors.find((f) => f.name === 'Game environment')!
    expect(env.value).toBeCloseTo(1 + 5 / 22, 6)
    const big = projectCommandCenter({ ...base, teamImpliedPoints: 40 }, 'xfp', tuned({ teamTotalWeight: 1 })).factors.find((f) => f.name === 'Game environment')!
    expect(big.value).toBe(1.25)
    // A defense facing a low implied total is bumped up.
    const def: CommandCenterInputs = { position: 'DEF', thisSeasonPointsPerGame: 10, thisSeasonGames: 4, opponentImpliedPoints: 17, averageImpliedPoints: 22, positionAverage: 9 }
    expect(projectCommandCenter(def, 'xfp', tuned({ defenseVegasWeight: 1 })).factors.find((f) => f.name === 'Game environment')!.value).toBeCloseTo(1 + 5 / 22, 6)
    expect(projectCommandCenter(def, 'xfp', tuned({ positionMeanPrior: true })).pace).toBeCloseTo(0.5 * 10 + 0.5 * 9, 6)
  })
})
