import XCTest
import FCCore
@testable import FCApp

/// `LineupUpgradeFinder` across league shapes and scoring levels. Each test
/// asserts a behavior that must hold in any league, not a number tuned to one.
/// The web port runs the same cases in `lineupUpgrades.spec.ts`.
final class LineupUpgradeTests: XCTestCase {
    /// A tiny league: ids map to a position and a rest-of-season value.
    struct League {
        var template: SlotTemplate
        var positions: [String: Position]
        var values: [String: Double]
        var roster: [String]
        var bench: [String]
        var freeAgents: [String]
        var openSpot = false

        func run() -> [LineupUpgrade] {
            LineupUpgradeFinder.find(
                currentStarterIDs: roster.filter { !bench.contains($0) },
                rosterIDs: roster, dropIDs: bench, hasOpenSpot: openSpot,
                candidateIDs: freeAgents, template: template,
                positions: { positions[$0] }, valueOf: { values[$0] }, name: { $0 }
            )
        }
    }

    static let standardSlots = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "K", "DEF"] + Array(repeating: "BN", count: 6)

    /// 12-team PPR, 1QB, K and DEF. Starting lineup is about 120 a week.
    static func standard(scale: Double = 1) -> League {
        var positions: [String: Position] = [:], values: [String: Double] = [:]
        func add(_ id: String, _ p: Position, _ v: Double) { positions[id] = p; values[id] = v * scale }
        add("qb1", .qb, 20); add("rb1", .rb, 15); add("rb2", .rb, 12); add("wr1", .wr, 14); add("wr2", .wr, 11)
        add("te1", .te, 8); add("wrFlex", .wr, 10); add("k1", .k, 8); add("def1", .def, 7)
        add("benchRB", .rb, 6); add("benchWR", .wr, 5); add("benchQB", .qb, 15)
        // The wire: a QB who'd start almost anywhere, a slightly better kicker,
        // and a run of backs who'd each start over the flex receiver.
        add("faQB", .qb, 19); add("faK", .k, 9)
        for (i, v) in [14.0, 13.9, 13.8, 13.7].enumerated() { add("faRB\(i)", .rb, v) }
        return League(
            template: RosterSlots.parse(standardSlots), positions: positions, values: values,
            roster: ["qb1", "rb1", "rb2", "wr1", "wr2", "te1", "wrFlex", "k1", "def1", "benchRB", "benchWR", "benchQB"],
            bench: ["benchRB", "benchWR", "benchQB"],
            freeAgents: ["faQB", "faK", "faRB0", "faRB1", "faRB2", "faRB3"]
        )
    }

    func testStandardLeagueSuggestsLineupFitNotRawPoints() {
        let ups = Self.standard().run()
        XCTAssertFalse(ups.isEmpty)
        // The QB scores the most raw points but can't beat your QB in a 1QB league.
        XCTAssertFalse(ups.contains { $0.position == .qb })
        // +1 over your kicker is under the bar (a tenth of ~105 / 9 starters = 1.2).
        XCTAssertFalse(ups.contains { $0.position == .k })
        // Backs lead, capped at three, each pushing the flex receiver out.
        XCTAssertEqual(ups.first?.playerID, "faRB0")
        XCTAssertLessThanOrEqual(ups.filter { $0.position == .rb }.count, LineupUpgradeFinder.perPosition)
        XCTAssertEqual(ups.first?.replacesID, "wrFlex")
        XCTAssertEqual(ups.first?.gain, 4.0)
    }

    func testHalfPPRScaleGivesTheSameShapeOfAnswer() {
        let full = Self.standard().run().map(\.playerID)
        let half = Self.standard(scale: 0.8).run().map(\.playerID)
        XCTAssertEqual(full, half)
    }

    func testFullRosterNamesTheWeakestBenchDrop() {
        XCTAssertEqual(Self.standard().run().first?.dropID, "benchWR")
    }

    func testOpenRosterSpotNeedsNoDrop() {
        var league = Self.standard()
        league.openSpot = true
        XCTAssertNil(league.run().first?.dropID)
    }

    func testSuperflexValuesAQuarterback() {
        var league = Self.standard()
        league.template = RosterSlots.parse(["QB", "RB", "WR", "TE", "SUPER_FLEX"] + Array(repeating: "BN", count: 4))
        league.roster = ["qb1", "rb1", "wr1", "te1", "wrFlex", "benchRB", "benchWR"]
        league.bench = ["benchRB", "benchWR"]
        // faQB (19) replaces the 10-point receiver in Superflex: +9.
        let ups = league.run()
        XCTAssertEqual(ups.first?.playerID, "faQB")
        XCTAssertEqual(ups.first?.replacesID, "wrFlex")
    }

    func testLeagueWithoutKickerOrDefenseNeverSuggestsThem() {
        var league = Self.standard()
        league.template = RosterSlots.parse(["QB", "RB", "RB", "WR", "WR", "TE", "FLEX"] + Array(repeating: "BN", count: 6))
        league.values["faK"] = 40 // a huge number can't make an unstartable position useful
        league.positions["faDEF"] = .def; league.values["faDEF"] = 40
        league.freeAgents += ["faDEF"]
        let ups = league.run()
        XCTAssertFalse(ups.contains { $0.position == .k || $0.position == .def })
    }

    func testIDPOnlyWhenHeBeatsYourDefender() {
        var league = Self.standard()
        league.template = RosterSlots.parse(["QB", "RB", "WR", "TE", "IDP_FLEX"] + Array(repeating: "BN", count: 4))
        league.positions["myLB"] = .lb; league.values["myLB"] = 8
        league.positions["faDL"] = .dl; league.values["faDL"] = 7
        league.positions["faLB"] = .lb; league.values["faLB"] = 11
        league.roster = ["qb1", "rb1", "wr1", "te1", "myLB", "benchRB", "benchWR"]
        league.bench = ["benchRB", "benchWR"]
        league.freeAgents = ["faDL", "faLB"]
        let ups = league.run()
        XCTAssertEqual(ups.map(\.playerID), ["faLB"])
        XCTAssertEqual(ups.first?.replacesID, "myLB")
    }

    /// A small, high-scoring league like the reference one: kickers near 25 a
    /// game, lineups near 230. A handful of kickers a point or two better than
    /// yours is noise there; only a real gain clears the bar.
    func testHighScoringLeagueDoesNotFloodWithKickers() {
        var positions: [String: Position] = [:], values: [String: Double] = [:]
        func add(_ id: String, _ p: Position, _ v: Double) { positions[id] = p; values[id] = v }
        add("qb", .qb, 30); add("sf", .qb, 28); add("rb1", .rb, 25); add("rb2", .rb, 22); add("wr1", .wr, 24); add("wr2", .wr, 20)
        add("te", .te, 14); add("k", .k, 24); add("def", .def, 29); add("lb1", .lb, 9); add("lb2", .lb, 8); add("bn", .rb, 5)
        for (i, v) in [26.0, 25.4, 25.2, 25.1, 23.6].enumerated() { add("faK\(i)", .k, v) }
        add("faKbig", .k, 30)
        let league = League(
            template: RosterSlots.parse(["QB", "RB", "RB", "WR", "WR", "TE", "SUPER_FLEX", "K", "DEF", "IDP_FLEX", "IDP_FLEX", "BN"]),
            positions: positions, values: values,
            roster: ["qb", "sf", "rb1", "rb2", "wr1", "wr2", "te", "k", "def", "lb1", "lb2", "bn"], bench: ["bn"],
            freeAgents: ["faK0", "faK1", "faK2", "faK3", "faK4", "faKbig"]
        )
        let ups = league.run()
        XCTAssertEqual(ups.map(\.playerID), ["faKbig"]) // +6 clears a tenth of ~233 / 11 = 2.1; +2 doesn't
        XCTAssertEqual(ups.first?.replacesID, "k")
    }

    func testNoMoreThanThreeWaysToReplaceTheSameStarter() {
        var league = Self.standard()
        league.template = RosterSlots.parse(["QB", "RB", "WR", "TE", "IDP_FLEX"] + Array(repeating: "BN", count: 4))
        league.positions["myLB"] = .lb; league.values["myLB"] = 4
        league.roster = ["qb1", "rb1", "wr1", "te1", "myLB", "benchRB", "benchWR"]
        league.bench = ["benchRB", "benchWR"]
        league.freeAgents = []
        for (i, p) in [Position.lb, .lb, .db, .db, .dl, .dl].enumerated() {
            league.positions["fa\(i)"] = p; league.values["fa\(i)"] = 12 - Double(i) * 0.5; league.freeAgents.append("fa\(i)")
        }
        let ups = league.run()
        XCTAssertEqual(ups.count, 3)
        XCTAssertTrue(ups.allSatisfy { $0.replacesID == "myLB" })
    }

    func testLineupThatBeatsTheWireReturnsNothing() {
        var league = Self.standard()
        league.freeAgents = ["faQB", "faK"]
        XCTAssertTrue(league.run().isEmpty)
    }

    func testThresholdScalesWithTheLeague() {
        XCTAssertEqual(LineupUpgradeFinder.threshold(lineupTotal: 10, starters: 9), 0.5)
        // Standard 9-starter PPR team near 120 a week: a tenth of 13.3.
        XCTAssertEqual(LineupUpgradeFinder.threshold(lineupTotal: 120, starters: 9), 120.0 / 90, accuracy: 1e-9)
        // More slots don't raise the bar: same average starter, same bar.
        XCTAssertEqual(LineupUpgradeFinder.threshold(lineupTotal: 220, starters: 11),
                       LineupUpgradeFinder.threshold(lineupTotal: 180, starters: 9), accuracy: 1e-9)
    }
}
