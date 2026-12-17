import XCTest
@testable import FCCore

/// The shipping projection (`ProjectionTuning.shipping`) on reference inputs,
/// one per branch. The web package's `shippingProjection.spec.ts` pins the
/// same cases to the same numbers and words, so the two engines can't drift.
final class ShippingProjectionTests: XCTestCase {
    private func summary(_ inputs: CommandCenterInputs) -> (weekly: Double?, ros: Double?, pace: Double?, factors: [String]) {
        let p = CommandCenterProjection.project(inputs)
        return (p.weekly, p.restOfSeasonPerGame, p.pace,
                p.factors.map { "\($0.name) \(String(format: "%.4f", $0.value)): \($0.detail)" })
    }

    private func assertSummary(
        _ inputs: CommandCenterInputs, weekly: Double, ros: Double, pace: Double, factors: [String],
        file: StaticString = #filePath, line: UInt = #line
    ) {
        let s = summary(inputs)
        XCTAssertEqual(s.weekly, weekly, file: file, line: line)
        XCTAssertEqual(s.ros, ros, file: file, line: line)
        XCTAssertEqual(s.pace, pace, file: file, line: line)
        XCTAssertEqual(s.factors, factors, file: file, line: line)
    }

    func testReceiver() {
        assertSummary(
            CommandCenterInputs(
                position: .wr, thisSeasonPointsPerGame: 12, thisSeasonGames: 4, lastSeasonPointsPerGame: nil,
                replacementLine: 10, expectedPointsRecent: 12, expectedPointsSeason: 10, expectedPointsWeeks: 4,
                leagueScale: 1.1, opponentAllowedPerGame: 12, leagueAverageAllowed: 10,
                remainingOpponents: [(allowed: 9, average: 10)], designation: .questionable,
                teamImpliedPoints: 27, opponentImpliedPoints: 20, averageImpliedPoints: 22
            ),
            weekly: 12, ros: 10.9, pace: 11.17, factors: [
                "Pace 11.3333: 12.0 this season over 4 games, regressed 67% toward 11.0 (his expected points, 10.0 × league scale 1.10)",
                "Expected points 11.0000: 50% toward his expected points in league scoring, 11.0",
                "Matchup 1.0500: opponent allows 12.0 pts/gm to his position against a 10.0 average",
                "Remaining schedule 0.9750: mean matchup factor over 1 remaining game",
                "Game environment 1.1364: team implied for 27.0 against a 22.0 average",
                "Availability 0.9000: listed Questionable on the injury report",
            ]
        )
    }

    func testRookie() {
        assertSummary(
            CommandCenterInputs(
                position: .rb, thisSeasonPointsPerGame: nil, thisSeasonGames: 0, lastSeasonPointsPerGame: nil,
                replacementLine: 14, expectedPointsRecent: nil, expectedPointsSeason: nil,
                opponentAllowedPerGame: nil, leagueAverageAllowed: nil
            ),
            weekly: 2.8, ros: 2.8, pace: 2.8, factors: [
                "Pace 2.8000: no line either season — 20% of the replacement line, 2.8",
                "Matchup 1.0000: no defense-vs-position for this opponent — no adjustment",
            ]
        )
        assertSummary(
            CommandCenterInputs(
                position: .rb, thisSeasonPointsPerGame: 20, thisSeasonGames: 1, lastSeasonPointsPerGame: nil,
                replacementLine: 14, expectedPointsRecent: 15, expectedPointsSeason: 15, expectedPointsWeeks: 1,
                leagueScale: 1.2, opponentAllowedPerGame: nil, leagueAverageAllowed: nil
            ),
            weekly: 11.4, ros: 11.4, pace: 11.36, factors: [
                "Pace 4.7111: 20.0 this season over 1 game, regressed 89% toward 2.8 (20% of the replacement line)",
                "Expected points 18.0000: 50% toward his expected points in league scoring, 18.0",
                "Matchup 1.0000: no defense-vs-position for this opponent — no adjustment",
            ]
        )
    }

    func testNoUsageFileUsesTheWholeReplacementLine() {
        let p = CommandCenterProjection.project(CommandCenterInputs(
            position: .wr, thisSeasonPointsPerGame: 20, thisSeasonGames: 8, lastSeasonPointsPerGame: nil,
            replacementLine: 14, expectedPointsRecent: nil, expectedPointsSeason: nil,
            opponentAllowedPerGame: nil, leagueAverageAllowed: nil, usageLoaded: false
        ))
        XCTAssertEqual(p.pace, 17)
        XCTAssertEqual(p.factors.first?.detail, "20.0 this season over 8 games, regressed 50% toward 14.0 (the replacement line)")
    }

    func testDefense() {
        assertSummary(
            CommandCenterInputs(
                position: .def, thisSeasonPointsPerGame: 8, thisSeasonGames: 3, lastSeasonPointsPerGame: nil,
                replacementLine: nil, expectedPointsRecent: nil, expectedPointsSeason: nil,
                opponentAllowedPerGame: nil, leagueAverageAllowed: nil,
                teamImpliedPoints: 24, opponentImpliedPoints: 17, averageImpliedPoints: 22, positionAverage: 7
            ),
            weekly: 8.9, ros: 7.3, pace: 7.27, factors: [
                "Pace 7.2727: 8.0 this season over 3 games, regressed 73% toward 7.0 (the position average)",
                "Matchup 1.0000: no defense-vs-position for this opponent — no adjustment",
                "Game environment 1.2273: opponent implied for 17.0 against a 22.0 average",
            ]
        )
    }

    func testOut() {
        let s = summary(CommandCenterInputs(
            position: .te, thisSeasonPointsPerGame: 10, thisSeasonGames: 5, lastSeasonPointsPerGame: 9,
            replacementLine: nil, expectedPointsRecent: nil, expectedPointsSeason: nil,
            opponentAllowedPerGame: nil, leagueAverageAllowed: nil, designation: .out
        ))
        XCTAssertEqual(s.weekly, 0)
        XCTAssertEqual(s.ros, 9.4)
        XCTAssertEqual(s.pace, 9.38)
        XCTAssertEqual(s.factors.last, "Availability 0.0000: listed Out on the injury report")
    }

    func testQuarterback() {
        assertSummary(
            CommandCenterInputs(
                position: .qb, thisSeasonPointsPerGame: 25, thisSeasonGames: 2, lastSeasonPointsPerGame: 20,
                replacementLine: nil, expectedPointsRecent: nil, expectedPointsSeason: nil,
                opponentAllowedPerGame: nil, leagueAverageAllowed: nil, priorSeasonPointsPerGame: 18,
                designation: .doubtful, teamImpliedPoints: 30, averageImpliedPoints: 22
            ),
            weekly: 25.6, ros: 21, pace: 21, factors: [
                "Pace 21.0000: 25.0 this season over 2 games, regressed 80% toward 20.0 (last season)",
                "Matchup 1.0000: no defense-vs-position for this opponent — no adjustment",
                "Game environment 1.2182: team implied for 30.0 against a 22.0 average",
            ]
        )
    }

    func testKicker() {
        assertSummary(
            CommandCenterInputs(
                position: .k, thisSeasonPointsPerGame: 9, thisSeasonGames: 6, lastSeasonPointsPerGame: nil,
                replacementLine: 7, expectedPointsRecent: nil, expectedPointsSeason: nil,
                opponentAllowedPerGame: nil, leagueAverageAllowed: nil,
                teamImpliedPoints: 30, averageImpliedPoints: 22
            ),
            weekly: 7.9, ros: 7.9, pace: 7.86, factors: [
                "Pace 7.8571: 9.0 this season over 6 games, regressed 57% toward 7.0 (the replacement line)",
                "Matchup 1.0000: no defense-vs-position for this opponent — no adjustment",
            ]
        )
    }

    func testBlendedPrior() {
        assertSummary(
            CommandCenterInputs(
                position: .wr, thisSeasonPointsPerGame: 14, thisSeasonGames: 6, lastSeasonPointsPerGame: nil,
                replacementLine: nil, expectedPointsRecent: 12, expectedPointsSeason: 12, expectedPointsWeeks: 6,
                leagueScale: 1, opponentAllowedPerGame: nil, leagueAverageAllowed: nil, priorSeasonPointsPerGame: 10
            ),
            weekly: 12.1, ros: 12.1, pace: 12.14, factors: [
                "Pace 12.2857: 14.0 this season over 6 games, regressed 57% toward 11.0 (50% last season's 10.0, 50% his expected points 12.0)",
                "Expected points 12.0000: 50% toward his expected points in league scoring, 12.0",
                "Matchup 1.0000: no defense-vs-position for this opponent — no adjustment",
            ]
        )
    }

    func testRoleBump() {
        let back = CommandCenterInputs(
            position: .rb, thisSeasonPointsPerGame: 12, thisSeasonGames: 4, lastSeasonPointsPerGame: nil,
            replacementLine: nil, expectedPointsRecent: 10, expectedPointsSeason: 10, expectedPointsWeeks: 4,
            leagueScale: 1, opponentAllowedPerGame: nil, leagueAverageAllowed: nil, teammatesOutExpectedPoints: 8
        )
        assertSummary(
            back,
            weekly: 12.3, ros: 10.3, pace: 10.33, factors: [
                "Pace 10.6667: 12.0 this season over 4 games, regressed 67% toward 10.0 (his expected points, 10.0 × league scale 1.00)",
                "Expected points 10.0000: 50% toward his expected points in league scoring, 10.0",
                "Role 2.0000: this week, 25% of the 8.0 expected points a game of teammates at his position listed Out or Doubtful",
                "Matchup 1.0000: no defense-vs-position for this opponent — no adjustment",
            ]
        )
        // Receivers and tight ends get no bump.
        let receiver = CommandCenterInputs(
            position: .wr, thisSeasonPointsPerGame: 12, thisSeasonGames: 4, lastSeasonPointsPerGame: nil,
            replacementLine: nil, expectedPointsRecent: 10, expectedPointsSeason: 10, expectedPointsWeeks: 4,
            leagueScale: 1, opponentAllowedPerGame: nil, leagueAverageAllowed: nil, teammatesOutExpectedPoints: 8
        )
        XCTAssertEqual(CommandCenterProjection.project(receiver).weekly, 10.3)
    }

    func testStatCorrection() {
        let corrected = SleeperStatCorrection.correct(["rec_fd": 4, "rec_yd": 80, "rec": 6])
        XCTAssertEqual(try XCTUnwrap(corrected["rec_fd"]), 4 * 0.4272, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(corrected["rec_yd"]), 80 * 1.0277, accuracy: 1e-9)
        XCTAssertEqual(corrected["rec"], 6, "a stat not in the table is left alone")
    }
}
