/**
 * LOCKED. No lookahead: a view for week W (and so any model) cannot change
 * when every number from week W onward is corrupted. Modeled on
 * src/backtest/__tests__/noLookahead.spec.ts, against the nflverse path the
 * grader uses.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Backtest } from '../../src/backtest/sources'
import { actualsForWeek, HALF_PPR, nflverseSeasonData, RAW, viewsForWeek } from '../build_views'
import { project as baseline } from '../model.baseline'
import { project as model } from '../model'
import { corrupt } from '../leak_check'

const hasRaw = existsSync(join(RAW, '2024/weekly/2024.json'))
const SCORING = { id: 'ppr' as const, label: 'Half PPR', settings: HALF_PPR }
const INFO = { id: 'half', pointsPerReception: 0.5 }

describe.skipIf(!hasRaw)('no lookahead (nflverse path)', () => {
  const clean = hasRaw ? new Backtest(nflverseSeasonData(2024, HALF_PPR), SCORING) : undefined
  for (const week of [2, 4, 9, 15]) {
    it(`week ${week} views and projections ignore week ${week} and later`, () => {
      const dirty = new Backtest(corrupt(clean!.data, week), SCORING)
      const ids = Object.entries(actualsForWeek(clean!, week)).filter(([, a]) => a.eligible).map(([id]) => id)
      const a = viewsForWeek(clean!, week, ids)
      const b = viewsForWeek(dirty, week, ids)
      expect(a.length).toBeGreaterThan(200)
      expect(b).toEqual(a)
      for (let i = 0; i < a.length; i++) {
        expect(model(b[i]!, INFO)).toBe(model(a[i]!, INFO))
        expect(baseline(b[i]!, INFO)).toBe(baseline(a[i]!, INFO))
      }
      // The corruption is real: week W itself changes.
      const someone = ids.find((id) => clean!.actual(id, week) !== undefined)!
      expect(dirty.actual(someone, week)).not.toBe(clean!.actual(someone, week))
    })
  }
})
