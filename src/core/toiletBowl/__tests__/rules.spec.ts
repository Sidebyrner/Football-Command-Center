import { describe, expect, it } from 'vitest'
import {
  bowlStanding, checkLineup, kickoffMs, isLocked, lineupFromSleeper, lineupTotal, restrictToRoster,
  sewerLineMembers, slotAccepts, startingSlots, weekKickoffs, type BowlPlayer, type BracketMatch, type Lineup,
} from '../rules'

// Whack-A-Mole's roster positions, as Sleeper returns them.
const ROSTER_POSITIONS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'SUPER_FLEX', 'K', 'DEF', 'IDP_FLEX', 'IDP_FLEX', 'BN', 'BN', 'BN']
const SLOTS = startingSlots(ROSTER_POSITIONS)

describe('slots', () => {
  it('drops bench slots and keeps Sleeper order', () => {
    expect(SLOTS).toEqual(['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'SUPER_FLEX', 'K', 'DEF', 'IDP_FLEX', 'IDP_FLEX'])
  })
  it('knows which positions fill each slot', () => {
    expect(slotAccepts('SUPER_FLEX', ['QB'])).toBe(true)
    expect(slotAccepts('SUPER_FLEX', ['K'])).toBe(false)
    expect(slotAccepts('IDP_FLEX', ['LB'])).toBe(true)
    expect(slotAccepts('IDP_FLEX', ['WR'])).toBe(false)
    expect(slotAccepts('DEF', ['DEF'])).toBe(true)
    expect(slotAccepts('RB', ['WR'])).toBe(false)
  })
})

describe('kickoffs', () => {
  it('reads nflverse Eastern times as UTC instants', () => {
    // 8:15 pm EST on Christmas Eve is 01:15 UTC on the 25th.
    expect(kickoffMs('2026-12-24', '20:15')).toBe(Date.UTC(2026, 11, 25, 1, 15))
    // Daylight time in September: 8:20 pm EDT is 00:20 UTC.
    expect(kickoffMs('2026-09-10', '20:20')).toBe(Date.UTC(2026, 8, 11, 0, 20))
    expect(kickoffMs(undefined, '13:00')).toBeUndefined()
  })

  const kickoffs = weekKickoffs([{ home: 'MIN', away: 'LA', kickoff: '2026-12-24', time: '20:15' }])
  const rams: BowlPlayer = { id: 'r', name: 'Ram', positions: ['WR'], team: 'LAR' }
  const at = kickoffs.MIN!

  it('locks a player at his kickoff, translating Sleeper team codes', () => {
    expect(isLocked(rams, kickoffs, at - 1)).toBe(false)
    expect(isLocked(rams, kickoffs, at)).toBe(true)
  })
  it('never locks a player whose team has no game', () => {
    expect(isLocked({ ...rams, team: 'GB' }, kickoffs, at + 1)).toBe(false)
    expect(isLocked({ ...rams, team: undefined }, kickoffs, at + 1)).toBe(false)
  })
})

describe('checkLineup', () => {
  const roster: BowlPlayer[] = [
    { id: 'qb1', name: 'QB One', positions: ['QB'], team: 'MIN' },
    { id: 'qb2', name: 'QB Two', positions: ['QB'], team: 'GB' },
    { id: 'rb1', name: 'RB One', positions: ['RB'], team: 'GB' },
    { id: 'k1', name: 'Kicker', positions: ['K'], team: 'GB' },
  ]
  const kickoffs = { MIN: 1000, GB: 5000 }
  const empty: Lineup = SLOTS.map(() => null)
  const base = [...empty]
  base[0] = 'qb1'

  it('accepts a legal change before kickoff', () => {
    const next = [...base]
    next[6] = 'qb2'
    expect(checkLineup({ slots: SLOTS, next, previous: base, roster, kickoffs, now: 0 })).toEqual({ ok: true })
  })
  it('rejects players off the frozen roster, wrong slots and duplicates', () => {
    const offRoster = [...base]; offRoster[1] = 'waiver-add'
    expect(checkLineup({ slots: SLOTS, next: offRoster, previous: base, roster, kickoffs, now: 0 }).ok).toBe(false)
    const wrongSlot = [...base]; wrongSlot[1] = 'k1'
    expect(checkLineup({ slots: SLOTS, next: wrongSlot, previous: base, roster, kickoffs, now: 0 }).ok).toBe(false)
    const twice = [...base]; twice[6] = 'qb1'
    expect(checkLineup({ slots: SLOTS, next: twice, previous: base, roster, kickoffs, now: 0 }).ok).toBe(false)
  })
  it('refuses to bench a player whose game has started', () => {
    const next = [...base]; next[0] = 'qb2'
    const r = checkLineup({ slots: SLOTS, next, previous: base, roster, kickoffs, now: 1000 })
    expect(r.ok).toBe(false)
  })
  it('refuses to start a player whose game has started', () => {
    const prev = [...empty]
    const next = [...empty]; next[0] = 'qb1'
    expect(checkLineup({ slots: SLOTS, next, previous: prev, roster, kickoffs, now: 1500 }).ok).toBe(false)
  })
  it('still allows changes to players who have not played', () => {
    const next = [...base]; next[1] = 'rb1'
    expect(checkLineup({ slots: SLOTS, next, previous: base, roster, kickoffs, now: 1500 })).toEqual({ ok: true })
  })
})

describe('lineups and totals', () => {
  it("reads Sleeper's starters with its '0' empty marker", () => {
    expect(lineupFromSleeper(['a', '0', 'b'], 3)).toEqual(['a', null, 'b'])
    expect(lineupFromSleeper([], 3)).toBeUndefined()
  })
  it('drops players who left the roster', () => {
    expect(restrictToRoster(['a', 'x'], [{ id: 'a', name: 'A', positions: ['QB'] }])).toEqual(['a', null])
  })
  it('adds starter points to two places', () => {
    expect(lineupTotal(['a', null, 'b', 'c'], { a: 10.1, b: 0.2, c: -3 })).toBe(7.3)
  })
})

describe('bowlStanding', () => {
  const totals: Record<number, Record<number, number>> = { 15: { 7: 100, 4: 120 }, 16: { 7: 150, 4: 90 }, 17: { 7: 80, 4: 95 } }
  const args = {
    rosterIDs: [7, 4], weeks: [15, 16, 17],
    weekTotal: (w: number, r: number) => totals[w]?.[r],
    isFinal: (w: number) => w <= 16,
  }
  it('adds the three weeks and flushes the lowest', () => {
    const s = bowlStanding({ ...args, isVoid: false })
    expect(s.totals).toEqual([{ rosterID: 7, total: 330 }, { rosterID: 4, total: 305 }])
    expect(s.onTheBowl).toBe(4)
    expect(s.decided).toBe(false)
  })
  it('counts week 15 alone when the offer is void', () => {
    const s = bowlStanding({ ...args, isVoid: true })
    expect(s.countedWeeks).toEqual([15])
    expect(s.onTheBowl).toBe(7)
    expect(s.decided).toBe(true)
  })
  it('names nobody on a tie', () => {
    const s = bowlStanding({ ...args, isVoid: false, weekTotal: () => 50 })
    expect(s.onTheBowl).toBeUndefined()
  })
})

describe('sewerLineMembers', () => {
  // Whack-A-Mole's bracket shape: two first-round games, two semis with byes,
  // then the final and placement games.
  const bracket: BracketMatch[] = [
    { r: 1, m: 1, t1: 5, t2: 6, w: 6, l: 5 },
    { r: 1, m: 2, t1: 2, t2: 1, w: 1, l: 2 },
    { r: 2, m: 3, t1: 8, t2: 6, w: 8, l: 6 },
    { r: 2, m: 4, t1: 3, t2: 1, w: null, l: null },
    { r: 2, m: 5, t1: 5, t2: 2, w: 5, l: 2, p: 5 },
    { r: 3, m: 6, t1: null, t2: null, p: 1 },
  ]
  it('is empty in the first playoff week', () => {
    expect(sewerLineMembers(bracket, 15, 15)).toEqual([])
  })
  it('takes first-round losers in week 16', () => {
    expect(sewerLineMembers(bracket, 16, 15)).toEqual([2, 5])
  })
  it('adds decided semifinal losers in week 17, ignoring placement games', () => {
    expect(sewerLineMembers(bracket, 17, 15)).toEqual([2, 5, 6])
  })
})
