import { describe, expect, it } from 'vitest'
import { TeamContextFile, UsageFile } from '../InSeasonFiles'

const usage = {
  fields: ['week', 'off_snp', 'xfp', 'ybc_avg', 'yac_avg', 'broken_tackles', 'drops'],
  meta: { g1: { n: 'Runner', p: 'RB', t: 'KC' } },
  players: { g1: [[3, 40, 12.5, 2.1, 3.4, 2, 0]] },
}
const context = {
  fields: ['week', 'opp', 'plays', 'pass_att', 'rush_att', 'pressure_pct', 'sacks', 'ybc_avg', 'qbr', 'pass_rtg', 'top_tgt_share', 'top2_tgt_share'],
  teams: { KC: [[3, 'BUF', 64, 36, 25, 0.31, 3, 1.9, 61.2, 98.4, 0.28, 0.47]] },
}

/** A build without cleared PFR/QBR rights reads those columns as absent; everything else is untouched. */
describe('restricted in-season columns', () => {
  it('are kept by default', () => {
    const u = new UsageFile(usage).weeks('g1')[0]!
    expect(u.yardsBeforeContactPerAttempt).toBe(2.1)
    expect(u.brokenTackles).toBe(2)
    const c = new TeamContextFile(context).weeks('KC')[0]!
    expect(c.pressureRate).toBe(0.31)
    expect(c.qbr).toBe(61.2)
  })

  it('are dropped when restricted data is off, leaving the open columns', () => {
    const u = new UsageFile(usage, { restricted: false }).weeks('g1')[0]!
    expect(u.yardsBeforeContactPerAttempt).toBeUndefined()
    expect(u.yardsAfterContactPerAttempt).toBeUndefined()
    expect(u.brokenTackles).toBeUndefined()
    expect(u.drops).toBeUndefined()
    expect(u.offensiveSnaps).toBe(40)
    expect(u.expectedPoints).toBe(12.5)
    const c = new TeamContextFile(context, { restricted: false }).weeks('KC')[0]!
    expect(c.pressureRate).toBeUndefined()
    expect(c.sacksAllowed).toBeUndefined()
    expect(c.qbr).toBeUndefined()
    expect(c.passerRating).toBe(98.4)
    expect(c.plays).toBe(64)
  })
})
