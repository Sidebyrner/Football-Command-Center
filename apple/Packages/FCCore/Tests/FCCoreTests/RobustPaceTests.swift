import XCTest
@testable import FCCore

/// The robust pace: one fluky game can't carry a season.
final class RobustPaceTests: XCTestCase {
    struct FixtureFile: Decodable {
        struct Player: Decodable {
            struct Week: Decodable { let week: Int; let points: Double; let xfp: Double }
            struct Clip: Decodable { let week: Int; let raw: Double; let counted: Double }
            struct Expected: Decodable {
                let rawMean: Double; let median: Double; let band: [Double]; let robustMean: Double
                let topGameShare: Double; let outlier: Bool; let clipped: [Clip]
            }
            let name: String
            let weeks: [Week]
            let expected: Expected
        }
        let players: [Player]
    }

    static func fixture() throws -> FixtureFile {
        try Fixtures.decode(FixtureFile.self, from: "robust-pace/week11-2026.json")
    }

    private func pace(_ points: [Double]) throws -> RobustPace {
        try XCTUnwrap(RobustPace.compute(points.enumerated().map { (week: $0.offset + 1, points: $0.element) }))
    }

    func testTheRealCaseFromTheFixture() throws {
        for player in try Self.fixture().players {
            let p = try XCTUnwrap(RobustPace.compute(player.weeks.map { (week: $0.week, points: $0.points) }), player.name)
            let e = player.expected
            XCTAssertEqual(p.rawMean, e.rawMean, accuracy: 1e-6, player.name)
            XCTAssertEqual(p.median, e.median, accuracy: 1e-9, player.name)
            XCTAssertEqual(p.band.lowerBound, e.band[0], accuracy: 1e-9, player.name)
            XCTAssertEqual(p.band.upperBound, e.band[1], accuracy: 1e-9, player.name)
            XCTAssertEqual(p.robustMean, e.robustMean, accuracy: 1e-6, player.name)
            XCTAssertEqual(try XCTUnwrap(p.topGameShare), e.topGameShare, accuracy: 1e-6, player.name)
            XCTAssertEqual(p.outlier, e.outlier, player.name)
            XCTAssertEqual(p.clippedWeeks.map(\.week), e.clipped.map(\.week), player.name)
            for (got, want) in zip(p.clippedWeeks, e.clipped) {
                XCTAssertEqual(got.raw, want.raw, accuracy: 1e-9)
                XCTAssertEqual(got.counted, want.counted, accuracy: 1e-9)
            }
        }
    }

    func testDouglasPinnedValues() throws {
        let douglas = try XCTUnwrap(Self.fixture().players.first { $0.name == "Caleb Douglas" })
        let p = try XCTUnwrap(RobustPace.compute(douglas.weeks.map { (week: $0.week, points: $0.points) }))
        XCTAssertEqual(roundHalfUp(p.robustMean, places: 2), 11.63)
        XCTAssertEqual(roundHalfUp(try XCTUnwrap(p.topGameShare), places: 3), 0.409)
        XCTAssertEqual(p.clippedWeeks.first?.week, 7)
        XCTAssertEqual(try XCTUnwrap(p.clippedWeeks.first?.counted), 22.1, accuracy: 1e-9)
        XCTAssertTrue(p.outlier)
        XCTAssertEqual(p.badge, "1 game = 41% of points")
        XCTAssertEqual(p.outlierNote, "One game is 41% of his points (Week 7: 33.0) — projection caps it")
    }

    func testOdunzePinnedValues() throws {
        let odunze = try XCTUnwrap(Self.fixture().players.first { $0.name == "Rome Odunze" })
        let p = try XCTUnwrap(RobustPace.compute(odunze.weeks.map { (week: $0.week, points: $0.points) }))
        XCTAssertEqual(roundHalfUp(p.robustMean, places: 2), 8.90)
        XCTAssertEqual(try XCTUnwrap(p.clippedWeeks.first?.counted), -1.7, accuracy: 1e-9)
        XCTAssertFalse(p.outlier)
        XCTAssertNil(p.badge)
    }

    func testThreeGamesTenTenForty() throws {
        let p = try pace([10, 10, 40])
        XCTAssertEqual(p.median, 10)
        XCTAssertEqual(p.band, 0...20)
        XCTAssertEqual(p.robustMean, 40.0 / 3, accuracy: 1e-9)
        XCTAssertTrue(p.outlier)
    }

    func testFewerThanThreeGamesIsAPassthrough() throws {
        let p = try pace([4, 40])
        XCTAssertEqual(p.robustMean, p.rawMean)
        XCTAssertEqual(p.rawMean, 22)
        XCTAssertTrue(p.clippedWeeks.isEmpty)
        XCTAssertFalse(p.outlier)
    }

    func testNoGamesIsNilNotZero() {
        XCTAssertNil(RobustPace.compute([(week: Int, points: Double)]()))
    }

    func testAllEqualWeeksDoNotChange() throws {
        let p = try pace([12, 12, 12, 12])
        XCTAssertEqual(p.robustMean, 12)
        XCTAssertTrue(p.clippedWeeks.isEmpty)
        XCTAssertFalse(p.outlier)  // 0.25 < 0.375
    }

    func testAnAllNegativeQBStillClipsBothWays() throws {
        // median −5, h = max(5, 10) = 10 → band [−15, 5]; −30 is clipped up to −15.
        let p = try pace([-5, -4, -30])
        XCTAssertEqual(p.band, -15...5)
        XCTAssertEqual(p.clippedWeeks.map(\.counted), [-15])
        XCTAssertEqual(p.robustMean, (-5 - 4 - 15) / 3.0, accuracy: 1e-9)
        XCTAssertNil(p.topGameShare)
        XCTAssertFalse(p.outlier)
        // And a high one: median 20, h 20 → band [0, 40]; 55 down to 40, −3 up to 0.
        let q = try pace([20, 18, 55, -3, 22])
        XCTAssertEqual(q.band, 0...40)
        XCTAssertEqual(q.clippedWeeks.map(\.counted), [40, 0])
    }

    func testAZeroTotalDoesNotDivide() throws {
        let p = try pace([0, 0, 0])
        XCTAssertNil(p.topGameShare)
        XCTAssertFalse(p.outlier)
        XCTAssertEqual(p.robustMean, 0)
    }
}
