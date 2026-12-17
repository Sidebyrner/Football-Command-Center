import { describe, expect, it } from 'vitest'
import type { NflGame } from '../espn'
import type { PlayHit } from '../plays'
import { ballSpot, describeGame, fieldX, orderGames, sceneFor, sceneKind } from '../field'

const game = (over: Partial<NflGame> = {}): NflGame => ({
  eventID: '1', home: 'LAC', away: 'SF', teamIDs: {}, score: { LAC: 10, SF: 7 }, state: 'in', detail: '8:41 - 3rd', ...over,
})

const hit = (over: Partial<PlayHit>): PlayHit => ({
  key: 'k', eventID: '1', playID: 'p', playerID: '4984', rosterID: 1, role: 'receiver', line: '', stats: {}, estimate: 0,
  size: 'medium', touchdown: false, turnover: false, redZone: false, sequence: 1, text: '', yards: 0, ...over,
})

describe('the field', () => {
  it('puts the home team attacking to the right', () => {
    expect(fieldX(game(), 'LAC', 35)).toBe(15) // LAC at the SF 35
    expect(fieldX(game(), 'SF', 35)).toBe(-15) // SF at the LAC 35
    expect(fieldX(game(), 'LAC', 80)).toBe(-30) // LAC at its own 20
    expect(fieldX(game(), 'LAC', undefined)).toBeUndefined()
  })

  it('spots the ball and the line to gain from the scoreboard', () => {
    const g = game({ situation: { possession: 'SF', yardsToEndzone: 22, distance: 6, isRedZone: false, downDistanceText: '2nd & 6 at LAC 22' } })
    expect(ballSpot(g)).toEqual({ possession: 'SF', ballX: -28, firstDownX: -34, redZone: false, text: '2nd & 6 at LAC 22' })
    // Goal to go: no first-down line.
    expect(ballSpot(game({ situation: { possession: 'LAC', yardsToEndzone: 4, distance: 4, isRedZone: true } })).firstDownX).toBeUndefined()
  })

  it('falls back to where the latest play ended', () => {
    expect(ballSpot(game(), hit({ offense: 'LAC', endToGo: 18 }))).toEqual({ possession: 'LAC', ballX: 32, redZone: true })
    expect(ballSpot(game())).toEqual({ redZone: false })
  })

  it('tells passes, runs, kicks, sacks and turnovers apart', () => {
    expect(sceneKind({ role: 'receiver', turnover: false, text: 'J.Herbert pass deep left to L.McConkey for 32 yards' })).toBe('pass')
    expect(sceneKind({ role: 'rusher', turnover: false, text: 'O.Hampton up the middle to LAC 40 for 5 yards' })).toBe('run')
    expect(sceneKind({ role: 'kicker', turnover: false, text: 'C.Dicker 48 yard field goal is GOOD' })).toBe('kick')
    expect(sceneKind({ role: 'passer', turnover: false, text: 'J.Herbert sacked at LAC 30 for -8 yards' })).toBe('sack')
    expect(sceneKind({ role: 'passer', turnover: true, text: 'J.Herbert pass INTERCEPTED by D.Lenoir' })).toBe('turnover')
  })

  it('draws a touchdown catch into the end zone', () => {
    const s = sceneFor(hit({ offense: 'LAC', startToGo: 58, endToGo: 0, touchdown: true, text: 'pass deep to X for 58 yards, TOUCHDOWN' }), game())
    expect(s).toMatchObject({ kind: 'pass', fromX: -8, toX: 55, team: 'LAC', touchdown: true })
  })

  it('spots an interception for the team that threw it', () => {
    // SF picks it off: ESPN credits the play to SF; LAC snapped it at the SF 40.
    const s = sceneFor(hit({ offense: 'SF', turnover: true, startToGo: 40, endToGo: 70, text: 'pass INTERCEPTED' }), game())
    expect(s).toMatchObject({ kind: 'turnover', fromX: 10, toX: 20, team: 'SF' })
  })

  it('sends a field goal through the posts the kicking team attacks', () => {
    expect(sceneFor(hit({ role: 'kicker', offense: 'SF', startToGo: 30, endToGo: 30, text: '48 yard field goal is GOOD' }), game())).toMatchObject({ kind: 'kick', fromX: -20, toX: -60 })
  })

  it('keeps a play with no spot still', () => {
    expect(sceneFor(hit({ offense: 'LAC', text: 'Timeout' }), game())).toMatchObject({ kind: 'other', fromX: 0, toX: 0 })
  })

  it('puts red-zone games first and finished ones last', () => {
    const order = orderGames([
      game({ eventID: 'post', state: 'post' }),
      game({ eventID: 'pre', state: 'pre' }),
      game({ eventID: 'in' }),
      game({ eventID: 'red', situation: { possession: 'SF', yardsToEndzone: 9, isRedZone: true } }),
    ]).map((g) => g.eventID)
    expect(order).toEqual(['red', 'in', 'pre', 'post'])
  })

  it('says where the ball is', () => {
    const g = game({ situation: { possession: 'SF', yardsToEndzone: 9, isRedZone: true, downDistanceText: '1st & Goal at LAC 9' } })
    expect(describeGame(g, ballSpot(g))).toBe('SF @ LAC, SF 7, LAC 10, 8:41 - 3rd. SF ball, 1st & Goal at LAC 9, in the red zone.')
  })
})
