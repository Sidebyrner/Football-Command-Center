import XCTest
@testable import FCCore

/// The Command Center projection is a stated formula; these pin each term.
final class CommandCenterProjectionTests: XCTestCase {
    private func inputs(
        this: Double? = nil, games: Int = 0, last: Double? = nil, replacement: Double? = nil,
        recent: Double? = nil, seasonX: Double? = nil, allowed: Double? = nil, average: Double? = nil,
        remaining: [(allowed: Double, average: Double)] = []
    ) -> CommandCenterInputs {
        CommandCenterInputs(
            position: .rb, thisSeasonPointsPerGame: this, thisSeasonGames: games,
            lastSeasonPointsPerGame: last, replacementLine: replacement,
            expectedPointsRecent: recent, expectedPointsSeason: seasonX,
            opponentAllowedPerGame: allowed, leagueAverageAllowed: average, remainingOpponents: remaining
        )
    }

    func testPaceRegressesThisSeasonTowardLastSeasonByGamesPlayed() {
        // Two games: weight 2/(2+4) = 1/3 on this season.
        let projection = CommandCenterProjection.project(inputs(this: 30, games: 2, last: 12), tuning: .legacy)
        XCTAssertEqual(try XCTUnwrap(projection.pace), 18, accuracy: 0.01)
        XCTAssertEqual(projection.weekly, 18)
        XCTAssertEqual(projection.restOfSeasonPerGame, 18)
        XCTAssertEqual(projection.factors.map(\.name), ["Pace", "Usage", "Matchup"])
    }

    func testTheReplacementLineIsThePriorForARookie() {
        let projection = CommandCenterProjection.project(inputs(this: 20, games: 4, replacement: 8), priorSource: .replacement, tuning: .legacy)
        // 4/(4+4) = half and half.
        XCTAssertEqual(try XCTUnwrap(projection.pace), 14, accuracy: 0.01)
        XCTAssertTrue(projection.factors[0].detail.contains("replacement line"))
    }

    func testNoGamesYetFallsBackToLastSeason() {
        let projection = CommandCenterProjection.project(inputs(last: 15), tuning: .legacy)
        XCTAssertEqual(projection.weekly, 15)
    }

    func testNothingToProjectFromIsNilNotZero() {
        let projection = CommandCenterProjection.project(inputs(), tuning: .legacy)
        XCTAssertFalse(projection.isValued)
        XCTAssertNil(projection.weekly)
        XCTAssertNotNil(projection.note)
    }

    func testUsageAndMatchupAreBoundedMultipliers() {
        // Usage 30/10 = 3 → clamped to 1.2; matchup allows double the average → 1 + 0.5 = 1.5 → clamped 1.25.
        let projection = CommandCenterProjection.project(
            inputs(this: 10, games: 8, last: 10, recent: 30, seasonX: 10, allowed: 20, average: 10)
        , tuning: .legacy)
        XCTAssertEqual(try XCTUnwrap(projection.pace), 10, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(projection.weekly), 10 * 1.2 * 1.25, accuracy: 0.05)
        XCTAssertEqual(projection.factors.first { $0.name == "Usage" }?.value, 1.2)
        XCTAssertEqual(projection.factors.first { $0.name == "Matchup" }?.value, 1.25)
    }

    func testRestOfSeasonUsesTheMeanRemainingMatchup() {
        let projection = CommandCenterProjection.project(
            inputs(this: 10, games: 8, last: 10, allowed: 10, average: 10,
                   remaining: [(12, 10), (8, 10)])  // 1.1 and 0.9 → mean 1.0
        , tuning: .legacy)
        XCTAssertEqual(projection.weekly, 10)
        XCTAssertEqual(projection.restOfSeasonPerGame, 10)
        XCTAssertEqual(projection.factors.last?.name, "Remaining schedule")
    }

    func testAZeroAverageDoesNotDivide() {
        let projection = CommandCenterProjection.project(inputs(this: 10, games: 8, last: 10, allowed: 5, average: 0), tuning: .legacy)
        XCTAssertEqual(projection.weekly, 10)
    }

    // MARK: Robust pace and the xFP prior

    private func robustInputs(_ weeks: [Double], replacement: Double? = 14.2,
                              seasonX: Double? = nil, xWeeks: Int = 0, scale: Double? = nil) throws -> CommandCenterInputs {
        let pace = try XCTUnwrap(RobustPace.compute(weeks.enumerated().map { (week: $0.offset + 1, points: $0.element) }))
        return CommandCenterInputs(
            position: .wr, thisSeasonPointsPerGame: pace.robustMean, thisSeasonGames: weeks.count,
            thisSeasonRawPointsPerGame: pace.rawMean, thisSeasonPace: pace,
            lastSeasonPointsPerGame: nil, replacementLine: replacement,
            expectedPointsRecent: seasonX, expectedPointsSeason: seasonX, expectedPointsWeeks: xWeeks, leagueScale: scale,
            opponentAllowedPerGame: nil, leagueAverageAllowed: nil
        )
    }

    func testAnOutlierWeekLowersPaceAgainstTheRawMean() throws {
        let weeks = [15.4, 3.9, 33.0, 6.3, 11.0, 11.1]
        let robust = CommandCenterProjection.project(try robustInputs(weeks), priorSource: .replacement, tuning: .legacy)
        let rawMean = weeks.reduce(0, +) / Double(weeks.count)
        let raw = CommandCenterProjection.project(inputs(this: rawMean, games: 6, replacement: 14.2), priorSource: .replacement, tuning: .legacy)
        XCTAssertLessThan(try XCTUnwrap(robust.pace), try XCTUnwrap(raw.pace))
        // 0.6 × (11.633 − 13.45) = −1.09
        XCTAssertEqual(try XCTUnwrap(raw.pace) - (try XCTUnwrap(robust.pace)), 0.6 * (rawMean - 69.8 / 6), accuracy: 0.01)
    }

    func testTheXFPPriorNeedsNoLastSeasonAndThreeWeeksOfXFP() throws {
        let weeks = [10.0, 10, 10, 10, 10, 10]
        // 6 games → 40% toward the prior. xFP 9.1 × 1.05 = 9.555.
        let xfp = CommandCenterProjection.project(try robustInputs(weeks, seasonX: 9.1, xWeeks: 6, scale: 1.05), tuning: .legacy)
        XCTAssertEqual(try XCTUnwrap(xfp.pace), 0.6 * 10 + 0.4 * 9.555, accuracy: 0.01)
        XCTAssertTrue(xfp.factors[0].detail.contains("toward 9.6 (his expected points, 9.1 × league scale 1.05)"), xfp.factors[0].detail)

        // Two weeks of xFP: the replacement line.
        let few = CommandCenterProjection.project(try robustInputs(weeks, seasonX: 9.1, xWeeks: 2, scale: 1.05), tuning: .legacy)
        XCTAssertEqual(try XCTUnwrap(few.pace), 0.6 * 10 + 0.4 * 14.2, accuracy: 0.01)
        XCTAssertTrue(few.factors[0].detail.contains("the replacement line"))

        // No scale (K, DEF, IDP): the replacement line.
        let noScale = CommandCenterProjection.project(try robustInputs(weeks, seasonX: 9.1, xWeeks: 6, scale: nil), tuning: .legacy)
        XCTAssertEqual(try XCTUnwrap(noScale.pace), 0.6 * 10 + 0.4 * 14.2, accuracy: 0.01)

        // The flag off: the replacement line, as before.
        let off = CommandCenterProjection.project(try robustInputs(weeks, seasonX: 9.1, xWeeks: 6, scale: 1.05), priorSource: .replacement, tuning: .legacy)
        XCTAssertEqual(try XCTUnwrap(off.pace), 0.6 * 10 + 0.4 * 14.2, accuracy: 0.01)

        // Last season wins over both.
        var withLast = try robustInputs(weeks, seasonX: 9.1, xWeeks: 6, scale: 1.05)
        withLast = CommandCenterInputs(
            position: .wr, thisSeasonPointsPerGame: withLast.thisSeasonPointsPerGame, thisSeasonGames: 6,
            lastSeasonPointsPerGame: 12, replacementLine: 14.2, expectedPointsRecent: 9.1, expectedPointsSeason: 9.1,
            expectedPointsWeeks: 6, leagueScale: 1.05, opponentAllowedPerGame: nil, leagueAverageAllowed: nil
        )
        XCTAssertEqual(try XCTUnwrap(CommandCenterProjection.project(withLast, tuning: .legacy).pace), 0.6 * 10 + 0.4 * 12, accuracy: 0.01)
    }

    func testTheDetailAndNotesMentionTheCap() throws {
        let projection = CommandCenterProjection.project(try robustInputs([15.4, 3.9, 33.0, 6.3, 11.0, 11.1]), priorSource: .replacement, tuning: .legacy)
        XCTAssertEqual(
            projection.factors[0].detail,
            "13.5 this season over 6 games (11.6 after capping 1 outlier week at 22.1), regressed 40% toward 14.2 (the replacement line)"
        )
        XCTAssertEqual(projection.notes, ["One game is 41% of his points (Week 3: 33.0) — projection caps it"])
        // No clipping, no aside and no note.
        let plain = CommandCenterProjection.project(try robustInputs([10, 11, 12]), priorSource: .replacement, tuning: .legacy)
        XCTAssertFalse(plain.factors[0].detail.contains("capping"))
        XCTAssertTrue(plain.notes.isEmpty)
    }
}
