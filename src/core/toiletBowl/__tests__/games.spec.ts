import { describe, expect, it } from 'vitest'
import { gameAchievements, gameKind, gameName, seedsFromStandings, weekGames, type WeekGamesInput } from '../games'
import type { BracketMatch } from '../rules'

const name = (r: number) => `T${r}`

describe('seedsFromStandings', () => {
  it('ranks by wins, then points, as Sleeper seeds them', () => {
    // Whack-A-Mole's real regular season.
    const rows = [
      { rosterID: 8, wins: 11, losses: 3, ties: 0, points: 3048 },
      { rosterID: 3, wins: 10, losses: 4, ties: 0, points: 3510 },
      { rosterID: 1, wins: 9, losses: 5, ties: 0, points: 3075 },
      { rosterID: 5, wins: 8, losses: 6, ties: 0, points: 3133 },
      { rosterID: 6, wins: 7, losses: 7, ties: 0, points: 3182 },
      { rosterID: 2, wins: 5, losses: 9, ties: 0, points: 2901 },
      { rosterID: 4, wins: 3, losses: 11, ties: 0, points: 2847 },
      { rosterID: 7, wins: 3, losses: 11, ties: 0, points: 2390 },
    ]
    expect(seedsFromStandings(rows)).toEqual({ 8: 1, 3: 2, 1: 3, 5: 4, 6: 5, 2: 6, 4: 7, 7: 8 })
  })
})

describe('game names', () => {
  it('names each bracket game', () => {
    expect(gameKind({ r: 1, m: 1 }, 3)).toBe('wildcard')
    expect(gameKind({ r: 2, m: 3 }, 3)).toBe('semifinal')
    expect(gameKind({ r: 2, m: 5, p: 5 }, 3)).toBe('fifth')
    expect(gameKind({ r: 3, m: 6, p: 1 }, 3)).toBe('championship')
    expect(gameKind({ r: 3, m: 7, p: 3 }, 3)).toBe('bronze')
    expect(gameName('championship', 'Whack-A-Mole')).toBe('The Whack-A-Mole Bowl')
  })
})

describe('gameAchievements', () => {
  const base = { seeds: { 1: 1, 2: 2 }, kickerPoints: () => undefined, started: true, decided: true, name }
  const ids = (score: Record<number, number>, extra = {}) => gameAchievements({ ...base, teams: [1, 2], score, ...extra }).map((a) => a.id)

  it('Upset: the lower seed wins', () => {
    expect(ids({ 1: 100, 2: 110 })).toContain('upset')
    expect(ids({ 1: 110, 2: 100 })).not.toContain('upset')
  })
  it('Photo Finish under 2 points; Blowout at 40 or more', () => {
    expect(ids({ 1: 100, 2: 98.01 })).toContain('photoFinish')
    expect(ids({ 1: 100, 2: 98 })).not.toContain('photoFinish')
    expect(ids({ 1: 140, 2: 100 })).toContain('blowout')
    expect(ids({ 1: 139.99, 2: 100 })).not.toContain('blowout')
  })
  it('Kicker Hero: the winner’s kicker outscored the margin', () => {
    expect(ids({ 1: 110, 2: 100 }, { kickerPoints: (r: number) => (r === 1 ? 12 : 3) })).toContain('kickerHero')
    expect(ids({ 1: 110, 2: 100 }, { kickerPoints: (r: number) => (r === 1 ? 9 : 30) })).not.toContain('kickerHero')
  })
  it('is provisional until decided, and nothing before kickoff or on a tie', () => {
    expect(gameAchievements({ ...base, teams: [1, 2], score: { 1: 100, 2: 110 }, decided: false })[0]!.provisional).toBe(true)
    expect(gameAchievements({ ...base, teams: [1, 2], score: { 1: 0, 2: 10 }, started: false })).toEqual([])
    expect(gameAchievements({ ...base, teams: [1, 2], score: { 1: 50, 2: 50 } })).toEqual([])
  })
})

describe('weekGames', () => {
  const bracket: BracketMatch[] = [
    { m: 1, r: 1, t1: 5, t2: 6 },
    { m: 2, r: 1, t1: 2, t2: 1 },
    { m: 3, r: 2, t1: 8, t2: null, t2_from: { w: 1 } },
  ]
  const input = (over: Partial<WeekGamesInput> = {}): WeekGamesInput => ({
    week: 16, firstWeek: 15, rounds: 3, leagueName: 'L', bracket, bowl: [7, 4], seeds: {},
    total: () => 0, toilet: { score: { 7: 0, 4: 0 }, decided: false, countedWeeks: [15, 16, 17] },
    plungerTeams: [], lineups: {}, slots: [], points: {}, started: false, stamped: false, stakes: {}, name, ...over,
  })

  it('says who a game is waiting on', () => {
    const g = weekGames(input())[0]!
    expect(g.teams).toEqual([8])
    expect(g.placeholders).toEqual(['Winner of T5 vs T6 (week 15 wild card)'])
    expect(g.feeds).toEqual([{ gameID: '15-wildcard-1', result: 'winner' }])
  })

  it('names each open Bowl Week spot by the game that fills it and its week', () => {
    const full: BracketMatch[] = [
      ...bracket,
      { m: 4, r: 2, t1: 3, t2: null, t2_from: { w: 2 } },
      { m: 5, r: 2, p: 5, t1: null, t2: null, t1_from: { l: 1 }, t2_from: { l: 2 } },
      { m: 6, r: 3, p: 1, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 } },
      { m: 7, r: 3, p: 3, t1: null, t2: null, t1_from: { l: 3 }, t2_from: { l: 4 } },
    ]
    const games = weekGames(input({ week: 17, bracket: full }))
    const note = (kind: string) => games.find((g) => g.kind === kind)!.placeholders
    expect(note('championship')).toEqual(['Winner of T8’s semifinal (week 16)', 'Winner of T3’s semifinal (week 16)'])
    expect(note('bronze')).toEqual(['Loser of T8’s semifinal (week 16)', 'Loser of T3’s semifinal (week 16)'])
    expect(note('plunger')).toEqual(['Loser of T5 vs T6 (week 15 wild card)', 'Loser of T2 vs T1 (week 15 wild card)'])
  })

  it('drops the Toilet Bowl from weeks that don’t count when the offer is void', () => {
    const g = weekGames(input({ toilet: { score: {}, decided: false, countedWeeks: [15] } }))
    expect(g.some((x) => x.kind === 'toilet')).toBe(false)
  })

  it('scores each Toilet Bowl leg on its own, up to this week', () => {
    const legs = [
      { week: 15, totals: { 7: 101.2, 4: 92.8 }, final: true },
      { week: 16, totals: { 7: 88, 4: 88 }, final: true },
      { week: 17, totals: { 7: 40.5, 4: 52 }, final: false },
    ]
    const at = (week: number) => weekGames(input({ week, toilet: { score: {}, decided: false, countedWeeks: [15, 16, 17], legs } })).find((g) => g.kind === 'toilet')!.legs
    expect(at(16)).toEqual([
      { week: 15, totals: { 7: 101.2, 4: 92.8 }, margin: 8.4, final: true, winner: 7 },
      { week: 16, totals: { 7: 88, 4: 88 }, margin: 0, final: true },
    ])
    expect(at(17)![2]).toEqual({ week: 17, totals: { 7: 40.5, 4: 52 }, margin: 11.5, final: false, leader: 4 })
  })

  it('names the escapee and the flushed once the Toilet Bowl is decided', () => {
    const g = weekGames(input({ week: 17, toilet: { score: { 7: 300, 4: 290 }, decided: true, onTheBowl: 4, countedWeeks: [15, 16, 17] }, started: true, stamped: true }))
    const toilet = g.find((x) => x.kind === 'toilet')!
    expect(toilet).toMatchObject({ winner: 7, loser: 4, decided: true })
    expect(toilet.escape).toBeUndefined()
  })
})
