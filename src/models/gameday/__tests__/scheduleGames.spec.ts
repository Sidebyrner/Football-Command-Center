import { describe, expect, it } from 'vitest'
import { KickoffCalendar } from '@core/GameClock'
import type { ScheduleFile } from '@core/Schedule'
import type { LeagueContext } from '@models/league/LeagueContext'
import { gameClock, scheduleGames } from '../GameDayModel'

const schedule: ScheduleFile = {
  byWeek: {
    '12': [
      { home: 'DET', away: 'GB', kickoff: '2026-11-26', time: '12:30', homeScore: 27, awayScore: 20 },
      { home: 'KC', away: 'BUF', kickoff: '2026-11-29', time: '16:25', homeScore: null, awayScore: null },
      { home: 'LA', away: 'SF', kickoff: '2026-11-30', time: '20:15', homeScore: null, awayScore: null },
    ],
  },
}

const context = (nowISO: string) => ({
  currentWeek: 12, schedule, kickoffs: new KickoffCalendar(schedule), now: () => Date.parse(nowISO),
}) as unknown as LeagueContext

/** Game Day in a build without Sleeper's live scores: the week from the schedule file. */
describe('scheduleGames', () => {
  it('shows finals, games under way and upcoming kickoffs', () => {
    // Sunday 29 Nov, 22:00 UTC: KC–BUF kicked off at 16:25 ET (21:25 UTC).
    const games = scheduleGames(context('2026-11-29T22:00:00Z'))
    expect(games.map((g) => [g.away, g.home, g.status])).toEqual([
      ['GB', 'DET', 'complete'], ['BUF', 'KC', 'inProgress'], ['SF', 'LA', 'pregame'],
    ])
    expect(games[0]!.homeScore).toBe(27)
    expect(gameClock(games[0]!)).toBe('Final')
    expect(gameClock(games[1]!)).toBe('In progress')
    expect(games[2]!.startTime).toBeDefined()
  })

  it('never shows a score before the game could have finished (the demo\'s frozen clock)', () => {
    const known: ScheduleFile = { byWeek: { '12': [{ home: 'LA', away: 'SF', kickoff: '2026-11-30', time: '20:15', homeScore: 31, awayScore: 24 }] } }
    const before = scheduleGames({ currentWeek: 12, schedule: known, kickoffs: new KickoffCalendar(known), now: () => Date.parse('2026-11-29T22:00:00Z') } as unknown as LeagueContext)
    expect(before[0]!.status).toBe('pregame')
    expect(before[0]!.homeScore).toBeUndefined()
  })

  it('a bye week or a week without a schedule has no games', () => {
    expect(scheduleGames({ ...context('2026-11-29T22:00:00Z'), currentWeek: 13 } as unknown as LeagueContext)).toEqual([])
  })
})
