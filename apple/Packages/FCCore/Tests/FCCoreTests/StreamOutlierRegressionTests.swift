import XCTest
@testable import FCCore

/// One fluky game can't move a stream projection much. Each player has a
/// plausible 5-game baseline; a 6th game of 3 targets, 3 catches, 70 yards,
/// 2 TDs (one from 50+ yards) is added to the season totals. Team volume grows
/// at the baseline pace and the recency share inputs are held, so the move
/// isolates the per-opportunity rates (TD and big-play shrinkage). Scored in
/// the league's own settings (whack-a-mole: 0.1/yd, 1/first down, 6/TD,
/// +1 30–39, +2 40+, +4/+8 long TDs). Inputs and pinned values are identical
/// to src/core/__tests__/streamOutlierRegression.spec.ts.
final class StreamOutlierRegressionTests: XCTestCase {
    private let maxMove = 1.5

    // Pinned measurements — must match the web port.
    private let wrBefore = 11.165749110609061, wrMove = 1.2518748923650342
    private let teBefore = 8.663528689085735, teMove = 1.0297675025403592
    private let rbBefore = 13.876816113452504, rbMove = 0.7769220715907537

    /// The outlier game's receiving line: 3 tgt, 3 rec, 70 yd, 3 first downs, 2 TD, one catch of 50+.
    private enum Outlier {
        static let targets = 3.0, receptions = 3.0, yards = 70.0, firstDowns = 3.0, touchdowns = 2.0
        static let long30 = 1.0, long40 = 1.0, long50 = 1.0
    }

    private func league() throws -> [String: Double] {
        let json = try JSONSerialization.jsonObject(with: Fixtures.data("scoring-whack-a-mole.json"))
        if let dict = json as? [String: Any], let nested = dict["scoring_settings"] as? [String: Double] { return nested }
        return try XCTUnwrap(json as? [String: Double])
    }

    func testWROneFlukyGameMovesProjectionLittle() throws {
        let base = WRCandidate(name: "Baseline WR", team: "KC", role: .boundary, opponent: "@MIA",
                               teamPassAttempts: 170, teamGames: 5, targetShareLast1: 0.2, targetShareLast3: 0.2,
                               roleConf: 0.8, statTargets: 35, receptions: 22, receivingYards: 290, firstDowns: 14,
                               touchdowns: 2, catches30: 2, catches40: 1, catches50: 0)
        var after = base
        after.teamPassAttempts = 204; after.teamGames = 6
        after.statTargets += Outlier.targets; after.receptions = base.receptions! + Outlier.receptions
        after.receivingYards += Outlier.yards; after.firstDowns = base.firstDowns! + Outlier.firstDowns
        after.touchdowns += Outlier.touchdowns
        after.catches30 += Outlier.long30; after.catches40 += Outlier.long40; after.catches50 += Outlier.long50
        let s = WRScoring.from(sleeperSettings: try league())
        let before = WRStreamEngine.project(base, scoring: s).expPts
        let moved = WRStreamEngine.project(after, scoring: s).expPts - before
        XCTAssertLessThanOrEqual(abs(moved), maxMove, "WR moved \(moved)")
        XCTAssertEqual(before, wrBefore, accuracy: 1e-6)
        XCTAssertEqual(moved, wrMove, accuracy: 1e-6)
    }

    func testTEOneFlukyGameMovesProjectionLittle() throws {
        let base = TECandidate(name: "Baseline TE", team: "KC", role: .seam, opponent: "@MIA",
                               teamPassAttempts: 170, teamGames: 5, targetShareLast1: 0.16, targetShareLast3: 0.16,
                               roleConf: 0.75, statTargets: 27, receptions: 19, receivingYards: 200, firstDowns: 11,
                               touchdowns: 1, catches30: 1, catches40: 0, catches50: 0)
        var after = base
        after.teamPassAttempts = 204; after.teamGames = 6
        after.statTargets += Outlier.targets; after.receptions = base.receptions! + Outlier.receptions
        after.receivingYards += Outlier.yards; after.firstDowns = base.firstDowns! + Outlier.firstDowns
        after.touchdowns += Outlier.touchdowns
        after.catches30 += Outlier.long30; after.catches40 += Outlier.long40; after.catches50 += Outlier.long50
        let s = TEScoring.from(sleeperSettings: try league())
        let before = TEStreamEngine.project(base, scoring: s).expPts
        let moved = TEStreamEngine.project(after, scoring: s).expPts - before
        XCTAssertLessThanOrEqual(abs(moved), maxMove, "TE moved \(moved)")
        XCTAssertEqual(before, teBefore, accuracy: 1e-6)
        XCTAssertEqual(moved, teMove, accuracy: 1e-6)
    }

    /// RB rushing in the 6th game is a normal baseline game: 15 carries, 63 yards, 4 first downs, no TD, no long run.
    func testRBOneFlukyGameMovesProjectionLittle() throws {
        let base = RBCandidate(name: "Baseline RB", team: "KC", role: .lead, opponent: "@MIA",
                               teamRushAttempts: 130, teamPassAttempts: 170, teamGames: 5,
                               carryShareLast1: 0.55, carryShareLast3: 0.55, targetShareLast1: 0.1, targetShareLast3: 0.1,
                               roleConf: 0.8, statCarries: 75, rushYards: 315, rushFirstDowns: 18, rushTouchdowns: 2,
                               runs30: 1, runs40: 0, runs50: 0, statTargets: 15, receptions: 12, receivingYards: 90,
                               receivingFirstDowns: 4, receivingTouchdowns: 0)
        var after = base
        after.teamRushAttempts = 156; after.teamPassAttempts = 204; after.teamGames = 6
        after.statCarries = 90; after.rushYards = 378; after.rushFirstDowns = 22
        after.statTargets += Outlier.targets; after.receptions = base.receptions! + Outlier.receptions
        after.receivingYards += Outlier.yards
        after.receivingFirstDowns = base.receivingFirstDowns! + Outlier.firstDowns
        after.receivingTouchdowns += Outlier.touchdowns
        let s = RBScoring.from(sleeperSettings: try league())
        let before = RBStreamEngine.project(base, scoring: s).expPts
        let moved = RBStreamEngine.project(after, scoring: s).expPts - before
        XCTAssertLessThanOrEqual(abs(moved), maxMove, "RB moved \(moved)")
        XCTAssertEqual(before, rbBefore, accuracy: 1e-6)
        XCTAssertEqual(moved, rbMove, accuracy: 1e-6)
    }
}
