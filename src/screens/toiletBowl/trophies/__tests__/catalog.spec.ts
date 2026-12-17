import { describe, expect, it } from 'vitest'
import type { BowlState } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import { engravingFor, TROPHIES, trophyFacts } from '../catalog'

const fmt = () => 'Thu 8:15 PM'
const g = (over: Partial<BowlGame>) => ({ teams: [], placeholders: [], score: {}, totals: {}, decided: false, achievements: [], where: 'sleeper', name: '', ...over }) as BowlGame

function state(over: { games17?: BowlGame[]; games16?: BowlGame[]; stamped?: boolean; sewerRat?: { rosterID: number; total: number } } = {}): BowlState {
  const teams = Object.fromEntries([1, 2, 3, 4].map((r) => [r, { rosterID: r, name: `Team ${r}`, owner: `owner${r}` }]))
  return {
    season: 2026,
    weeks: [15, 16, 17],
    teams,
    weekData: {
      15: { week: 15, games: [] },
      16: { week: 16, games: over.games16 ?? [], firstKickoff: 1 },
      17: { week: 17, games: over.games17 ?? [], firstKickoff: 2, stampedAt: over.stamped ? 3 : undefined, awards: over.sewerRat ? { sewerRat: over.sewerRat } : undefined },
    },
    hall: [
      { season: 2025, champion: { name: 'Old Champ' }, flushed: { name: 'Old Flush' } },
      { season: 2024, champion: { name: 'Older Champ' } },
    ],
    badges: { champion: { name: 'Old Champ' } },
  } as unknown as BowlState
}

describe('trophyFacts', () => {
  it('covers six trophies, each with a description', () => {
    expect(TROPHIES.map((t) => t.id)).toEqual(['title', 'bronze', 'plunger', 'flushed', 'fifth', 'sewerRat'])
    for (const t of TROPHIES) expect(t.description.length).toBeGreaterThan(60)
  })

  it('before the final: last season’s holder, who’s still playing and when it’s decided', () => {
    const f = trophyFacts(state({ games17: [g({ id: 'c', week: 17, kind: 'championship', teams: [1, 2] })] }), 'title', fmt)
    expect(f.decided).toBe(false)
    expect(f.holder).toEqual({ team: { name: 'Old Champ' }, season: 2025 })
    expect(f.contenders).toEqual(['Team 1', 'Team 2'])
    expect(f.when).toBe('Decided in Bowl Week, week 17, first kickoff Thu 8:15 PM.')
    expect(f.past.map((p) => p.season)).toEqual([2025, 2024])
  })

  it('says what the bracket is waiting on before the teams are known', () => {
    const f = trophyFacts(state({ games17: [g({ id: 'c', week: 17, kind: 'championship', placeholders: ['Winner of A', 'Winner of B'] })] }), 'title', fmt)
    expect(f.contenders).toEqual(['Winner of A', 'Winner of B'])
  })

  it('once won, the winner holds it and is engraved', () => {
    const s = state({ games17: [g({ id: 'c', week: 17, kind: 'championship', teams: [1, 2], decided: true, winner: 2 })] })
    const f = trophyFacts(s, 'title', fmt)
    expect(f.decided).toBe(true)
    expect(f.winner).toEqual({ name: 'Team 2', owner: 'owner2' })
    expect(f.holder?.season).toBe(2026)
    expect(f.contenders).toEqual([])
    expect(engravingFor(f, 2026)).toEqual(['CHAMPION', '2026', 'Team 2'])
  })

  it('gives Flushed to the Toilet Bowl’s loser, from its newest leg', () => {
    const leg = (week: number, decided: boolean) => g({ id: `t${week}`, week, kind: 'toilet', teams: [3, 4], decided, loser: decided ? 4 : undefined, winner: decided ? 3 : undefined, leg: { of: 3, index: week - 14 } })
    const s = state({ games16: [leg(16, false)], games17: [leg(17, true)] })
    const f = trophyFacts(s, 'flushed', fmt)
    expect(f.game?.week).toBe(17)
    expect(f.winner?.name).toBe('Team 4')
    expect(f.when).toBe('Decided in week 17, after all 3 legs.')
  })

  it('names the week for a game outside Bowl Week, and keeps no Hall for fifth place', () => {
    const f = trophyFacts(state({ games16: [g({ id: 'f', week: 16, kind: 'fifth', teams: [1, 3] })] }), 'fifth', fmt)
    expect(f.when).toBe('Decided in week 16, first kickoff Thu 8:15 PM.')
    expect(f.past).toEqual([])
    expect(f.holder).toBeUndefined()
  })

  it('the Sewer Rat waits for the stamp, showing the lowest score so far', () => {
    const live = trophyFacts(state({ sewerRat: { rosterID: 1, total: 71.2 } }), 'sewerRat', fmt)
    expect(live.decided).toBe(false)
    expect(live.contenders).toEqual(['Every team. Lowest so far: Team 1, 71.20'])
    const stamped = trophyFacts(state({ stamped: true, sewerRat: { rosterID: 1, total: 71.2 } }), 'sewerRat', fmt)
    expect(stamped.decided).toBe(true)
    expect(stamped.winner?.name).toBe('Team 1')
  })

  it('without a game yet, says when it will be played', () => {
    const f = trophyFacts(state(), 'bronze', fmt)
    expect(f.game).toBeUndefined()
    expect(f.when).toMatch(/Bowl Week, week 17/)
  })
})
