/**
 * Parity with FCCore `RobustPaceTests` and the robust-pace half of
 * `CommandCenterProjectionTests`: the same fixture, the same pinned numbers.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LEGACY_TUNING, projectCommandCenter as projectWith, type PriorSource, type CommandCenterInputs } from '../CommandCenterProjection'

// These pin the formula's mechanics with the settings they were written for;
// the shipping settings have their own tests (shippingProjection.spec.ts).
const projectCommandCenter = (i: CommandCenterInputs, p?: PriorSource) => projectWith(i, p, LEGACY_TUNING)
import { outlierBadge, outlierNote, robustPace } from '../RobustPace'
import { roundHalfUp } from '../rounding'

interface FixturePlayer {
  name: string
  weeks: { week: number; points: number; xfp: number }[]
  expected: {
    rawMean: number; median: number; band: [number, number]; robustMean: number
    topGameShare: number; outlier: boolean; clipped: { week: number; raw: number; counted: number }[]
  }
}
const fixture: { players: FixturePlayer[] } = JSON.parse(readFileSync(
  resolve(__dirname, '../../../apple/Packages/FCCore/Tests/FCCoreTests/Fixtures/robust-pace/week11-2026.json'), 'utf8'))

const pace = (points: number[]) => robustPace(points.map((p, i) => ({ week: i + 1, points: p })))!

describe('robustPace', () => {
  it('matches every fixture player', () => {
    for (const player of fixture.players) {
      const p = robustPace(player.weeks)!
      const e = player.expected
      expect(p.rawMean, player.name).toBeCloseTo(e.rawMean, 6)
      expect(p.median).toBeCloseTo(e.median, 9)
      expect(p.band[0]).toBeCloseTo(e.band[0], 9)
      expect(p.band[1]).toBeCloseTo(e.band[1], 9)
      expect(p.robustMean, player.name).toBeCloseTo(e.robustMean, 6)
      expect(p.topGameShare!).toBeCloseTo(e.topGameShare, 6)
      expect(p.outlier, player.name).toBe(e.outlier)
      expect(p.clippedWeeks.map((c) => c.week)).toEqual(e.clipped.map((c) => c.week))
      p.clippedWeeks.forEach((c, i) => expect(c.counted).toBeCloseTo(e.clipped[i]!.counted, 9))
    }
  })

  it('pins Douglas', () => {
    const p = robustPace(fixture.players.find((x) => x.name === 'Caleb Douglas')!.weeks)!
    expect(roundHalfUp(p.robustMean, 2)).toBe(11.63)
    expect(roundHalfUp(p.topGameShare!, 3)).toBe(0.409)
    expect(p.clippedWeeks[0]).toMatchObject({ week: 7, counted: 22.1 })
    expect(outlierBadge(p)).toBe('1 game = 41% of points')
    expect(outlierNote(p)).toBe('One game is 41% of his points (Week 7: 33.0) — projection caps it')
  })

  it('pins Odunze', () => {
    const p = robustPace(fixture.players.find((x) => x.name === 'Rome Odunze')!.weeks)!
    expect(roundHalfUp(p.robustMean, 2)).toBe(8.9)
    expect(p.clippedWeeks[0]!.counted).toBeCloseTo(-1.7, 9)
    expect(p.outlier).toBe(false)
    expect(outlierBadge(p)).toBeUndefined()
  })

  it('handles the edge cases the Swift tests pin', () => {
    const a = pace([10, 10, 40])
    expect(a.band).toEqual([0, 20])
    expect(a.robustMean).toBeCloseTo(40 / 3, 9)
    expect(a.outlier).toBe(true)
    const b = pace([4, 40])
    expect(b.robustMean).toBe(b.rawMean)
    expect(b.clippedWeeks).toEqual([])
    expect(robustPace([])).toBeUndefined()
    expect(pace([12, 12, 12, 12]).outlier).toBe(false)
    const neg = pace([-5, -4, -30])
    expect(neg.band).toEqual([-15, 5])
    expect(neg.clippedWeeks.map((c) => c.counted)).toEqual([-15])
    expect(neg.topGameShare).toBeUndefined()
    expect(pace([20, 18, 55, -3, 22]).clippedWeeks.map((c) => c.counted)).toEqual([40, 0])
    expect(pace([0, 0, 0]).topGameShare).toBeUndefined()
  })
})

describe('Command Center projection with the robust pace and xFP prior', () => {
  const robustInputs = (weeks: number[], o: { replacement?: number; seasonX?: number; xWeeks?: number; scale?: number; last?: number } = {}): CommandCenterInputs => {
    const p = pace(weeks)
    return {
      position: 'WR', thisSeasonPointsPerGame: p.robustMean, thisSeasonGames: weeks.length,
      thisSeasonRawPointsPerGame: p.rawMean, thisSeasonPace: p,
      lastSeasonPointsPerGame: o.last, replacementLine: 'replacement' in o ? o.replacement : 14.2,
      expectedPointsRecent: o.seasonX, expectedPointsSeason: o.seasonX, expectedPointsWeeks: o.xWeeks ?? 0, leagueScale: o.scale,
    }
  }

  it('an outlier week lowers pace against the raw mean', () => {
    const weeks = [15.4, 3.9, 33.0, 6.3, 11.0, 11.1]
    const robust = projectCommandCenter(robustInputs(weeks), 'replacement')
    const rawMean = weeks.reduce((s, v) => s + v, 0) / weeks.length
    const raw = projectCommandCenter({ position: 'WR', thisSeasonPointsPerGame: rawMean, thisSeasonGames: 6, replacementLine: 14.2 }, 'replacement')
    expect(raw.pace! - robust.pace!).toBeCloseTo(0.6 * (rawMean - 69.8 / 6), 2)
  })

  it('uses the xFP prior only with no last season, 3+ weeks and a scale', () => {
    const weeks = [10, 10, 10, 10, 10, 10]
    const xfp = projectCommandCenter(robustInputs(weeks, { seasonX: 9.1, xWeeks: 6, scale: 1.05 }))
    expect(xfp.pace!).toBeCloseTo(0.6 * 10 + 0.4 * 9.555, 2)
    expect(xfp.factors[0]!.detail).toContain('toward 9.6 (his expected points, 9.1 × league scale 1.05)')
    expect(projectCommandCenter(robustInputs(weeks, { seasonX: 9.1, xWeeks: 2, scale: 1.05 })).pace!).toBeCloseTo(0.6 * 10 + 0.4 * 14.2, 2)
    expect(projectCommandCenter(robustInputs(weeks, { seasonX: 9.1, xWeeks: 6 })).pace!).toBeCloseTo(0.6 * 10 + 0.4 * 14.2, 2)
    expect(projectCommandCenter(robustInputs(weeks, { seasonX: 9.1, xWeeks: 6, scale: 1.05 }), 'replacement').pace!).toBeCloseTo(0.6 * 10 + 0.4 * 14.2, 2)
    expect(projectCommandCenter(robustInputs(weeks, { seasonX: 9.1, xWeeks: 6, scale: 1.05, last: 12 })).pace!).toBeCloseTo(0.6 * 10 + 0.4 * 12, 2)
  })

  it('states the cap in the detail and notes', () => {
    const p = projectCommandCenter(robustInputs([15.4, 3.9, 33.0, 6.3, 11.0, 11.1]), 'replacement')
    expect(p.factors[0]!.detail).toBe(
      '13.5 this season over 6 games (11.6 after capping 1 outlier week at 22.1), regressed 40% toward 14.2 (the replacement line)')
    expect(p.notes).toEqual(['One game is 41% of his points (Week 3: 33.0) — projection caps it'])
    const plain = projectCommandCenter(robustInputs([10, 11, 12]), 'replacement')
    expect(plain.factors[0]!.detail).not.toContain('capping')
    expect(plain.notes).toEqual([])
  })
})
