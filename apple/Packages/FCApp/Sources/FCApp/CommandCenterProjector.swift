import Foundation
import FCCore
import FCData

/// Assembles `CommandCenterInputs` for a rostered player from a league context
/// and runs the projection. Every input's source is the context's own: Sleeper
/// lines this season, the nflverse profile for last season, the usage file for
/// expected points, the defense lookup for matchups, the schedule's betting
/// lines for game environment, and the official injury report.
public struct CommandCenterProjector: Sendable {
    public let context: LeagueContext
    public let defense: DefenseLookup
    public let leagueScale: LeagueScale

    private let profilesBySleeper: [String: SeasonProfile]
    private let gsisBySleeper: [String: String]
    private let thisWeekLines: [String: TeamGameLine]
    private let averageImplied: Double?
    /// Players listed Out or Doubtful this week, by team and position, with
    /// their expected points a game, in id order.
    private let sidelined: [SidelinedKey: [(id: String, expectedPoints: Double)]]

    private struct SidelinedKey: Hashable {
        let team: String
        let position: Position?
    }

    /// `leagueScale` defaults to one built from the context, once per projector.
    public init(context: LeagueContext, defense: DefenseLookup, leagueScale: LeagueScale? = nil) {
        self.context = context
        self.defense = defense
        self.leagueScale = leagueScale ?? LeagueScale.build(context: context)
        let byGSIS = Dictionary(context.seasonProfiles.map { ($0.gsisID, $0) }, uniquingKeysWith: { first, _ in first })
        profilesBySleeper = context.sleeperIDsByGSIS.reduce(into: [:]) { out, pair in
            if let profile = byGSIS[pair.key] { out[pair.value] = profile }
        }
        gsisBySleeper = context.gsisIDsBySleeper
        thisWeekLines = GameLines.week(context.schedule, week: context.currentWeek)
        let implied = thisWeekLines.values.compactMap(\.impliedTotal)
        averageImplied = implied.isEmpty ? nil : implied.reduce(0, +) / Double(implied.count)
        var sidelined: [SidelinedKey: [(id: String, expectedPoints: Double)]] = [:]
        for (gsis, report) in context.inSeason.practiceReports where report.designation == .out || report.designation == .doubtful {
            guard let id = context.sleeperIDsByGSIS[gsis], let player = context.players[id],
                  let team = context.nflTeam(of: id),
                  let expectedPoints = Self.seasonExpectedPoints(context, gsis: gsis) else { continue }
            sidelined[SidelinedKey(team: team, position: player.position), default: []].append((id, expectedPoints))
        }
        self.sidelined = sidelined.mapValues { $0.sorted { $0.id < $1.id } }
    }

    /// His mean full-PPR expected points a game this season, from the usage file.
    private static func seasonExpectedPoints(_ context: LeagueContext, gsis: String) -> Double? {
        guard let usage = context.inSeason.usage else { return nil }
        let all = usage.weeks(for: gsis).compactMap(\.expectedPoints)
        return all.isEmpty ? nil : all.reduce(0, +) / Double(all.count)
    }

    /// The inputs, or `nil` when the player is unknown to the pool.
    public func inputs(for id: String) -> CommandCenterInputs? {
        guard let player = context.players[id] else { return nil }
        let position = player.position
        let team = context.nflTeam(of: id)
        let profile = profilesBySleeper[id]
        let played = context.inSeason.statLines(sleeperID: id).filter(\.played)

        // This season is Sleeper's lines, each played week scored in the
        // league's settings and run through the robust pace; when the stats
        // season *is* this season and Sleeper has nothing, the nflverse
        // profile is this season. The plain Sleeper mean is the last resort.
        let weekly = context.inSeason.weeklyPoints(sleeperID: id, scoring: context.league.scoringSettings ?? [:])
        let thisSeason: (ppg: Double, raw: Double, games: Int, pace: RobustPace?)? = {
            if let pace = RobustPace.compute(weekly) { return (pace.robustMean, pace.rawMean, weekly.count, pace) }
            if let sleeperPPG = context.sleeperPointsPerGame(id) { return (sleeperPPG, sleeperPPG, played.count, nil) }
            if context.statsSeason == context.scheduleSeason, let profile {
                let pace = RobustPace.compute(profile.weeks)
                return (pace?.robustMean ?? profile.pointsPerGame, profile.pointsPerGame, profile.games, pace)
            }
            return nil
        }()
        let lastSeason: Double? = context.statsSeason < context.scheduleSeason ? profile?.pointsPerGame : nil

        var recentX: Double?
        var seasonX: Double?
        var xWeeks = 0
        if let gsis = gsisBySleeper[id], let usage = context.inSeason.usage {
            let all = usage.weeks(for: gsis).compactMap(\.expectedPoints)
            xWeeks = all.count
            if !all.isEmpty {
                seasonX = all.reduce(0, +) / Double(all.count)
                let recent = Array(all.suffix(4))
                recentX = recent.reduce(0, +) / Double(recent.count)
            }
        }

        let teammatesOut = team.map { (sidelined[SidelinedKey(team: $0, position: position)] ?? []).filter { $0.id != id } } ?? []

        let opponent = team.flatMap { thisWeekLines[$0]?.opponent }
        let cell = defense.cell(defense: opponent, position: position)
        let average = defense.leagueAverage(position: position)

        var remaining: [(allowed: Double, average: Double)] = []
        if let team, let average {
            for week in context.remainingWeeks where week > context.currentWeek {
                guard let game = context.schedule.games(week: week).first(where: { $0.home == team || $0.away == team }),
                      let opponent = game.opponent(of: team),
                      let allowed = defense.cell(defense: opponent, position: position)?.perGame else { continue }
                remaining.append((allowed, average))
            }
        }

        return CommandCenterInputs(
            position: position,
            thisSeasonPointsPerGame: thisSeason?.ppg,
            thisSeasonGames: thisSeason?.games ?? 0,
            thisSeasonRawPointsPerGame: thisSeason?.raw,
            thisSeasonPace: thisSeason?.pace,
            lastSeasonPointsPerGame: lastSeason,
            replacementLine: position.flatMap { context.baselines[$0]?.replacementLine },
            expectedPointsRecent: recentX,
            expectedPointsSeason: seasonX,
            expectedPointsWeeks: xWeeks,
            leagueScale: leagueScale.scale(position),
            opponentAllowedPerGame: cell?.perGame,
            leagueAverageAllowed: cell?.perGame != nil ? average : nil,
            remainingOpponents: remaining,
            priorSeasonPointsPerGame: context.priorSeasonPointsPerGame[id],
            designation: context.practiceReport(sleeperID: id)?.designation,
            teamImpliedPoints: team.flatMap { thisWeekLines[$0]?.impliedTotal },
            opponentImpliedPoints: opponent.flatMap { thisWeekLines[$0]?.impliedTotal },
            averageImpliedPoints: averageImplied,
            defenseMatchup: position == .def ? defense.defenseAgainst(offense: opponent) : nil,
            positionAverage: position == .def ? defense.defenseByOffense.leagueAverage[.def] : nil,
            usageLoaded: context.inSeason.usage != nil,
            teammatesOutExpectedPoints: teammatesOut.isEmpty ? nil : teammatesOut.reduce(0) { $0 + $1.expectedPoints }
        )
    }

    public func project(
        _ id: String,
        priorSource: CommandCenterProjection.PriorSource = CommandCenterProjection.priorSource,
        tuning: ProjectionTuning = .shipping
    ) -> CommandCenterProjection? {
        inputs(for: id).map { CommandCenterProjection.project($0, priorSource: priorSource, tuning: tuning) }
    }
}
