/**
 * Assembles `CommandCenterInputs` for a player from a league context and runs
 * the projection — a port of FCApp `CommandCenterProjector`.
 */
import { DEFAULT_PRIOR_SOURCE, DEFAULT_TUNING, projectCommandCenter, type ProjectionTuning, type CommandCenterInputs, type CommandCenterProjection, type PriorSource } from '@core/CommandCenterProjection'
import { robustPace, type PaceWeek, type RobustPace } from '@core/RobustPace'
import { gameOpponent, gamesInWeek, weekLines, type TeamGameLine } from '@core/Schedule'
import type { SeasonProfile } from '@core/SeasonProfile'
import { played, scoreLine } from '@data/insightsModels'
import { playerPosition } from '@data/playerIndex'
import { statLines, statWeeks } from '../league/InSeasonData'
import type { LeagueContext } from '../league/LeagueContext'
import type { DefenseLookup } from './DefenseLookup'
import { buildLeagueScale, scaleFor, type LeagueScale } from './LeagueScale'

export class CommandCenterProjector {
  private readonly profilesBySleeper = new Map<string, SeasonProfile>()
  private readonly thisWeekLines: Record<string, TeamGameLine>
  private readonly averageImplied: number | undefined
  /** Players listed Out or Doubtful this week, by `team|position`, with their expected points a game. */
  private readonly sidelined = new Map<string, { id: string; expectedPoints: number }[]>()

  readonly leagueScale: LeagueScale

  /**
   * `leagueScale` defaults to one built from the context, once per projector.
   * `priorSeason` is last season's points per game by Sleeper id, in league
   * scoring, for the in-season last-season prior; it defaults to the context's.
   */
  constructor(
    readonly context: LeagueContext,
    readonly defense: DefenseLookup,
    leagueScale?: LeagueScale,
    readonly priorSeason: ReadonlyMap<string, number> = context.priorSeasonPointsPerGame,
  ) {
    this.leagueScale = leagueScale ?? buildLeagueScale(context)
    const byGSIS = new Map<string, SeasonProfile>()
    for (const p of context.seasonProfiles) if (!byGSIS.has(p.gsisID)) byGSIS.set(p.gsisID, p)
    for (const [gsis, sleeper] of Object.entries(context.sleeperIDsByGSIS)) {
      const profile = byGSIS.get(gsis)
      if (profile) this.profilesBySleeper.set(sleeper, profile)
    }
    this.thisWeekLines = weekLines(context.schedule, context.currentWeek)
    const implied = Object.values(this.thisWeekLines).map((l) => l.impliedTotal).filter((x): x is number => x !== undefined)
    this.averageImplied = implied.length ? implied.reduce((s, v) => s + v, 0) / implied.length : undefined
    for (const [gsis, report] of context.inSeason.practiceReports) {
      if (report.designation !== 'Out' && report.designation !== 'Doubtful') continue
      const id = context.sleeperIDsByGSIS[gsis]
      const player = id ? context.players.players[id] : undefined
      const team = id ? context.nflTeam(id) : undefined
      const expectedPoints = this.seasonExpectedPoints(gsis)
      if (!id || !player || !team || expectedPoints === undefined) continue
      const key = `${team}|${playerPosition(player)}`
      this.sidelined.set(key, [...(this.sidelined.get(key) ?? []), { id, expectedPoints }])
    }
    for (const list of this.sidelined.values()) list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  }

  /** His mean full-PPR expected points a game this season, from the usage file. */
  private seasonExpectedPoints(gsis: string): number | undefined {
    const all = this.context.inSeason.usage?.weeks(gsis).map((w) => w.expectedPoints).filter((x): x is number => x !== undefined) ?? []
    return all.length ? all.reduce((s, v) => s + v, 0) / all.length : undefined
  }

  /** The inputs, or `undefined` when the player is unknown to the pool. */
  inputs(id: string): CommandCenterInputs | undefined {
    const { context, defense } = this
    const player = context.players.players[id]
    if (!player) return undefined
    const position = playerPosition(player)
    const team = context.nflTeam(id)
    const profile = this.profilesBySleeper.get(id)
    const playedLines = statLines(context.inSeason, id).filter(played)
    // This season is Sleeper's lines, each played week scored in the league's
    // settings and run through the robust pace; when the stats season *is*
    // this season and Sleeper has nothing, the nflverse profile is this
    // season. The plain Sleeper mean is the last resort.
    const scoring = context.league.scoringSettings ?? {}
    const weekly: PaceWeek[] = statWeeks(context.inSeason).flatMap((week) => {
      const line = context.inSeason.weekStats.get(week)?.get(id)
      return line && played(line) ? [{ week, points: scoreLine(line, scoring).points }] : []
    })
    const sleeperPPG = context.sleeperPointsPerGame(id)
    const thisSeason: { ppg: number; raw: number; games: number; pace?: RobustPace } | undefined = (() => {
      const pace = robustPace(weekly)
      if (pace) return { ppg: pace.robustMean, raw: pace.rawMean, games: weekly.length, pace }
      if (sleeperPPG !== undefined) return { ppg: sleeperPPG, raw: sleeperPPG, games: playedLines.length }
      if (context.statsSeason === context.scheduleSeason && profile) {
        const p = robustPace(profile.weeks.map((w) => ({ week: w.week, points: w.points })))
        return { ppg: p?.robustMean ?? profile.pointsPerGame, raw: profile.pointsPerGame, games: profile.games, pace: p }
      }
      return undefined
    })()
    const lastSeason = context.statsSeason < context.scheduleSeason ? profile?.pointsPerGame : undefined

    let recentX: number | undefined
    let seasonX: number | undefined
    let xWeeks = 0
    const gsis = context.gsisIDsBySleeper.get(id)
    if (gsis !== undefined && context.inSeason.usage) {
      const all = context.inSeason.usage.weeks(gsis).map((w) => w.expectedPoints).filter((x): x is number => x !== undefined)
      xWeeks = all.length
      if (all.length) {
        seasonX = all.reduce((s, v) => s + v, 0) / all.length
        const recent = all.slice(-4)
        recentX = recent.reduce((s, v) => s + v, 0) / recent.length
      }
    }

    const teammatesOut = team ? (this.sidelined.get(`${team}|${position}`) ?? []).filter((t) => t.id !== id) : []

    const opponent = team ? this.thisWeekLines[team]?.opponent : undefined
    const cell = defense.cell(opponent, position)
    const average = defense.leagueAverage(position)
    const remaining: { allowed: number; average: number }[] = []
    if (team && average !== undefined) {
      for (const week of context.remainingWeeks) {
        if (week <= context.currentWeek) continue
        const game = gamesInWeek(context.schedule, week).find((g) => g.home === team || g.away === team)
        const opp = game && gameOpponent(game, team)
        const allowed = opp ? defense.cell(opp, position)?.perGame : undefined
        if (allowed !== undefined) remaining.push({ allowed, average })
      }
    }
    return {
      position,
      thisSeasonPointsPerGame: thisSeason?.ppg,
      thisSeasonGames: thisSeason?.games ?? 0,
      thisSeasonRawPointsPerGame: thisSeason?.raw,
      thisSeasonPace: thisSeason?.pace,
      lastSeasonPointsPerGame: lastSeason,
      priorSeasonPointsPerGame: this.priorSeason.get(id),
      replacementLine: position ? context.baselines[position]?.replacementLine : undefined,
      expectedPointsRecent: recentX,
      expectedPointsSeason: seasonX,
      expectedPointsWeeks: xWeeks,
      leagueScale: scaleFor(this.leagueScale, position),
      designation: context.practiceReport(id)?.designation,
      defenseMatchup: position === 'DEF' ? defense.defenseAgainst(opponent) : undefined,
      teamImpliedPoints: team ? this.thisWeekLines[team]?.impliedTotal : undefined,
      opponentImpliedPoints: opponent ? this.thisWeekLines[opponent]?.impliedTotal : undefined,
      averageImpliedPoints: this.averageImplied,
      positionAverage: position === 'DEF' ? defense.defenseByOffense.leagueAverage.DEF : undefined,
      opponentAllowedPerGame: cell?.perGame,
      leagueAverageAllowed: cell?.perGame !== undefined ? average : undefined,
      remainingOpponents: remaining,
      usageLoaded: context.inSeason.usage !== undefined,
      teammatesOutExpectedPoints: teammatesOut.length ? teammatesOut.reduce((s, t) => s + t.expectedPoints, 0) : undefined,
    }
  }

  project(id: string, priorSource: PriorSource = DEFAULT_PRIOR_SOURCE, tuning: ProjectionTuning = DEFAULT_TUNING): CommandCenterProjection | undefined {
    const inputs = this.inputs(id)
    return inputs ? projectCommandCenter(inputs, priorSource, tuning) : undefined
  }
}
