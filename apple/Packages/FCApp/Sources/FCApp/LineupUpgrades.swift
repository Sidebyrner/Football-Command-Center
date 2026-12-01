import Foundation
import FCCore

/// Free agents ranked by what they add to *your* best legal lineup — never by
/// raw points, which can't be compared across positions or scoring systems.
///
/// The one rule, in any league: your best lineup with him (and without the
/// player you'd drop) minus your best lineup today. `LineupOptimizer` reads the
/// league's own slots, so FLEX, Superflex, 2QB, IDP and no-kicker leagues all
/// come out right with no special cases, and every value is already in the
/// league's own scoring.
public struct LineupUpgrade: Hashable, Sendable, Identifiable {
    public let playerID: String
    public let position: Position
    /// Points per game your best lineup gains, net of the drop.
    public let gain: Double
    /// The starter he'd push out of your lineup, when one leaves it.
    public let replacesID: String?
    /// Who you'd drop to make room; `nil` when you have an open roster spot.
    public let dropID: String?

    public var id: String { playerID }
}

public enum LineupUpgradeFinder {
    /// Gains under this are noise: half a point, or a tenth of what your
    /// average starter scores — whichever is larger. Per starter, not per
    /// lineup, so a league with more slots (IDP, Superflex) doesn't get a
    /// higher bar just for having more of them, and a high-scoring league and a
    /// standard one each get a bar that fits.
    public static let minimumGain = 0.5
    public static let minimumShare = 0.1
    /// No position — and no one starter being replaced — may take more than
    /// this many spots, so no scoring quirk can flood the list and it covers
    /// different needs instead of eight ways to fill the same slot.
    public static let perPosition = 3
    /// Candidates valued per position before the lineup is re-run for each.
    public static let poolPerPosition = 25

    public static func threshold(lineupTotal: Double, starters: Int) -> Double {
        max(minimumGain, minimumShare * lineupTotal / Double(max(starters, 1)))
    }

    /// Your best legal lineup on one basis.
    public static func bestLineup(
        currentStarterIDs: [String], playerIDs: [String], template: SlotTemplate,
        positions: (String) -> Position?, valueOf: (String) -> Double?
    ) -> LineupProposal {
        LineupOptimizer.optimize(
            currentStarterIDs: currentStarterIDs, playerIDs: playerIDs, template: template,
            positions: positions, valueOf: valueOf
        )
    }

    /// - Parameters:
    ///   - rosterIDs: everyone on your roster except IR slots.
    ///   - dropIDs: who you could drop — your bench, minus IR-eligible players.
    ///   - hasOpenSpot: a free roster spot means the add costs nobody.
    ///   - candidateIDs: free agents.
    ///   - valueOf: the basis; `nil` means he can't be valued or can't play
    ///     (and so never fills a slot).
    ///   - tieBreak: higher first after gain — the planner passes short weeks covered.
    public static func find(
        currentStarterIDs: [String],
        rosterIDs: [String],
        dropIDs: [String],
        hasOpenSpot: Bool,
        candidateIDs: [String],
        template: SlotTemplate,
        positions: (String) -> Position?,
        valueOf: (String) -> Double?,
        name: (String) -> String,
        tieBreak: (String) -> Int = { _ in 0 },
        limit: Int = 10
    ) -> [LineupUpgrade] {
        func best(_ ids: [String]) -> LineupProposal {
            bestLineup(currentStarterIDs: currentStarterIDs, playerIDs: ids, template: template, positions: positions, valueOf: valueOf)
        }
        let today = best(rosterIDs)
        let before = today.proposedTotal ?? 0
        let bar = threshold(lineupTotal: before, starters: template.starters.count)
        let startingToday = Set(today.proposedIDs.compactMap { $0 })

        // The drop that costs least: the weakest bench player on the same basis,
        // an unvalued one first (he adds nothing now), then by name.
        let drop: String? = hasOpenSpot ? nil : dropIDs.min { a, b in
            switch (valueOf(a), valueOf(b)) {
            case let (x?, y?): return x != y ? x < y : name(a) < name(b)
            case (nil, _?): return true
            case (_?, nil): return false
            case (nil, nil): return name(a) < name(b)
            }
        }
        if !hasOpenSpot && drop == nil { return [] } // nobody to drop: no add is possible

        // Only positions a starting slot accepts, best few per position.
        let startable = Set(template.starters.flatMap(\.eligible))
        var pool: [Position: [(String, Double)]] = [:]
        for id in candidateIDs {
            guard let position = positions(id), startable.contains(position), let value = valueOf(id) else { continue }
            pool[position, default: []].append((id, value))
        }
        let candidates = pool.values.flatMap { $0.sorted { $0.1 > $1.1 }.prefix(poolPerPosition).map(\.0) }

        let kept = rosterIDs.filter { $0 != drop }
        var out: [LineupUpgrade] = []
        for id in candidates {
            let after = best(kept + [id])
            let gain = (((after.proposedTotal ?? 0) - before) * 10).rounded() / 10
            guard gain >= bar, let position = positions(id) else { continue }
            let startingAfter = Set(after.proposedIDs.compactMap { $0 })
            let pushedOut = startingToday.subtracting(startingAfter).filter { $0 != drop }
                .min { (valueOf($0) ?? 0) < (valueOf($1) ?? 0) }
            out.append(LineupUpgrade(
                playerID: id, position: position, gain: gain,
                replacesID: pushedOut, dropID: drop
            ))
        }

        var perPositionCount: [Position: Int] = [:]
        var perReplacedCount: [String: Int] = [:]
        return out
            .sorted { a, b in
                if a.gain != b.gain { return a.gain > b.gain }
                let ta = tieBreak(a.playerID), tb = tieBreak(b.playerID)
                if ta != tb { return ta > tb }
                return name(a.playerID) < name(b.playerID)
            }
            .filter { upgrade in
                let n = perPositionCount[upgrade.position, default: 0]
                let r = upgrade.replacesID.map { perReplacedCount[$0, default: 0] } ?? 0
                guard n < perPosition, r < perPosition else { return false }
                perPositionCount[upgrade.position] = n + 1
                if let replaced = upgrade.replacesID { perReplacedCount[replaced] = r + 1 }
                return true
            }
            .prefix(limit)
            .map { $0 }
    }
}
