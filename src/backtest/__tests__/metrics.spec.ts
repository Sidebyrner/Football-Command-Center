import { describe, expect, it } from 'vitest'
import { bias, bootstrap, mae, ranks, rmse, signTest, spearman, topNHitRate } from '../metrics'

const pairs = [
  { projected: 10, actual: 12 },
  { projected: 8, actual: 5 },
  { projected: 15, actual: 15 },
  { projected: 4, actual: 8 },
]

describe('backtest metrics', () => {
  it('computes MAE, RMSE and bias by hand', () => {
    expect(mae(pairs)).toBe((2 + 3 + 0 + 4) / 4)
    expect(rmse(pairs)).toBeCloseTo(Math.sqrt((4 + 9 + 0 + 16) / 4), 12)
    expect(bias(pairs)).toBe((-2 + 3 + 0 - 4) / 4)
  })

  it('ranks ties by their mean rank', () => {
    expect(ranks([3, 1, 3, 2])).toEqual([3.5, 1, 3.5, 2])
  })

  it('Spearman is 1 for the same order, -1 for reversed, NaN when too small', () => {
    expect(spearman([{ projected: 1, actual: 10 }, { projected: 2, actual: 20 }, { projected: 3, actual: 25 }])).toBeCloseTo(1, 12)
    expect(spearman([{ projected: 1, actual: 30 }, { projected: 2, actual: 20 }, { projected: 3, actual: 10 }])).toBeCloseTo(-1, 12)
    // projected order 15,10,8,4 → actual 15,12,5,8: one swap at the bottom → rho 0.8
    expect(spearman(pairs)).toBeCloseTo(0.8, 12)
    expect(spearman(pairs.slice(0, 2))).toBeNaN()
  })

  it('top-N hit rate counts overlap of the projected and actual top N', () => {
    expect(topNHitRate(pairs, 2)).toBe(1) // projected top 2: 15, 10 → actual top 2: 15, 12
    expect(topNHitRate(pairs, 3)).toBeCloseTo(2 / 3, 12) // projected 8 (actual 5) misses
  })

  it('sign test matches the exact binomial', () => {
    // 9 of 10: P(X ≤ 1) = 11/1024, two-sided 22/1024
    expect(signTest(9, 1).pValue).toBeCloseTo(22 / 1024, 9)
    expect(signTest(5, 5).pValue).toBe(1)
    expect(signTest(0, 0).pValue).toBe(1)
    expect(signTest(600, 400).pValue).toBeLessThan(1e-9)
  })

  it('bootstrap is seeded and brackets the estimate', () => {
    const clusters = [[1, 2], [3, 4], [5], [2, 2, 2]]
    const meanOf = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length
    const a = bootstrap(clusters, meanOf)
    const b = bootstrap(clusters, meanOf)
    expect(a).toEqual(b)
    expect(a.low).toBeLessThanOrEqual(a.estimate)
    expect(a.high).toBeGreaterThanOrEqual(a.estimate)
  })
})
