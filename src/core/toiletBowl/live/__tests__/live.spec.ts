import { describe, expect, it } from 'vitest'
import { parsePlays, parseScoreboard, sleeperTeam, toGo, type NflGame } from '../espn'
import { classifyPlay, playCredits, sizeFor, sleeperBursts, type WatchedPlayer } from '../plays'
import scoreboard from '../__fixtures__/scoreboard-final.json'
import noCar from '../__fixtures__/plays-401873115.json'
import houWas from '../__fixtures__/plays-401873113.json'
import minNe from '../__fixtures__/plays-401873109.json'
import scoring from '../__fixtures__/league-scoring.json'

// Recorded from ESPN's public feeds, week 14 of 2026, trimmed to the fields the
// hub reads. Expectations are worked by hand under the league's own scoring.

const games = parseScoreboard(scoreboard)!
const game = (short: string) => games.find((g) => `${g.away} @ ${g.home}` === short)!
const plays = (raw: unknown, g: NflGame) => parsePlays(raw, g)!.plays
const byType = (list: ReturnType<typeof plays>, type: string) => list.find((p) => p.type === type)!

const NO_CAR = plays(noCar, game('NO @ CAR'))
const HOU_WAS = plays(houWas, game('HOU @ WAS'))
const MIN_NE = plays(minNe, game('MIN @ NE'))

const W = (id: string, rosterID: number, espnID: string, team: string): WatchedPlayer => ({ id, rosterID, espnID, team, isDefense: false })
const D = (team: string, rosterID: number): WatchedPlayer => ({ id: team, rosterID, team, isDefense: true })
const hitFor = (play: Parameters<typeof classifyPlay>[0], w: WatchedPlayer) => classifyPlay(play, [w], scoring).find((h) => h.playerID === w.id)

describe('the scoreboard', () => {
  it('reads every game with Sleeper team codes', () => {
    expect(games).toHaveLength(3)
    const g = game('HOU @ WAS')
    expect(g.home).toBe('WAS') // ESPN says WSH
    expect(g.score).toEqual({ WAS: 22, HOU: 19 })
    expect(g.state).toBe('post')
    expect(g.teamIDs['34']).toBe('HOU')
  })

  it('reads a live game’s spot', () => {
    const live = structuredClone(scoreboard) as typeof scoreboard & { events: { competitions: Record<string, unknown>[] }[] }
    const comp = live.events[0]!.competitions[0]!
    ;(comp.status as { type: { state: string } }).type.state = 'in'
    comp.situation = { possession: '17', down: 2, distance: 7, possessionText: 'MIN 18', downDistanceText: '2nd & 7 at MIN 18', isRedZone: true, lastPlay: { id: '42', text: 'Run for 3' } }
    const g = parseScoreboard(live)!.find((x) => x.eventID === '401873109')!
    expect(g.situation).toMatchObject({ possession: 'NE', down: 2, yardsToEndzone: 18, isRedZone: true, lastPlayID: '42' })
  })

  it('says unavailable for anything else', () => {
    expect(parseScoreboard(undefined)).toBeUndefined()
    expect(parseScoreboard({ events: 'no' })).toBeUndefined()
    expect(parseScoreboard({ events: [{ id: '1', competitions: [{ competitors: [{ homeAway: 'home' }] }] }] })).toBeUndefined()
    expect(parseScoreboard({ events: [{ id: '1', competitions: [{ status: { type: { state: 'weird' } }, competitors: [
      { homeAway: 'home', team: { id: '1', abbreviation: 'A' } }, { homeAway: 'away', team: { id: '2', abbreviation: 'B' } }] }] }] })).toBeUndefined()
  })

  it('spells teams and spots', () => {
    expect(sleeperTeam('wsh')).toBe('WAS')
    expect(toGo('KC 35', 'KC')).toBe(65)
    expect(toGo('KC 35', 'BUF')).toBe(35)
    expect(toGo('50', 'KC')).toBe(50)
    expect(toGo('nonsense', 'KC')).toBeUndefined()
  })
})

describe('the plays feed', () => {
  it('reads plays oldest first, with both teams and the players by ESPN id', () => {
    const td = byType(NO_CAR, 'Passing Touchdown')
    expect(td).toMatchObject({ offense: 'CAR', defense: 'NO', yards: 58, scoring: true, pat: 'good', turnover: false })
    expect(td.participants).toContainEqual({ espnID: '4685720', role: 'passer' })
    expect(NO_CAR.map((p) => p.sequence)).toEqual([...NO_CAR.map((p) => p.sequence)].sort((a, b) => a - b))
  })

  it('credits a turnover to the team that took the ball', () => {
    const pick = byType(NO_CAR, 'Pass Interception Return')
    expect(pick).toMatchObject({ turnover: true, offense: 'NO', defense: 'CAR' })
    const fumble = byType(MIN_NE, 'Fumble Recovery (Opponent)')
    expect(fumble).toMatchObject({ turnover: true, offense: 'MIN', defense: 'NE' })
  })

  it('says unavailable for a changed payload', () => {
    const g = game('NO @ CAR')
    expect(parsePlays({ items: [] }, g)).toBeUndefined() // no count
    expect(parsePlays({ count: 1, items: [{ id: '1' }] }, g)).toBeUndefined() // no type
    expect(parsePlays('<html>', g)).toBeUndefined()
  })
})

describe('what a play is worth', () => {
  const young = W('young', 4, '4685720', 'CAR')
  const tremble = W('tremble', 7, '4372780', 'CAR')
  const kickerCAR = W('fitz', 4, '4568263', 'CAR')

  it('a 58-yd TD pass, both ends, and the kick', () => {
    const td = byType(NO_CAR, 'Passing Touchdown')
    // 58 × 0.05 + first down 1 + 40-yd completion 2 + TD 6 + 50-yd TD 8
    expect(hitFor(td, young)).toMatchObject({ estimate: 19.9, size: 'big', touchdown: true, line: '58-yd TD pass' })
    // 58 × 0.1 + 40-yd catch 2 + first down 1 + TD 6 + 50-yd TD 8 (no points a catch)
    expect(hitFor(td, tremble)).toMatchObject({ estimate: 22.8, size: 'big', line: '58-yd TD catch' })
    // Extra point 4
    expect(hitFor(td, kickerCAR)).toMatchObject({ estimate: 4, size: 'medium', line: 'Extra point' })
  })

  it('a 1-yd TD run is big for the touchdown, not the yards', () => {
    expect(hitFor(byType(NO_CAR, 'Rushing Touchdown'), W('hubbard', 4, '4241416', 'CAR'))).toMatchObject({ estimate: 7.1, size: 'big', line: '1-yd TD run' })
  })

  it('a 7-yd run for a first down is small; the tackle counts for an IDP', () => {
    const run = byType(NO_CAR, 'Rush')
    expect(hitFor(run, W('hubbard', 4, '4241416', 'CAR'))).toMatchObject({ estimate: 1.7, size: 'small' })
    expect(hitFor(run, W('riley', 7, '4428350', 'NO'))).toMatchObject({ estimate: 2, role: 'defender', line: 'Tackle' })
  })

  it('an interception: big against the passer, big for the picker and the defence', () => {
    const pick = byType(NO_CAR, 'Pass Interception Return')
    expect(hitFor(pick, W('rattler', 7, '4426339', 'NO'))).toMatchObject({ estimate: -5, size: 'big', turnover: true, line: 'Interception thrown' })
    expect(hitFor(pick, W('picker', 4, '4697636', 'CAR'))).toMatchObject({ estimate: 5, size: 'big', line: 'Interception' })
    expect(hitFor(pick, D('CAR', 4))).toMatchObject({ estimate: 8, size: 'big', role: 'defense' })
    expect(hitFor(pick, D('NO', 7))).toBeUndefined()
  })

  it('a sack: medium against his QB, worth 5 to the sacker, 2 to the defence', () => {
    const sack = byType(NO_CAR, 'Sack')
    expect(hitFor(sack, W('rattler', 7, '4426339', 'NO'))).toMatchObject({ estimate: -1, size: 'medium', line: 'Sacked for 1' })
    expect(hitFor(sack, W('umanmielen', 4, '4429166', 'CAR'))).toMatchObject({ estimate: 5, size: 'medium' })
    expect(hitFor(sack, D('CAR', 4))).toMatchObject({ estimate: 2, size: 'small' })
  })

  it('a 55-yd field goal and a lost fumble', () => {
    expect(hitFor(byType(HOU_WAS, 'Field Goal Good'), W('fairbairn', 4, '2971573', 'HOU'))).toMatchObject({ estimate: 18, size: 'big', line: '55-yd field goal' })
    const fumble = byType(MIN_NE, 'Fumble Recovery (Opponent)')
    expect(hitFor(fumble, W('cousins', 7, '14880', 'MIN'))).toMatchObject({ estimate: -8, size: 'big', line: 'Fumble lost' })
    expect(hitFor(fumble, D('NE', 4))).toMatchObject({ estimate: 5, size: 'big' })
  })

  it('a short catch is small, but one that reaches the red zone is medium', () => {
    expect(hitFor(byType(NO_CAR, 'Pass Reception'), W('coker', 4, '4695883', 'CAR'))).toMatchObject({ estimate: 2.6, size: 'small', redZone: false })
    expect(hitFor(byType(HOU_WAS, 'Pass Reception'), W('collins', 4, '4258173', 'HOU'))).toMatchObject({ estimate: 2.1, size: 'medium', redZone: true })
  })

  it('an incompletion costs the passer a point; a penalty play credits no one', () => {
    expect(hitFor(byType(NO_CAR, 'Pass Incompletion'), W('rattler', 7, '4426339', 'NO'))).toMatchObject({ estimate: -1, size: 'small' })
    expect(playCredits(byType(NO_CAR, 'Penalty')).size).toBe(0)
  })

  it('players not in the play get nothing', () => {
    expect(classifyPlay(byType(NO_CAR, 'Passing Touchdown'), [W('someone', 4, '1', 'CAR')], scoring)).toEqual([])
  })

  it('hits carry a stable key, so the same play is one hit', () => {
    const td = byType(NO_CAR, 'Passing Touchdown')
    expect(hitFor(td, young)!.key).toBe(`401873115:${td.id}:young`)
  })
})

describe('sizes', () => {
  it('by points, either way', () => {
    expect(sizeFor(2.9)).toBe('small')
    expect(sizeFor(3)).toBe('medium')
    expect(sizeFor(-4)).toBe('medium')
    expect(sizeFor(6)).toBe('big')
    expect(sizeFor(0.5, { touchdown: true })).toBe('big')
    expect(sizeFor(0, { turnover: true })).toBe('big')
    expect(sizeFor(1, { medium: true })).toBe('medium')
  })

  it('Sleeper’s fallback sizes each player’s change, biggest first, ignoring rounding', () => {
    const watched = [{ id: 'a', rosterID: 4 }, { id: 'b', rosterID: 7 }, { id: 'c', rosterID: 7 }, { id: 'd', rosterID: 4 }]
    const bursts = sleeperBursts({ a: 10, b: 3, c: 5, d: 1 }, { a: 18.4, b: 4.2, c: 5.004, d: -3 }, watched)
    expect(bursts).toEqual([
      { playerID: 'a', rosterID: 4, delta: 8.4, size: 'big' },
      { playerID: 'd', rosterID: 4, delta: -4, size: 'medium' },
      { playerID: 'b', rosterID: 7, delta: 1.2, size: 'small' },
    ])
  })
})
