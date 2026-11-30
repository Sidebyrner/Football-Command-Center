import { describe, expect, it } from 'vitest'
import { makeWRCandidate, projectWR, wrScoringFromSleeper, type WRCandidate } from '../streams/WRStream'
import { makeTECandidate, projectTE, teScoringFromSleeper, type TECandidate } from '../streams/TEStream'
import { projectRB, rbCandidate, rbScoringFromSleeper, type RBCandidate } from '../streams/RBStream'
import { readFixture } from '../../../tests/swiftFixtures'

/**
 * Port of StreamOutlierRegressionTests: one fluky game can't move a stream
 * projection much. Each player has a plausible 5-game baseline; a 6th game of
 * 3 targets, 3 catches, 70 yards, 2 TDs (one from 50+ yards) is added to the
 * season totals. Team volume grows at the baseline pace and the recency share
 * inputs are held, so the move isolates the per-opportunity rates (TD and
 * big-play shrinkage). Scored in the league's own settings (whack-a-mole:
 * 0.1/yd, 1/first down, 6/TD, +1 30–39, +2 40+, +4/+8 long TDs).
 * Inputs and pinned values are identical to the Swift test.
 */

const MAX_MOVE = 1.5

const league = (): Record<string, number> => {
  const json = readFixture<Record<string, unknown>>('FCCore', 'scoring-whack-a-mole.json')
  const nested = json.scoring_settings
  return (typeof nested === 'object' && nested !== null ? nested : json) as Record<string, number>
}

function near(actual: number, expected: number, accuracy: number, message: string) {
  expect(Math.abs(actual - expected) <= accuracy, `${message}: ${actual} vs ${expected}`).toBe(true)
}

/** The outlier game's receiving line: 3 tgt, 3 rec, 70 yd, 3 first downs, 2 TD, one catch of 50+. */
const OUTLIER = { targets: 3, receptions: 3, yards: 70, firstDowns: 3, touchdowns: 2, long30: 1, long40: 1, long50: 1 }

describe('StreamOutlierRegression', () => {
  it('WR: one fluky game moves the projection by at most 1.5', () => {
    const base: WRCandidate = makeWRCandidate({
      name: 'Baseline WR', team: 'KC', role: 'BOUNDARY', opponent: '@MIA',
      teamPassAttempts: 170, teamGames: 5, targetShareLast1: 0.2, targetShareLast3: 0.2, roleConf: 0.8,
      statTargets: 35, receptions: 22, receivingYards: 290, firstDowns: 14, touchdowns: 2,
      catches30: 2, catches40: 1, catches50: 0,
    })
    const after: WRCandidate = {
      ...base, teamPassAttempts: 204, teamGames: 6,
      statTargets: base.statTargets + OUTLIER.targets, receptions: base.receptions! + OUTLIER.receptions,
      receivingYards: base.receivingYards + OUTLIER.yards, firstDowns: base.firstDowns! + OUTLIER.firstDowns,
      touchdowns: base.touchdowns + OUTLIER.touchdowns, catches30: base.catches30 + OUTLIER.long30,
      catches40: base.catches40 + OUTLIER.long40, catches50: base.catches50 + OUTLIER.long50,
    }
    const s = wrScoringFromSleeper(league())
    const before = projectWR(base, s).expPts
    const moved = projectWR(after, s).expPts - before
    expect(Math.abs(moved), `WR moved ${moved}`).toBeLessThanOrEqual(MAX_MOVE)
    near(before, WR_BEFORE, 1e-6, 'WR before')
    near(moved, WR_MOVE, 1e-6, 'WR move')
  })

  it('TE: one fluky game moves the projection by at most 1.5', () => {
    const base: TECandidate = makeTECandidate({
      name: 'Baseline TE', team: 'KC', role: 'SEAM', opponent: '@MIA',
      teamPassAttempts: 170, teamGames: 5, targetShareLast1: 0.16, targetShareLast3: 0.16, roleConf: 0.75,
      statTargets: 27, receptions: 19, receivingYards: 200, firstDowns: 11, touchdowns: 1,
      catches30: 1, catches40: 0, catches50: 0,
    })
    const after: TECandidate = {
      ...base, teamPassAttempts: 204, teamGames: 6,
      statTargets: base.statTargets + OUTLIER.targets, receptions: base.receptions! + OUTLIER.receptions,
      receivingYards: base.receivingYards + OUTLIER.yards, firstDowns: base.firstDowns! + OUTLIER.firstDowns,
      touchdowns: base.touchdowns + OUTLIER.touchdowns, catches30: base.catches30 + OUTLIER.long30,
      catches40: base.catches40 + OUTLIER.long40, catches50: base.catches50 + OUTLIER.long50,
    }
    const s = teScoringFromSleeper(league())
    const before = projectTE(base, s).expPts
    const moved = projectTE(after, s).expPts - before
    expect(Math.abs(moved), `TE moved ${moved}`).toBeLessThanOrEqual(MAX_MOVE)
    near(before, TE_BEFORE, 1e-6, 'TE before')
    near(moved, TE_MOVE, 1e-6, 'TE move')
  })

  /** RB rushing in the 6th game is a normal baseline game: 15 carries, 63 yards, 4 first downs, no TD, no long run. */
  it('RB: one fluky game moves the projection by at most 1.5', () => {
    const base: RBCandidate = rbCandidate({
      name: 'Baseline RB', team: 'KC', role: 'LEAD', opponent: '@MIA',
      teamRushAttempts: 130, teamPassAttempts: 170, teamGames: 5,
      carryShareLast1: 0.55, carryShareLast3: 0.55, targetShareLast1: 0.1, targetShareLast3: 0.1, roleConf: 0.8,
      statCarries: 75, rushYards: 315, rushFirstDowns: 18, rushTouchdowns: 2, runs30: 1, runs40: 0, runs50: 0,
      statTargets: 15, receptions: 12, receivingYards: 90, receivingFirstDowns: 4, receivingTouchdowns: 0,
    })
    const after: RBCandidate = {
      ...base, teamRushAttempts: 156, teamPassAttempts: 204, teamGames: 6,
      statCarries: 90, rushYards: 378, rushFirstDowns: 22,
      statTargets: base.statTargets + OUTLIER.targets, receptions: base.receptions! + OUTLIER.receptions,
      receivingYards: base.receivingYards + OUTLIER.yards,
      receivingFirstDowns: base.receivingFirstDowns! + OUTLIER.firstDowns,
      receivingTouchdowns: base.receivingTouchdowns + OUTLIER.touchdowns,
    }
    const s = rbScoringFromSleeper(league())
    const before = projectRB(base, s).expPts
    const moved = projectRB(after, s).expPts - before
    expect(Math.abs(moved), `RB moved ${moved}`).toBeLessThanOrEqual(MAX_MOVE)
    near(before, RB_BEFORE, 1e-6, 'RB before')
    near(moved, RB_MOVE, 1e-6, 'RB move')
  })
})

// Pinned measurements — must match StreamOutlierRegressionTests.swift.
const WR_BEFORE = 11.165749110609061
const WR_MOVE = 1.2518748923650342
const TE_BEFORE = 8.663528689085735
const TE_MOVE = 1.0297675025403592
const RB_BEFORE = 13.876816113452504
const RB_MOVE = 0.7769220715907537
