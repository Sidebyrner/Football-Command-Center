/**
 * LOCKED. The grader's math on tiny fixtures: nulls never count as 0, MAE,
 * coverage, the after-a-big-game slice, Spearman, the bootstrap, the keep
 * rule and the model-source contract.
 */
import { describe, expect, it } from 'vitest'
import { checkModelSource, verdict } from '../grader'
import { bootstrapWinRate, metrics, type GradeRecord } from '../metrics'

const rec = (week: number, id: string, actual: number, pred: number | null, previous?: number, position: GradeRecord['position'] = 'WR'): GradeRecord =>
  ({ season: 2025, week, id, position, actual, pred, previous })

describe('metrics', () => {
  it('leaves nulls out of the error and counts them against coverage', () => {
    const m = metrics([rec(1, 'a', 10, 12), rec(1, 'b', 5, null), rec(1, 'c', 20, 14)])
    expect(m.eligible).toBe(3)
    expect(m.covered).toBe(2)
    expect(m.coverage).toBeCloseTo(2 / 3)
    expect(m.mae).toBeCloseTo((2 + 6) / 2)
    expect(m.bias).toBeCloseTo((2 - 6) / 2)
  })

  it('slices the week after a top-10% game at his position', () => {
    const rs: GradeRecord[] = []
    for (let i = 0; i < 20; i++) rs.push(rec(2, `p${i}`, i, i, i === 19 ? 40 : 5))
    for (let i = 0; i < 20; i++) rs.push(rec(1, `q${i}`, i === 0 ? 40 : 1, 1))
    const m = metrics(rs)
    // p19's previous game (40) clears the 90th percentile; nobody else's does.
    expect(m.afterBigGame.n).toBe(1)
    expect(m.afterBigGame.mae).toBe(0)
  })

  it('Spearman is 1 for a perfect within-week order', () => {
    const m = metrics([rec(1, 'a', 1, 10), rec(1, 'b', 2, 20), rec(1, 'c', 3, 30), rec(1, 'd', 4, 40)])
    expect(m.spearman).toBeCloseTo(1)
  })
})

describe('bootstrap', () => {
  it('is near 1 for a uniformly better model and deterministic', () => {
    const inc: GradeRecord[] = []
    const cand: GradeRecord[] = []
    for (let w = 1; w <= 18; w++) for (let i = 0; i < 10; i++) {
      inc.push(rec(w, `p${i}`, 10, 13))
      cand.push(rec(w, `p${i}`, 10, 12))
    }
    expect(bootstrapWinRate(cand, inc)).toBe(1)
    expect(bootstrapWinRate(cand, inc)).toBe(bootstrapWinRate(cand, inc))
    expect(bootstrapWinRate(inc, cand)).toBe(0)
  })
})

describe('keep rule', () => {
  const m = (mae: number, coverage = 1, spearman = 0.5) => ({ mae, coverage, spearman } as never)
  it('keeps a real gain', () => {
    expect(verdict({ dev: m(4.9), train: m(5) }, { dev: m(5), train: m(5) }, 0.95).keep).toBe(true)
  })
  it('discards small, noisy, coverage-losing or train-hurting changes', () => {
    expect(verdict({ dev: m(4.99), train: m(5) }, { dev: m(5), train: m(5) }, 0.95).keep).toBe(false)
    expect(verdict({ dev: m(4.9), train: m(5) }, { dev: m(5), train: m(5) }, 0.6).keep).toBe(false)
    expect(verdict({ dev: m(4.9, 0.99), train: m(5) }, { dev: m(5), train: m(5) }, 0.95).keep).toBe(false)
    expect(verdict({ dev: m(4.9), train: m(5.1) }, { dev: m(5), train: m(5) }, 0.95).keep).toBe(false)
    expect(verdict({ dev: m(4.9, 1, 0.4) , train: m(5) }, { dev: m(5), train: m(5) }, 0.95).keep).toBe(false)
  })
})

describe('model contract', () => {
  it('allows only type imports from ./view', () => {
    expect(checkModelSource("import type { PregameView, ScoringInfo } from './view'\nexport function project() { return 1 }")).toEqual([])
    expect(checkModelSource("import { readFileSync } from 'node:fs'")).not.toEqual([])
    expect(checkModelSource("import type { X } from '../src/core/foo'")).not.toEqual([])
    expect(checkModelSource('const x = require("fs")')).not.toEqual([])
    expect(checkModelSource('const x = process.env.X')).not.toEqual([])
    expect(checkModelSource('const x = Math.random()')).not.toEqual([])
    expect(checkModelSource('// process is mentioned in a comment\nconst y = 1')).toEqual([])
  })
})
