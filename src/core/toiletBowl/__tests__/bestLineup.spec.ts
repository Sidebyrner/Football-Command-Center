import { describe, expect, it } from 'vitest'
import { bestLineup, escapeLine, pairSlots, placeInSlot, projectedTotal, slotOptions, type LineupInputs } from '../bestLineup'
import { checkLineup, type BowlPlayer, type Lineup } from '../rules'
import { optimizeLineup } from '../../LineupOptimizer'
import { parseSlots } from '../../RosterSlots'

// Kickoffs: KC on Thursday (already played in the "mid-week" clock), BUF on
// Sunday, and no game for MIA (bye).
const THU = Date.parse('2026-12-25T01:15:00Z')
const SUN = Date.parse('2026-12-27T18:00:00Z')
const kickoffs = { KC: THU, BUF: SUN }
const BEFORE = THU - 3600_000
const MIDWEEK = THU + 4 * 3600_000

const P = (id: string, positions: BowlPlayer['positions'], team?: string): BowlPlayer => ({ id, name: id.toUpperCase(), positions, team })

function inputs(over: Partial<LineupInputs> & Pick<LineupInputs, 'slots' | 'roster' | 'draft'>): LineupInputs {
  return { kickoffs, now: BEFORE, projections: {}, ...over }
}

const passes = (x: LineupInputs, next: Lineup) =>
  checkLineup({ slots: x.slots, next, previous: x.draft, roster: x.roster, kickoffs: x.kickoffs, now: x.now }).ok

describe('bestLineup', () => {
  it('puts a QB in the superflex when he is worth more than the receiver', () => {
    const x = inputs({
      slots: ['QB', 'WR', 'SUPER_FLEX'],
      roster: [P('qb1', ['QB'], 'BUF'), P('qb2', ['QB'], 'BUF'), P('wr1', ['WR'], 'BUF'), P('wr2', ['WR'], 'BUF')],
      draft: ['qb1', 'wr1', 'wr2'],
      projections: { qb1: 20, qb2: 18, wr1: 14, wr2: 9 },
    })
    const best = bestLineup(x)
    expect(best.lineup).toEqual(['qb1', 'wr1', 'qb2'])
    expect(best.moves).toEqual([{ slot: 2, outID: 'wr2', inID: 'qb2', delta: 9 }])
    expect(best.gain).toBe(9)
    expect(passes(x, best.lineup)).toBe(true)
  })

  it('fills the IDP flex with DL/LB players eligible at either', () => {
    const x = inputs({
      slots: ['DL', 'LB', 'IDP_FLEX'],
      roster: [P('edge', ['DL', 'LB'], 'BUF'), P('dl', ['DL'], 'BUF'), P('lb', ['LB'], 'BUF'), P('db', ['DB'], 'BUF')],
      draft: [null, null, null],
      projections: { edge: 12, dl: 8, lb: 9, db: 4 },
    })
    const best = bestLineup(x)
    expect(new Set(best.lineup)).toEqual(new Set(['edge', 'dl', 'lb']))
    expect(passes(x, best.lineup)).toBe(true)
  })

  it('keeps a locked starter and never brings in a locked bench player', () => {
    const x = inputs({
      slots: ['RB', 'RB'],
      roster: [P('rbKC', ['RB'], 'KC'), P('rbKC2', ['RB'], 'KC'), P('rbBUF', ['RB'], 'BUF'), P('rbBUF2', ['RB'], 'BUF')],
      draft: ['rbKC', 'rbBUF2'],
      projections: { rbKC: 2, rbKC2: 30, rbBUF: 15, rbBUF2: 5 },
      points: { rbKC: 3, rbKC2: 25 },
      now: MIDWEEK,
    })
    const best = bestLineup(x)
    expect(best.lineup).toEqual(['rbKC', 'rbBUF'])
    expect(best.lineup).not.toContain('rbKC2')
    expect(passes(x, best.lineup)).toBe(true)
  })

  it('never starts a player who is out or on bye, and reports a starter nobody can cover', () => {
    const x = inputs({
      slots: ['WR', 'TE'],
      roster: [P('wrOut', ['WR'], 'BUF'), P('wrBye', ['WR'], 'MIA'), P('wr', ['WR'], 'BUF'), P('teBye', ['TE'], 'MIA')],
      draft: ['wrOut', 'teBye'],
      projections: { wrOut: 15, wrBye: 14, wr: 6, teBye: 8 },
      injuries: { wrOut: { badge: 'Out', out: true } },
    })
    const best = bestLineup(x)
    expect(best.lineup).toEqual(['wr', 'teBye'])
    expect(best.uncovered).toEqual([{ slot: 1, id: 'teBye', why: 'bye' }])
    expect(passes(x, best.lineup)).toBe(true)
  })

  it('fills empty slots', () => {
    const x = inputs({
      slots: ['QB', 'FLEX'],
      roster: [P('qb', ['QB'], 'BUF'), P('te', ['TE'], 'BUF')],
      draft: [null, null],
      projections: { qb: 18, te: 7 },
    })
    const best = bestLineup(x)
    expect(best.lineup).toEqual(['qb', 'te'])
    expect(best.gain).toBe(25)
  })

  it('leaves an unprojected starter where he is when nobody valued can take his slot', () => {
    const x = inputs({
      slots: ['K'],
      roster: [P('k', ['K'], 'BUF')],
      draft: ['k'],
      projections: {},
    })
    expect(bestLineup(x).lineup).toEqual(['k'])
  })
})

describe('slotOptions', () => {
  it('ranks who can come in by gain, then the ones who will not score, then the ones who cannot, with reasons', () => {
    const x = inputs({
      slots: ['FLEX', 'QB'],
      roster: [P('rb', ['RB'], 'BUF'), P('wr', ['WR'], 'BUF'), P('te', ['TE'], 'BUF'), P('wrBye', ['WR'], 'MIA'), P('qb', ['QB'], 'BUF'), P('rbKC', ['RB'], 'KC')],
      draft: ['rb', 'qb'],
      projections: { rb: 10, wr: 14, te: 6, wrBye: 20, qb: 22, rbKC: 30 },
      points: { rbKC: 12 },
      now: MIDWEEK,
    })
    const options = slotOptions(0, x)
    expect(options.map((o) => o.player.id)).toEqual(['wr', 'te', 'wrBye', 'rbKC', 'qb'])
    expect(options[0]!.delta).toBe(4)
    expect(options[1]!.delta).toBe(-4)
    expect(options[2]!.warning).toMatch(/bye/)
    expect(options[3]!.blocked).toMatch(/kicked off/)
    expect(options[4]!.blocked).toBe("Can't play FLEX")
    expect(options[4]!.holds).toBe(1)
  })
})

describe('placeInSlot', () => {
  const slots = ['QB', 'FLEX', 'WR']
  const roster = [P('qb', ['QB']), P('rb', ['RB']), P('wr', ['WR']), P('wr2', ['WR'])]
  it('swaps two starters when both fit', () => {
    expect(placeInSlot(['qb', 'wr2', 'wr'], 1, 'wr', slots, roster)).toEqual({ lineup: ['qb', 'wr', 'wr2'] })
  })
  it('benches a displaced starter who cannot play the vacated slot, and says so', () => {
    expect(placeInSlot(['qb', 'rb', 'wr'], 1, 'wr', slots, roster)).toEqual({ lineup: ['qb', 'wr', null], benched: { id: 'rb', from: 1 } })
  })
  it('brings a bench player in without touching anyone else', () => {
    expect(placeInSlot(['qb', 'rb', 'wr'], 2, 'wr2', slots, roster)).toEqual({ lineup: ['qb', 'rb', 'wr2'] })
  })
})

describe('projectedTotal', () => {
  it('counts live points once a game starts, projections before, and nothing for out or bye', () => {
    const x = inputs({
      slots: ['A', 'B', 'C', 'D'],
      roster: [P('kc', ['RB'], 'KC'), P('buf', ['RB'], 'BUF'), P('bye', ['RB'], 'MIA'), P('none', ['RB'], 'BUF')],
      draft: ['kc', 'buf', 'bye', 'none'],
      projections: { kc: 10, buf: 12.25, bye: 9 },
      points: { kc: 21.5 },
      now: MIDWEEK,
    })
    expect(projectedTotal(x.draft, x)).toEqual({ total: 33.8, missing: 1 })
  })
})

describe('escapeLine', () => {
  it('takes this week out of the series and puts the projected week in', () => {
    // Series so far: 7 has 250 (40 of it this week), 4 has 262 (30 this week).
    const line = escapeLine({ score: { 7: 250, 4: 262 }, totals: { 7: 40, 4: 30 }, you: 7, them: 4, yours: 110, theirs: 95 })
    expect(line.trailBy).toBe(12)
    // Banked 210 + 110 against 232 + 95: still 7 behind after this leg.
    expect(line.trailAfter).toBe(7)
  })
})

describe('optimizeLineup with several positions per player', () => {
  it('seats a DL/LB player in either slot, and a single position still works', () => {
    const template = parseSlots(['DL', 'LB'])
    const positions: Record<string, ('DL' | 'LB')[] | 'DL'> = { edge: ['DL', 'LB'], dl: 'DL' }
    const r = optimizeLineup({ currentStarterIDs: ['0', '0'], playerIDs: ['edge', 'dl'], template, positions: (id) => positions[id], valueOf: () => 5 })
    expect(r.proposedIDs).toEqual(['dl', 'edge'])
  })
})

describe('pairSlots', () => {
  it('pairs slot by slot: empty loses to a player, bye is zero, close is even', () => {
    const roster = [P('a', ['RB'], 'BUF'), P('b', ['RB'], 'MIA'), P('c', ['RB'], 'BUF'), P('d', ['RB'], 'BUF'), P('e', ['RB'], 'BUF')]
    const x = (draft: Lineup) => inputs({ slots: ['RB', 'RB', 'RB'], roster, draft, projections: { a: 10, b: 9, c: 7, d: 7.02, e: 3 } })
    const mine = ['a', null, 'c']
    const theirs = ['b', 'e', 'd']
    const pairs = pairSlots({ lineup: mine, x: x(mine) }, { lineup: theirs, x: x(theirs) })
    expect(pairs.map((p) => p.edge)).toEqual(['mine', 'theirs', 'even'])
    expect(pairs[0]!.theirValue).toBe(0)
  })
})
