import Foundation
import FCCore
import FCData

/// Converts nflverse expected fantasy points into this league's scoring, one
/// factor per position.
///
/// xFP is ffopportunity's `total_fantasy_points_exp`: full PPR (1 per catch,
/// 0.1 per yard, 6 per TD, no bonuses). A 0-PPR league with first-down and
/// long-play bonuses scores the same usage differently, so raw xFP can't be a
/// level. The scale is the ratio over every player-week at the position this
/// season that has both a played Sleeper line and an xFP row:
///
///     leagueScale(pos) = Σ league points ÷ Σ xFP
///
/// Built once per context, like `DefenseLookup`.
///
/// TODO(robust-pace phase 2): score nflverse's expected component columns
/// (`rec_yards_gained_exp`, `rec_first_down_exp`, `rec_touchdown_exp`, …)
/// directly in league settings instead of scaling the PPR total.
public struct LeagueScale: Sendable {
    public let byPosition: [Position: Double]
    /// Player-weeks behind each factor.
    public let playerWeeks: [Position: Int]

    public static let empty = LeagueScale(byPosition: [:], playerWeeks: [:])

    public init(byPosition: [Position: Double], playerWeeks: [Position: Int]) {
        self.byPosition = byPosition
        self.playerWeeks = playerWeeks
    }

    public func scale(_ position: Position?) -> Double? {
        position.flatMap { byPosition[$0] }
    }

    public static func build(context: LeagueContext) -> LeagueScale {
        guard let usage = context.inSeason.usage else { return .empty }
        let scoring = context.league.scoringSettings ?? [:]
        let gsisBySleeper = context.gsisIDsBySleeper
        var xfpByGSIS: [String: [Int: Double]] = [:]
        func xfp(_ gsis: String, week: Int) -> Double? {
            if let cached = xfpByGSIS[gsis] { return cached[week] }
            var byWeek: [Int: Double] = [:]
            for w in usage.weeks(for: gsis) { if let x = w.expectedPoints { byWeek[w.week] = x } }
            xfpByGSIS[gsis] = byWeek
            return byWeek[week]
        }
        var points: [Position: Double] = [:]
        var expected: [Position: Double] = [:]
        var count: [Position: Int] = [:]
        for (week, lines) in context.inSeason.weekStats {
            for (id, line) in lines {
                guard line.played, let position = context.players[id]?.position ?? line.position,
                      let gsis = gsisBySleeper[id], let x = xfp(gsis, week: week) else { continue }
                points[position, default: 0] += line.score(scoring: scoring).points
                expected[position, default: 0] += x
                count[position, default: 0] += 1
            }
        }
        var out: [Position: Double] = [:]
        for (position, x) in expected where x > 0 { out[position] = (points[position] ?? 0) / x }
        return LeagueScale(byPosition: out, playerWeeks: count)
    }
}
