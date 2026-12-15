import { describe, expect, it } from 'vitest'
import { bestLineup, placementLabel, sameTeam, sleeperGame, teamsInMatch, titleHolders, weekAwards } from '../cup'
import { slotAccepts, type BowlPlayer, type BracketMatch } from '../rules'

// Whack-A-Mole's real bracket, with week 15 played: 6 beat 5, 1 beat 2.
const bracket: BracketMatch[] = [
  { m: 1, r: 1, t1: 5, t2: 6, w: 6, l: 5 },
  { m: 2, r: 1, t1: 2, t2: 1, w: 1, l: 2 },
  { m: 3, r: 2, t1: 8, t2: null, t2_from: { w: 1 } },
  { m: 4, r: 2, t1: 3, t2: null, t2_from: { w: 2 } },
  { p: 5, m: 5, r: 2, t1: null, t2: null, t1_from: { l: 1 }, t2_from: { l: 2 } },
  { p: 1, m: 6, r: 3, t1_from: { w: 3 }, t2_from: { w: 4 } },
  { p: 3, m: 7, r: 3, t1_from: { l: 3 }, t2_from: { l: 4 } },
]

const P = (id: string, pos: BowlPlayer['positions']): BowlPlayer => ({ id, name: id, positions: pos })

describe('Sleeper placement games', () => {
  it('resolves teams from earlier results', () => {
    expect(teamsInMatch(bracket, bracket[4]!)).toEqual([5, 2])
    expect(teamsInMatch(bracket, bracket[2]!)).toEqual([8, 6])
    expect(teamsInMatch(bracket, bracket[6]!)).toEqual([]) // semis not played yet
  })

  it('finds the game a team plays in a given week', () => {
    expect(sleeperGame(bracket, 5, 16, 15)?.p).toBe(5)
    expect(sleeperGame(bracket, 2, 16, 15)?.p).toBe(5)
    expect(sleeperGame(bracket, 5, 17, 15)).toBeUndefined() // round-one losers have no week-17 game
    expect(sleeperGame(bracket, 7, 16, 15)).toBeUndefined()
  })

  it('labels places', () => {
    expect(placementLabel(5)).toBe('the 5th-place game')
    expect(placementLabel(3)).toBe('the 3rd-place game')
    expect(placementLabel(1)).toBe('the final')
  })
})

describe('bestLineup', () => {
  it('fills flex slots the way a greedy pick would get wrong', () => {
    // Greedy by slot order puts the 30-point QB in SUPER_FLEX and leaves QB to the 5.
    const slots = ['SUPER_FLEX', 'QB', 'WR']
    const roster = [P('q1', ['QB']), P('q2', ['QB']), P('w1', ['WR']), P('w2', ['WR'])]
    const pts = { q1: 30, q2: 5, w1: 20, w2: 12 }
    const best = bestLineup(slots, roster, pts)
    expect(best.total).toBe(62)
  })

  it('leaves a slot empty when nobody fits', () => {
    const best = bestLineup(['K', 'QB'], [P('q', ['QB'])], { q: 10 })
    expect(best.lineup).toEqual([null, 'q'])
    expect(best.total).toBe(10)
  })

  it('matches brute force on random rosters', () => {
    const slotsPool = ['QB', 'RB', 'WR', 'TE', 'FLEX', 'SUPER_FLEX', 'IDP_FLEX', 'K']
    const posPool: BowlPlayer['positions'][] = [['QB'], ['RB'], ['WR'], ['TE'], ['RB', 'WR'], ['DL'], ['LB'], ['K']]
    let seed = 7
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    for (let trial = 0; trial < 60; trial++) {
      const slots = Array.from({ length: 2 + Math.floor(rnd() * 3) }, () => slotsPool[Math.floor(rnd() * slotsPool.length)]!)
      const roster = Array.from({ length: 2 + Math.floor(rnd() * 5) }, (_, i) => P(`p${i}`, posPool[Math.floor(rnd() * posPool.length)]!))
      const pts = Object.fromEntries(roster.map((p) => [p.id, Math.round(rnd() * 300) / 10]))
      const brute = (i: number, used: Set<string>): number => {
        if (i === slots.length) return 0
        let best = brute(i + 1, used)
        for (const p of roster) {
          if (used.has(p.id) || !slotAccepts(slots[i]!, p.positions)) continue
          used.add(p.id); best = Math.max(best, pts[p.id]! + brute(i + 1, used)); used.delete(p.id)
        }
        return best
      }
      expect(bestLineup(slots, roster, pts).total).toBeCloseTo(brute(0, new Set()), 5)
    }
  })
})

describe('weekAwards', () => {
  const slots = ['QB', 'WR']
  const rosters = {
    7: [P('a', ['QB']), P('b', ['WR']), P('c', ['WR'])],
    4: [P('d', ['QB']), P('e', ['WR'])],
  }
  const points = { a: 20, b: 3, c: 25, d: 15, e: 9 }
  it('finds the top score, the biggest bench blunder and the dud', () => {
    const awards = weekAwards({
      teams: [7, 4], slots, rosters, points,
      lineups: { 7: ['a', 'b'], 4: ['d', 'e'] },
      totals: { 7: 23, 4: 24 },
      played: () => true,
    })
    expect(awards.top).toEqual({ rosterID: 4, total: 24 })
    expect(awards.benchBlunder).toEqual({ rosterID: 7, actual: 23, best: 45, left: 22 })
    expect(awards.dud).toEqual({ rosterID: 7, playerID: 'b', points: 3 })
  })
  it('skips players who haven’t played for the dud', () => {
    const awards = weekAwards({
      teams: [7, 4], slots, rosters, points,
      lineups: { 7: ['a', 'b'], 4: ['d', 'e'] },
      totals: { 7: 23, 4: 24 },
      played: (id) => id !== 'b',
    })
    expect(awards.dud?.playerID).toBe('e')
  })
})

describe('Bowl Week awards', () => {
  it('adds the MVP and the Sewer Rat in Bowl Week only', () => {
    const args = {
      teams: [7, 4], slots: ['QB'], points: { a: 20, d: 15 },
      rosters: { 7: [P('a', ['QB'])], 4: [P('d', ['QB'])] },
      lineups: { 7: ['a'], 4: ['d'] }, totals: { 7: 20, 4: 15 }, played: () => true,
    }
    expect(weekAwards(args).mvp).toBeUndefined()
    const bw = weekAwards({ ...args, bowlWeek: true })
    expect(bw.mvp).toEqual({ rosterID: 7, playerID: 'a', points: 20 })
    expect(bw.sewerRat).toEqual({ rosterID: 4, total: 15 })
  })
})

describe('titleHolders', () => {
  it('gives each badge to its newest winner on record', () => {
    expect(titleHolders([
      { season: 2025, champion: { name: 'Old champ', owner: 'o1' }, plungerCup: { name: 'Plunger', owner: 'p' } },
      { season: 2026, champion: { name: 'New champ', owner: 'o2' }, flushed: { name: 'X' } },
    ])).toEqual({ champion: { name: 'New champ', owner: 'o2' }, plungerCup: { name: 'Plunger', owner: 'p' } })
  })
  it('matches teams by username, falling back to team name', () => {
    expect(sameTeam({ name: 'Old name', owner: 'u1' }, { name: 'Renamed', owner: 'u1' })).toBe(true)
    expect(sameTeam({ name: 'Same' }, { name: 'Same', owner: 'u2' })).toBe(true)
    expect(sameTeam({ name: 'Same', owner: 'u1' }, { name: 'Same', owner: 'u2' })).toBe(false)
  })
})
