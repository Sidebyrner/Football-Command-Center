/**
 * The shipping projection (`DEFAULT_TUNING`) on reference inputs, one per
 * branch. FCCoreTests `ShippingProjectionTests` pins the same cases to the
 * same numbers and words, so the two engines can't drift apart.
 */
import { describe, expect, it } from 'vitest'
import { projectCommandCenter, type CommandCenterInputs } from '../CommandCenterProjection'

export const SHIPPING_CASES: Record<string, CommandCenterInputs> = {
  receiver: {
    position: 'WR', thisSeasonPointsPerGame: 12, thisSeasonGames: 4, replacementLine: 10,
    expectedPointsRecent: 12, expectedPointsSeason: 10, expectedPointsWeeks: 4, leagueScale: 1.1,
    designation: 'Questionable', teamImpliedPoints: 27, opponentImpliedPoints: 20, averageImpliedPoints: 22,
    opponentAllowedPerGame: 12, leagueAverageAllowed: 10, remainingOpponents: [{ allowed: 9, average: 10 }],
  },
  rookie: { position: 'RB', thisSeasonGames: 0, replacementLine: 14 },
  rookieOneGame: {
    position: 'RB', thisSeasonPointsPerGame: 20, thisSeasonGames: 1, replacementLine: 14,
    expectedPointsRecent: 15, expectedPointsSeason: 15, expectedPointsWeeks: 1, leagueScale: 1.2,
  },
  defense: { position: 'DEF', thisSeasonPointsPerGame: 8, thisSeasonGames: 3, positionAverage: 7, teamImpliedPoints: 24, opponentImpliedPoints: 17, averageImpliedPoints: 22 },
  out: { position: 'TE', thisSeasonPointsPerGame: 10, thisSeasonGames: 5, lastSeasonPointsPerGame: 9, designation: 'Out' },
  quarterback: { position: 'QB', thisSeasonPointsPerGame: 25, thisSeasonGames: 2, lastSeasonPointsPerGame: 20, priorSeasonPointsPerGame: 18, teamImpliedPoints: 30, averageImpliedPoints: 22, designation: 'Doubtful' },
  kicker: { position: 'K', thisSeasonPointsPerGame: 9, thisSeasonGames: 6, replacementLine: 7, teamImpliedPoints: 30, averageImpliedPoints: 22 },
  blendedPrior: {
    position: 'WR', thisSeasonPointsPerGame: 14, thisSeasonGames: 6, priorSeasonPointsPerGame: 10,
    expectedPointsRecent: 12, expectedPointsSeason: 12, expectedPointsWeeks: 6, leagueScale: 1,
  },
  roleBump: {
    position: 'RB', thisSeasonPointsPerGame: 12, thisSeasonGames: 4,
    expectedPointsRecent: 10, expectedPointsSeason: 10, expectedPointsWeeks: 4, leagueScale: 1, teammatesOutExpectedPoints: 8,
  },
}

describe('shipping projection', () => {
  const run = (name: string) => projectCommandCenter(SHIPPING_CASES[name]!)
  const summary = (name: string) => {
    const p = run(name)
    return { weekly: p.weekly, ros: p.restOfSeasonPerGame, pace: p.pace, factors: p.factors.map((f) => `${f.name} ${f.value.toFixed(4)}: ${f.detail}`) }
  }

  it('a receiver: xFP prior and blend, matchup, game environment, questionable', () => {
    expect(summary('receiver')).toEqual({
      weekly: 12, ros: 10.9, pace: 11.17, factors: [
        'Pace 11.3333: 12.0 this season over 4 games, regressed 67% toward 11.0 (his expected points, 10.0 × league scale 1.10)',
        'Expected points 11.0000: 50% toward his expected points in league scoring, 11.0',
        'Matchup 1.0500: opponent allows 12.0 pts/gm to his position against a 10.0 average',
        'Remaining schedule 0.9750: mean matchup factor over 1 remaining game',
        'Game environment 1.1364: team implied for 27.0 against a 22.0 average',
        'Availability 0.9000: listed Questionable on the injury report',
      ],
    })
  })

  it('a rookie with nothing to go on starts at a fifth of the replacement line', () => {
    expect(summary('rookie')).toEqual({
      weekly: 2.8, ros: 2.8, pace: 2.8, factors: [
        'Pace 2.8000: no line either season — 20% of the replacement line, 2.8',
        'Matchup 1.0000: no defense-vs-position for this opponent — no adjustment',
      ],
    })
    expect(summary('rookieOneGame')).toEqual({
      weekly: 11.4, ros: 11.4, pace: 11.36, factors: [
        'Pace 4.7111: 20.0 this season over 1 game, regressed 89% toward 2.8 (20% of the replacement line)',
        'Expected points 18.0000: 50% toward his expected points in league scoring, 18.0',
        'Matchup 1.0000: no defense-vs-position for this opponent — no adjustment',
      ],
    })
  })

  it('without a usage file the replacement line is used whole', () => {
    const p = projectCommandCenter({ position: 'WR', thisSeasonPointsPerGame: 20, thisSeasonGames: 8, replacementLine: 14, usageLoaded: false })
    expect(p.pace).toBe(17)
    expect(p.factors[0]!.detail).toBe('20.0 this season over 8 games, regressed 50% toward 14.0 (the replacement line)')
  })

  it('a team defense regresses to the position average and reads the opponent total', () => {
    expect(summary('defense')).toEqual({
      weekly: 8.9, ros: 7.3, pace: 7.27, factors: [
        'Pace 7.2727: 8.0 this season over 3 games, regressed 73% toward 7.0 (the position average)',
        'Matchup 1.0000: no defense-vs-position for this opponent — no adjustment',
        'Game environment 1.2273: opponent implied for 17.0 against a 22.0 average',
      ],
    })
  })

  it('Out projects zero this week but keeps his rest-of-season pace', () => {
    expect(summary('out')).toMatchObject({ weekly: 0, ros: 9.4, pace: 9.38 })
    expect(summary('out').factors.at(-1)).toBe('Availability 0.0000: listed Out on the injury report')
  })

  it('a quarterback: last season, 8 games to even, capped environment, Doubtful unchanged', () => {
    expect(summary('quarterback')).toEqual({
      weekly: 25.6, ros: 21, pace: 21, factors: [
        'Pace 21.0000: 25.0 this season over 2 games, regressed 80% toward 20.0 (last season)',
        'Matchup 1.0000: no defense-vs-position for this opponent — no adjustment',
        'Game environment 1.2182: team implied for 30.0 against a 22.0 average',
      ],
    })
  })

  it('a kicker keeps the whole replacement line and has no game environment', () => {
    expect(summary('kicker')).toEqual({
      weekly: 7.9, ros: 7.9, pace: 7.86, factors: [
        'Pace 7.8571: 9.0 this season over 6 games, regressed 57% toward 7.0 (the replacement line)',
        'Matchup 1.0000: no defense-vs-position for this opponent — no adjustment',
      ],
    })
  })

  it('once this season is the stats season, the prior blends last season with his expected points', () => {
    expect(summary('blendedPrior')).toEqual({
      weekly: 12.1, ros: 12.1, pace: 12.14, factors: [
        "Pace 12.2857: 14.0 this season over 6 games, regressed 57% toward 11.0 (50% last season's 10.0, 50% his expected points 12.0)",
        'Expected points 12.0000: 50% toward his expected points in league scoring, 12.0',
        'Matchup 1.0000: no defense-vs-position for this opponent — no adjustment',
      ],
    })
  })

  it('a running back whose teammate at his position is out gets a quarter of his expected points this week only', () => {
    expect(summary('roleBump')).toEqual({
      weekly: 12.3, ros: 10.3, pace: 10.33, factors: [
        'Pace 10.6667: 12.0 this season over 4 games, regressed 67% toward 10.0 (his expected points, 10.0 × league scale 1.00)',
        'Expected points 10.0000: 50% toward his expected points in league scoring, 10.0',
        'Role 2.0000: this week, 25% of the 8.0 expected points a game of teammates at his position listed Out or Doubtful',
        'Matchup 1.0000: no defense-vs-position for this opponent — no adjustment',
      ],
    })
    // Receivers and tight ends get no bump.
    expect(projectCommandCenter({ ...SHIPPING_CASES.roleBump!, position: 'WR' }).weekly).toBe(10.3)
  })
})
