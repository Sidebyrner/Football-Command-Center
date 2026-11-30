import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { espnPoints, espnToSleeperStats } from '../espnStats'

/** ESPN's default PPR: like Sleeper's, but −2 per interception. */
const ESPN_PPR = { pass_yd: 0.04, pass_td: 4, pass_int: -2, pass_2pt: 2, rush_yd: 0.1, rush_td: 6, rush_2pt: 2, rec: 1, rec_yd: 0.1, rec_td: 6, rec_2pt: 2, fum_lost: -2 }

const file = join(__dirname, '../../../backtest-data/2026/espn/projections-w05.json')

describe('ESPN stat mapping', () => {
  it('translates ids and drops unknown ones', () => {
    expect(espnToSleeperStats({ '53': 4, '42': 41.4, '211': 11, '999': 3 })).toEqual({ rec: 4, rec_yd: 41.4, pass_fd: 11 })
  })

  it.skipIf(!existsSync(file))('rebuilds ESPN’s own PPR totals from the mapped stats', () => {
    const rows = JSON.parse(readFileSync(file, 'utf8')) as { position?: string; appliedTotal?: number; stats: Record<string, number> }[]
    const skill = rows.filter((r) => ['QB', 'RB', 'WR', 'TE'].includes(r.position ?? '') && r.appliedTotal !== undefined)
    expect(skill.length).toBeGreaterThan(300)
    const residuals = skill.map((r) => r.appliedTotal! - espnPoints(r.stats, ESPN_PPR))
    const mean = residuals.reduce((s, v) => s + v, 0) / residuals.length
    expect(Math.abs(mean)).toBeLessThan(0.05)
    expect(Math.max(...residuals.map(Math.abs))).toBeLessThan(0.5)
  })
})
