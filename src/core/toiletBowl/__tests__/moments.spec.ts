import { describe, expect, it } from 'vitest'
import { detectMoments, mergeMoments, snapshotWeek, MOMENTS_KEPT, type GameSnap, type LiveSnapshot, type Moment } from '../moments'
import type { BowlGame } from '../games'

const names = { team: (r: number) => `Team ${r}`, player: (id: string) => id.toUpperCase() }

const game = (over: Partial<GameSnap> & Pick<GameSnap, 'id' | 'kind' | 'score'>): GameSnap => ({
  teams: [4, 7], totals: over.score, decided: false, toPlay: { 4: 3, 7: 3 }, ...over,
})
const snap = (at: number, games: GameSnap[], starters: LiveSnapshot['starters'] = {}): LiveSnapshot => ({ week: 16, at, games, starters })

describe('detectMoments', () => {
  it('finds nothing without an earlier snapshot', () => {
    expect(detectMoments(undefined, snap(1, [game({ id: 'g', kind: 'semifinal', score: { 4: 50, 7: 40 }, leader: 4 })]), names)).toEqual([])
  })

  it('a lead change, once both teams have scored', () => {
    const a = snap(1, [game({ id: 'g', kind: 'semifinal', score: { 4: 50, 7: 40 }, leader: 4 })])
    const b = snap(2, [game({ id: 'g', kind: 'semifinal', score: { 4: 50, 7: 52.4 }, leader: 7 })])
    const [m, ...rest] = detectMoments(a, b, names)
    expect(rest).toEqual([])
    expect(m).toMatchObject({ kind: 'lead', size: 'big', rosterID: 7, title: 'Team 7 take the lead', detail: '52.4 – 50.0 over Team 4' })
    // Found again from the same snapshots: the same id.
    expect(detectMoments(a, b, names)[0]!.id).toBe(m!.id)
    // Not before either team has scored.
    const z = snap(1, [game({ id: 'g', kind: 'semifinal', score: { 4: 0, 7: 0 }, leader: 4 })])
    const z2 = snap(2, [game({ id: 'g', kind: 'semifinal', score: { 4: 0, 7: 2 }, leader: 7 })])
    expect(detectMoments(z, z2, names)).toEqual([])
  })

  it('Toilet Bowl: closing in, within 10 then within 5', () => {
    const t = (at: number, behindBy: number) => snap(at, [game({ id: 't', kind: 'toilet', score: { 4: 100, 7: 100 - behindBy }, escape: { rosterID: 7, behindBy, legsLeft: 1 } })])
    expect(detectMoments(t(1, 14), t(2, 9.5), names)[0]).toMatchObject({ kind: 'closing', size: 'medium', title: 'Team 7 within 10' })
    expect(detectMoments(t(2, 9.5), t(3, 4.2), names)[0]).toMatchObject({ kind: 'closing', size: 'big', title: 'Team 7 within 5', detail: '4.2 from climbing out' })
    // Jumping from 14 to 4 is one moment, the closer one.
    expect(detectMoments(t(1, 14), t(2, 4), names).map((m) => m.title)).toEqual(['Team 7 within 5'])
    expect(detectMoments(t(1, 9), t(2, 8), names)).toEqual([])
  })

  it('Toilet Bowl: an escape, with no lead-change moment as well', () => {
    const a = snap(1, [game({ id: 't', kind: 'toilet', score: { 4: 100, 7: 98 }, leader: 4, escape: { rosterID: 7, behindBy: 2, legsLeft: 1 } })])
    const b = snap(2, [game({ id: 't', kind: 'toilet', score: { 4: 100, 7: 103 }, leader: 7, escape: { rosterID: 4, behindBy: 3, legsLeft: 1 } })])
    const found = detectMoments(a, b, names)
    expect(found.map((m) => m.kind)).toEqual(['escape'])
    expect(found[0]).toMatchObject({ rosterID: 7, title: 'Team 7 climb out of the bowl', detail: 'Team 4 are on it now, 3.0 behind' })
  })

  it('Toilet Bowl: the flush locks in on the last leg when the trailing team has no one left', () => {
    const t = (at: number, left: number, legsLeft = 0) => snap(at, [game({ id: 't', kind: 'toilet', score: { 4: 200, 7: 180 }, escape: { rosterID: 7, behindBy: 20, legsLeft }, toPlay: { 4: 0, 7: left } })])
    expect(detectMoments(t(1, 1), t(2, 0), names)[0]).toMatchObject({ kind: 'flush', size: 'big', rosterID: 7, title: 'Team 7 are going down', detail: 'No one left to play, 20.0 behind' })
    // Once only.
    expect(detectMoments(t(2, 0), t(3, 0), names)).toEqual([])
    // Not before the last leg.
    expect(detectMoments(t(1, 1, 1), t(2, 0, 1), names)).toEqual([])
  })

  it('a team passing its pregame projection', () => {
    const p = (at: number, total: number) => snap(at, [game({ id: 'g', kind: 'semifinal', score: { 4: total, 7: 10 }, leader: 4, projected: { 4: 110, 7: 105 } })])
    expect(detectMoments(p(1, 108), p(2, 111.2), names)).toEqual([
      expect.objectContaining({ kind: 'projection', size: 'medium', rosterID: 4, title: 'Team 4 pass their projection', detail: '111.2, projected 110.0' }),
    ])
    expect(detectMoments(p(2, 111.2), p(3, 115), names)).toEqual([])
  })

  it('a starter reaching 20, 30 or 40: the highest crossed', () => {
    const g = [game({ id: 'g', kind: 'semifinal', score: { 4: 1, 7: 1 }, leader: 4 })]
    const s = (at: number, pts: number) => snap(at, g, { allen: { points: pts, rosterID: 4 } })
    expect(detectMoments(s(1, 19), s(2, 21), names)[0]).toMatchObject({ kind: 'milestone', size: 'medium', playerID: 'allen', title: 'ALLEN reaches 20', gameID: 'g' })
    expect(detectMoments(s(1, 19), s(2, 31), names).map((m) => m.title)).toEqual(['ALLEN reaches 30'])
    expect(detectMoments(s(1, 31), s(2, 41), names)[0]).toMatchObject({ size: 'big', id: '16:milestone:allen:40' })
    expect(detectMoments(s(1, 21), s(2, 25), names)).toEqual([])
  })

  it('decided games are quiet', () => {
    const a = snap(1, [game({ id: 'g', kind: 'semifinal', score: { 4: 50, 7: 40 }, leader: 4, decided: true })])
    const b = snap(2, [game({ id: 'g', kind: 'semifinal', score: { 4: 50, 7: 52 }, leader: 7, decided: true })])
    expect(detectMoments(a, b, names)).toEqual([])
  })
})

describe('mergeMoments', () => {
  const m = (id: string, at: number): Moment => ({ id, at, week: 16, kind: 'lead', size: 'big', title: id, detail: '' })

  it('keeps each moment once, newest first', () => {
    const kept = [m('a', 1)]
    const next = mergeMoments(kept, [m('b', 3), m('a', 1), m('b', 3)])
    expect(next.map((x) => x.id)).toEqual(['b', 'a'])
    // Nothing new: the same list back, so the server knows not to write.
    expect(mergeMoments(next, [m('a', 1)])).toBe(next)
  })

  it(`keeps the newest ${MOMENTS_KEPT}`, () => {
    const many = Array.from({ length: MOMENTS_KEPT + 5 }, (_, i) => m(`x${i}`, i))
    const kept = mergeMoments([], many)
    expect(kept).toHaveLength(MOMENTS_KEPT)
    expect(kept[0]!.id).toBe(`x${MOMENTS_KEPT + 4}`)
  })
})

describe('snapshotWeek', () => {
  const g: BowlGame = {
    id: '16-toilet', week: 16, kind: 'toilet', name: 'Toilet Bowl', teams: [4, 7], placeholders: [], where: 'hub',
    totals: { 4: 30, 7: 20 }, score: { 4: 130, 7: 120 }, leader: 4, decided: false, achievements: [],
    escape: { rosterID: 7, behindBy: 10, legsLeft: 1 },
  }
  const now = Date.parse('2026-12-27T20:00:00Z')

  it('counts starters still playing, and sums projections', () => {
    const s = snapshotWeek({
      week: 16, now, games: [g],
      lineups: { 4: ['a', 'b', null], 7: ['c', 'd'] },
      rosters: { 4: [{ id: 'a', name: 'A', positions: ['QB'], team: 'KC' }, { id: 'b', name: 'B', positions: ['RB'], team: 'BUF' }], 7: [{ id: 'c', name: 'C', positions: ['QB'], team: 'KC' }, { id: 'd', name: 'D', positions: ['WR'] }] },
      points: { a: 22.345, b: 8 },
      // KC played Thursday, BUF kicks off at 1pm Sunday (still on).
      kickoffs: { KC: now - 3 * 24 * 3600_000, BUF: now - 3600_000 },
      projections: { a: 20, b: 10, c: 18, d: 9 },
    })
    expect(s.starters).toEqual({ a: { points: 22.35, rosterID: 4 }, b: { points: 8, rosterID: 4 }, c: { points: 0, rosterID: 7 }, d: { points: 0, rosterID: 7 } })
    // A player with no team (d) has no game to wait for.
    expect(s.games[0]).toMatchObject({ toPlay: { 4: 1, 7: 0 }, projected: { 4: 30, 7: 27 }, score: { 4: 130, 7: 120 } })
  })
})
