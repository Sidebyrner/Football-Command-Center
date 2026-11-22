import Foundation

/// A season pace that one fluky game can't carry.
///
/// In a league with long-play bonuses one long touchdown is worth 18 points,
/// so a plain mean of a handful of games can be mostly one game. The robust
/// pace clips (winsorizes) each week into a band around the player's median,
/// then takes the mean. Clipping runs both ways: a −2 fumble game or a 0.4
/// injury exit is noise too.
///
///     band       = [median − h, median + h],  h = max(|median|, minBand)
///     robustMean = mean(clamp(week, band))
///     outlier    = best week ÷ total ≥ max(outlierShareFloor, outlierShareGames ÷ games)
///
/// Descriptive numbers (season ppg, floor, median, ceiling) stay raw and carry
/// the `outlier` flag; predictive numbers use `robustMean`.
public struct RobustPace: Hashable, Sendable {
    /// Below this many games there's no stable median, so nothing is clipped.
    public static let minGames = 3
    /// Points; the narrowest half-width of the band around the median.
    public static let minBand = 10.0
    /// Flag when the top game is at least this share of the season total…
    public static let outlierShareFloor = 0.35
    /// …or at least this many games' worth of an even share, whichever is larger.
    public static let outlierShareGames = 1.5

    public struct ClippedWeek: Hashable, Sendable {
        public let week: Int
        public let raw: Double
        public let counted: Double
    }

    public let rawMean: Double
    /// The mean after clipping.
    public let robustMean: Double
    public let median: Double
    public let band: ClosedRange<Double>
    public let clippedWeeks: [ClippedWeek]
    /// Best week ÷ season total, when the total is above zero.
    public let topGameShare: Double?
    public let outlier: Bool
    /// The best week, raw, for the "one game is …" note.
    public let topWeek: (week: Int, points: Double)?

    public static func == (lhs: RobustPace, rhs: RobustPace) -> Bool {
        lhs.rawMean == rhs.rawMean && lhs.robustMean == rhs.robustMean && lhs.median == rhs.median
            && lhs.band == rhs.band && lhs.clippedWeeks == rhs.clippedWeeks
            && lhs.topGameShare == rhs.topGameShare && lhs.outlier == rhs.outlier
    }

    public func hash(into hasher: inout Hasher) {
        hasher.combine(rawMean)
        hasher.combine(robustMean)
        hasher.combine(outlier)
    }

    /// The robust pace over the games a player actually played. `nil` for none.
    public static func compute(_ weeks: [(week: Int, points: Double)]) -> RobustPace? {
        guard !weeks.isEmpty else { return nil }
        let points = weeks.map(\.points)
        let total = points.reduce(0, +)
        let rawMean = total / Double(points.count)
        let median = Self.median(points)
        let half = max(abs(median), minBand)
        let band = (median - half)...(median + half)
        let top = weeks.max { $0.points < $1.points }.map { (week: $0.week, points: $0.points) }
        let share: Double? = total > 0 ? (top?.points ?? 0) / total : nil

        guard weeks.count >= minGames else {
            return RobustPace(rawMean: rawMean, robustMean: rawMean, median: median, band: band,
                              clippedWeeks: [], topGameShare: share, outlier: false, topWeek: top)
        }
        var clipped: [ClippedWeek] = []
        var counted = 0.0
        for w in weeks {
            let c = min(max(w.points, band.lowerBound), band.upperBound)
            if c != w.points { clipped.append(ClippedWeek(week: w.week, raw: w.points, counted: c)) }
            counted += c
        }
        let threshold = max(outlierShareFloor, outlierShareGames / Double(weeks.count))
        return RobustPace(
            rawMean: rawMean, robustMean: counted / Double(weeks.count), median: median, band: band,
            clippedWeeks: clipped, topGameShare: share, outlier: (share ?? 0) >= threshold && share != nil,
            topWeek: top
        )
    }

    public static func compute(_ weeks: [ScoredWeek]) -> RobustPace? {
        compute(weeks.map { (week: $0.week, points: $0.points) })
    }

    static func median(_ values: [Double]) -> Double {
        let sorted = values.sorted()
        let mid = sorted.count / 2
        return sorted.count % 2 == 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
    }

    /// "1 game = 41% of points", for a quiet badge. `nil` unless flagged.
    public var badge: String? {
        guard outlier, let share = topGameShare else { return nil }
        return "1 game = \(Int(roundHalfUp(share * 100, places: 0)))% of points"
    }

    /// "One game is 41% of his points (Week 7: 33.0) — projection caps it".
    public var outlierNote: String? {
        guard outlier, let share = topGameShare, let top = topWeek else { return nil }
        return String(format: "One game is %d%% of his points (Week %d: %.1f) — projection caps it",
                      Int(roundHalfUp(share * 100, places: 0)), top.week, top.points)
    }
}
