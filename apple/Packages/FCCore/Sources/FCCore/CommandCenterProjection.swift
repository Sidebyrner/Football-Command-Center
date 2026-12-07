import Foundation

/// What the Command Center projection is built from. Every input is optional
/// and every one is a named, sourced fact; the projection reports which it
/// used and how much each moved the number, so it can be argued with.
public struct CommandCenterInputs: Hashable, Sendable {
    public let position: Position?
    /// Points per game this season, in the league's scoring, and the games
    /// behind it. From Sleeper's own stat lines. This is the *robust* pace
    /// (`RobustPace.robustMean`): each week clipped into a band around the
    /// median, so one fluky game can't carry it.
    public let thisSeasonPointsPerGame: Double?
    public let thisSeasonGames: Int
    /// The plain mean behind it, for the detail text. `nil` when the caller
    /// only had a mean.
    public let thisSeasonRawPointsPerGame: Double?
    /// The robust pace itself: which weeks were capped, and the outlier flag.
    public let thisSeasonPace: RobustPace?
    /// Last season's points per game, in the league's scoring. `nil` for a
    /// rookie or anyone without a line.
    public let lastSeasonPointsPerGame: Double?
    /// The league's replacement line at his position, the prior for someone
    /// with no last season.
    public let replacementLine: Double?
    /// Expected fantasy points from usage: the last four weeks, and the season.
    public let expectedPointsRecent: Double?
    public let expectedPointsSeason: Double?
    /// Weeks of expected points behind `expectedPointsSeason`.
    public let expectedPointsWeeks: Int
    /// League points ÷ full-PPR xFP over every player-week at his position this
    /// season — turns his xFP into a level in this league's scoring.
    public let leagueScale: Double?
    /// This week's opponent: points per game it allows to his position, and
    /// the league average for the position, both from one defense-vs-position
    /// table.
    public let opponentAllowedPerGame: Double?
    public let leagueAverageAllowed: Double?
    /// The same pair for every remaining week with a game, for the rest of
    /// the season.
    public let remainingOpponents: [(allowed: Double, average: Double)]
    /// Last season's points per game in league scoring, offered even once this
    /// season is the stats season (when `lastSeasonPointsPerGame` goes blank).
    /// Read only with `ProjectionTuning.inSeasonLastSeasonPrior`.
    public let priorSeasonPointsPerGame: Double?
    /// The official injury report's game designation this week, when there is one.
    public let designation: InjuryDesignation?
    /// Implied points from the betting lines: his team, its opponent, and the
    /// mean over the week's teams.
    public let teamImpliedPoints: Double?
    public let opponentImpliedPoints: Double?
    public let averageImpliedPoints: Double?
    /// For a team defense: what defenses score against this week's opponent,
    /// and the average. Read only with `ProjectionTuning.defenseMatchup`.
    public let defenseMatchup: (allowed: Double, average: Double)?
    /// The position's league-wide points per game this season — the prior of
    /// last resort (team defenses, which have no replacement line).
    public let positionAverage: Double?
    /// Whether the league has an expected-points (usage) file at all. Without
    /// one, no xFP is no evidence he's a backup, so the replacement line is
    /// used whole.
    public let usageLoaded: Bool
    /// Full-PPR expected points a game of his same-position teammates listed
    /// Out or Doubtful this week, summed. Read only with `ProjectionTuning.roleBump`.
    public let teammatesOutExpectedPoints: Double?

    public init(
        position: Position?,
        thisSeasonPointsPerGame: Double?,
        thisSeasonGames: Int,
        thisSeasonRawPointsPerGame: Double? = nil,
        thisSeasonPace: RobustPace? = nil,
        lastSeasonPointsPerGame: Double?,
        replacementLine: Double?,
        expectedPointsRecent: Double?,
        expectedPointsSeason: Double?,
        expectedPointsWeeks: Int = 0,
        leagueScale: Double? = nil,
        opponentAllowedPerGame: Double?,
        leagueAverageAllowed: Double?,
        remainingOpponents: [(allowed: Double, average: Double)] = [],
        priorSeasonPointsPerGame: Double? = nil,
        designation: InjuryDesignation? = nil,
        teamImpliedPoints: Double? = nil,
        opponentImpliedPoints: Double? = nil,
        averageImpliedPoints: Double? = nil,
        defenseMatchup: (allowed: Double, average: Double)? = nil,
        positionAverage: Double? = nil,
        usageLoaded: Bool = true,
        teammatesOutExpectedPoints: Double? = nil
    ) {
        self.position = position
        self.thisSeasonPointsPerGame = thisSeasonPointsPerGame
        self.thisSeasonGames = thisSeasonGames
        self.thisSeasonRawPointsPerGame = thisSeasonRawPointsPerGame
        self.thisSeasonPace = thisSeasonPace
        self.lastSeasonPointsPerGame = lastSeasonPointsPerGame
        self.replacementLine = replacementLine
        self.expectedPointsRecent = expectedPointsRecent
        self.expectedPointsSeason = expectedPointsSeason
        self.expectedPointsWeeks = expectedPointsWeeks
        self.leagueScale = leagueScale
        self.opponentAllowedPerGame = opponentAllowedPerGame
        self.leagueAverageAllowed = leagueAverageAllowed
        self.remainingOpponents = remainingOpponents
        self.priorSeasonPointsPerGame = priorSeasonPointsPerGame
        self.designation = designation
        self.teamImpliedPoints = teamImpliedPoints
        self.opponentImpliedPoints = opponentImpliedPoints
        self.averageImpliedPoints = averageImpliedPoints
        self.defenseMatchup = defenseMatchup
        self.positionAverage = positionAverage
        self.usageLoaded = usageLoaded
        self.teammatesOutExpectedPoints = teammatesOutExpectedPoints
    }

    public static func == (lhs: CommandCenterInputs, rhs: CommandCenterInputs) -> Bool {
        lhs.position == rhs.position
            && lhs.thisSeasonPointsPerGame == rhs.thisSeasonPointsPerGame
            && lhs.thisSeasonGames == rhs.thisSeasonGames
            && lhs.thisSeasonRawPointsPerGame == rhs.thisSeasonRawPointsPerGame
            && lhs.thisSeasonPace == rhs.thisSeasonPace
            && lhs.expectedPointsWeeks == rhs.expectedPointsWeeks
            && lhs.leagueScale == rhs.leagueScale
            && lhs.lastSeasonPointsPerGame == rhs.lastSeasonPointsPerGame
            && lhs.replacementLine == rhs.replacementLine
            && lhs.expectedPointsRecent == rhs.expectedPointsRecent
            && lhs.expectedPointsSeason == rhs.expectedPointsSeason
            && lhs.opponentAllowedPerGame == rhs.opponentAllowedPerGame
            && lhs.leagueAverageAllowed == rhs.leagueAverageAllowed
            && lhs.remainingOpponents.map(\.allowed) == rhs.remainingOpponents.map(\.allowed)
            && lhs.remainingOpponents.map(\.average) == rhs.remainingOpponents.map(\.average)
            && lhs.priorSeasonPointsPerGame == rhs.priorSeasonPointsPerGame
            && lhs.designation == rhs.designation
            && lhs.teamImpliedPoints == rhs.teamImpliedPoints
            && lhs.opponentImpliedPoints == rhs.opponentImpliedPoints
            && lhs.averageImpliedPoints == rhs.averageImpliedPoints
            && lhs.defenseMatchup?.allowed == rhs.defenseMatchup?.allowed
            && lhs.defenseMatchup?.average == rhs.defenseMatchup?.average
            && lhs.positionAverage == rhs.positionAverage
            && lhs.usageLoaded == rhs.usageLoaded
            && lhs.teammatesOutExpectedPoints == rhs.teammatesOutExpectedPoints
    }

    public func hash(into hasher: inout Hasher) {
        hasher.combine(position)
        hasher.combine(thisSeasonPointsPerGame)
        hasher.combine(thisSeasonGames)
        hasher.combine(lastSeasonPointsPerGame)
    }
}

/// The projection's settings. `.shipping` is what every screen uses; it was
/// tuned on 2026 weeks 2–7 and validated on all of 2025 (`npm run
/// backtest:validate` in the web package, whose `ProjectionTuning` this
/// mirrors field for field). `.legacy` is the formula before it.
public struct ProjectionTuning: Hashable, Sendable {
    /// Multiplier on the replacement line when it is the prior (no last season, no xFP prior).
    public var replacementPriorScale: Double
    /// The same for kickers and team defenses; `nil` = `replacementPriorScale`.
    public var specialistReplacementPriorScale: Double?
    /// Weeks of xFP needed before his own expected points can be the prior.
    public var xfpPriorMinWeeks: Int
    /// Games of evidence at which this season and the prior weigh equally.
    public var regressionGames: Double
    /// Share of the pace pulled toward his expected points in league scoring, when known.
    public var xfpBlend: Double
    /// Multiplier per injury-report designation.
    public var availability: [InjuryDesignation: Double]
    /// Give a team defense a matchup term from what defenses score against its opponent.
    public var defenseMatchup: Bool
    /// With no other prior, regress toward the position's league average.
    public var positionMeanPrior: Bool
    /// Skill players: weight on (team implied − average) ÷ average. 0 = off.
    public var teamTotalWeight: Double
    /// Team defenses: weight on (average − opponent implied) ÷ average. 0 = off.
    public var defenseVegasWeight: Double
    /// Keep last season as the prior after this season becomes the stats season.
    public var inSeasonLastSeasonPrior: Bool
    /// Quarterbacks' own regression strength; `nil` = `regressionGames`.
    public var qbRegressionGames: Double?
    /// Apply the recent-vs-season usage multiplier.
    public var usageFactor: Bool
    /// QB, RB, WR and TE only: keep last season as a prior all year, and when he
    /// also has an xFP prior, use this share of last season and the rest of his
    /// expected points. `nil` = last season alone, and only before this season
    /// is the stats season.
    public var lastSeasonPriorWeight: Double?
    /// QB, RB, WR and TE: weight on (opponent allowed − average) ÷ average;
    /// `nil` = `CommandCenterProjection.scheduleWeight`.
    public var matchupWeight: Double?
    /// This week only: the share of an Out/Doubtful same-position teammate's
    /// expected points (league scoring) added to his. Missing position = none.
    public var roleBump: [Position: Double]

    public init(
        replacementPriorScale: Double, specialistReplacementPriorScale: Double? = nil, xfpPriorMinWeeks: Int,
        regressionGames: Double, xfpBlend: Double, availability: [InjuryDesignation: Double],
        defenseMatchup: Bool, positionMeanPrior: Bool, teamTotalWeight: Double, defenseVegasWeight: Double,
        inSeasonLastSeasonPrior: Bool, qbRegressionGames: Double? = nil, usageFactor: Bool,
        lastSeasonPriorWeight: Double? = nil, matchupWeight: Double? = nil, roleBump: [Position: Double] = [:]
    ) {
        self.replacementPriorScale = replacementPriorScale
        self.specialistReplacementPriorScale = specialistReplacementPriorScale
        self.xfpPriorMinWeeks = xfpPriorMinWeeks
        self.regressionGames = regressionGames
        self.xfpBlend = xfpBlend
        self.availability = availability
        self.defenseMatchup = defenseMatchup
        self.positionMeanPrior = positionMeanPrior
        self.teamTotalWeight = teamTotalWeight
        self.defenseVegasWeight = defenseVegasWeight
        self.inSeasonLastSeasonPrior = inSeasonLastSeasonPrior
        self.qbRegressionGames = qbRegressionGames
        self.usageFactor = usageFactor
        self.lastSeasonPriorWeight = lastSeasonPriorWeight
        self.matchupWeight = matchupWeight
        self.roleBump = roleBump
    }

    /// The formula before the 2026 tuning.
    public static let legacy = ProjectionTuning(
        replacementPriorScale: 1, xfpPriorMinWeeks: 3, regressionGames: 4, xfpBlend: 0,
        availability: [.out: 1, .doubtful: 1, .questionable: 1],
        defenseMatchup: false, positionMeanPrior: false, teamTotalWeight: 0, defenseVegasWeight: 0,
        inSeasonLastSeasonPrior: false, usageFactor: true
    )

    /// Tuned on 2026 weeks 2–7, then frozen and checked on all of 2025 (weeks
    /// 2–17), which it never saw: better same-position ranking (0.38 → 0.44),
    /// team defenses (0.11 → 0.25) and lineups (+4.3 points a week) than
    /// `.legacy`, at about the same average miss. Kickers keep the whole
    /// replacement line: the smaller prior was tuned on QB, RB, WR and TE, and
    /// left kickers 15 points a week low on 2026's training weeks.
    ///
    /// December 2026 autoresearch (autoresearch/REPORT.md): QB/RB/WR/TE half
    /// the way to expected points (was 25%), last season kept as a prior all
    /// year and blended 50/50 with expected points, no usage multiplier, and
    /// 0.6 on the implied team total (was 1). Dev 2025 MAE 4.9724 → 4.8203;
    /// holdout 2026 weeks 1–13 5.0326 → 4.8810. Round 2: matchup weight 0.25
    /// (was 0.5) and the QB/RB role bump; dev 4.8203 → 4.7942, not yet checked
    /// on held-out weeks. Kickers and defenses unchanged.
    public static let shipping = ProjectionTuning(
        replacementPriorScale: 0.2, specialistReplacementPriorScale: 1, xfpPriorMinWeeks: 3,
        regressionGames: 8, xfpBlend: 0.5,
        availability: [.out: 0, .doubtful: 1, .questionable: 0.9],
        defenseMatchup: false, positionMeanPrior: true, teamTotalWeight: 0.6, defenseVegasWeight: 1,
        inSeasonLastSeasonPrior: false, usageFactor: false, lastSeasonPriorWeight: 0.5,
        matchupWeight: 0.25, roleBump: [.qb: 0.25, .rb: 0.25]
    )

    /// `.shipping` before the December 2026 autoresearch run.
    public static let preAutoresearch = ProjectionTuning(
        replacementPriorScale: 0.2, specialistReplacementPriorScale: 1, xfpPriorMinWeeks: 3,
        regressionGames: 8, xfpBlend: 0.25,
        availability: [.out: 0, .doubtful: 1, .questionable: 0.9],
        defenseMatchup: false, positionMeanPrior: true, teamTotalWeight: 1, defenseVegasWeight: 1,
        inSeasonLastSeasonPrior: false, usageFactor: true
    )
}

/// One thing the projection did to the number, stated so the user can see it.
public struct ProjectionFactor: Hashable, Sendable, Identifiable {
    public let name: String
    /// A multiplier (`1.08`) or, for the pace, the points it starts from.
    public let value: Double
    public let detail: String

    public var id: String { name }
}

/// The Command Center's own projection: a rest-of-season points-per-game pace
/// and a version of it for this week.
///
/// The formula, in full, so it can be argued with:
///
///     pace     = w × robust + (1 − w) × prior,  w = games / (games + 8)
///     robust   = mean(clamp(week, median ± max(|median|, 10)))   (3+ games; else the plain mean)
///     prior    = QB RB WR TE: 0.5 × last season's pts/gm + 0.5 × xFP/gm × leagueScale(pos)
///                  when he has both (3+ weeks of xFP), else whichever he has;
///                otherwise 0.2 × the replacement line (kickers, or no usage file: the whole line),
///                else the position's league average (team defenses)
///     pace     = 0.5 × pace + 0.5 × xFP/gm × leagueScale(pos)   (when he has xFP)
///     leagueScale(pos) = Σ league pts ÷ Σ xFP, every player-week at the position this season
///     role     = 0.25 × the xFP/gm × leagueScale of teammates at his position
///                listed Out or Doubtful this week   (QB and RB only; else 0)
///     schedule = clamp(1 + 0.25 × (allowed − average) / average, 0.75 … 1.25)   (K and DEF: 0.5)
///     game     = clamp(1 + 0.6 × (team implied − average) / average, 0.75 … 1.25)   (QB RB WR TE)
///              = clamp(1 + (average − opponent implied) / average, 0.75 … 1.25)     (team defenses)
///     status   = 0 when Out, 0.9 when Questionable on the injury report, else 1
///     weekly   = (pace + role) × schedule(this opponent) × game × status
///     ROS/gm   = pace × mean(schedule(each remaining opponent))
///
/// These are `ProjectionTuning.shipping`; `.preAutoresearch` is the formula
/// before the December 2026 autoresearch run, `.legacy` the one before 2026's tuning.
///
/// xFP is nflverse/ffopportunity `total_fantasy_points_exp`, full-PPR units,
/// so it is only ever used as a level after the league scale converts it.
///
/// It is a *separate, named* number. It never blends with Rotowire's and never
/// stands in for produced points; the calibration card is how the user judges
/// it (§6).
public struct CommandCenterProjection: Hashable, Sendable {
    /// Where the pace regresses to when there's no last season.
    public enum PriorSource: String, Hashable, Sendable {
        /// His own expected points, scaled into league scoring.
        case xfp
        /// The position's replacement line (the behaviour before the robust pace).
        case replacement
    }

    /// The default prior. Flip to `.replacement` to restore the old behaviour.
    public static let priorSource: PriorSource = .xfp
    /// Weeks of xFP needed before his own expected points can be the prior.
    public static let xfpPriorMinWeeks = 3
    /// `.legacy`'s regression; the shipping value is `ProjectionTuning.shipping.regressionGames`.
    public static let regressionGames = 4.0
    public static let usageBounds = 0.8...1.2
    public static let scheduleBounds = 0.75...1.25
    public static let scheduleWeight = 0.5
    public static let sourceLabel = "Command Center projection"

    public let weekly: Double?
    public let restOfSeasonPerGame: Double?
    public let pace: Double?
    public let factors: [ProjectionFactor]
    /// Why there is no number, when there is none.
    public let note: String?
    /// Things worth knowing about a number that exists — the outlier cap.
    public let notes: [String]

    public var isValued: Bool { weekly != nil }

    public static func project(
        _ inputs: CommandCenterInputs,
        priorSource: PriorSource = CommandCenterProjection.priorSource,
        tuning: ProjectionTuning = .shipping
    ) -> CommandCenterProjection {
        var factors: [ProjectionFactor] = []
        var notes: [String] = []
        if let note = inputs.thisSeasonPace?.outlierNote { notes.append(note) }

        // Prior: last season, else his expected points in league scoring, else
        // (a share of) the replacement line, else the position average.
        let skill = inputs.position == .qb || inputs.position == .rb || inputs.position == .wr || inputs.position == .te
        let blendWeight = skill ? tuning.lastSeasonPriorWeight : nil
        let lastSeason = inputs.lastSeasonPointsPerGame
            ?? (tuning.inSeasonLastSeasonPrior || blendWeight != nil ? inputs.priorSeasonPointsPerGame : nil)
        let xfpPrior: (prior: Double, xfp: Double, scale: Double)? = {
            guard priorSource == .xfp, lastSeason == nil || blendWeight != nil,
                  inputs.expectedPointsWeeks >= tuning.xfpPriorMinWeeks,
                  let xfp = inputs.expectedPointsSeason, let scale = inputs.leagueScale, scale > 0
            else { return nil }
            return (xfp * scale, xfp, scale)
        }()
        let replacementScale = !inputs.usageLoaded ? 1
            : inputs.position == .k || inputs.position == .def
                ? tuning.specialistReplacementPriorScale ?? tuning.replacementPriorScale
                : tuning.replacementPriorScale
        let replacementPrior = inputs.replacementLine.map { $0 * replacementScale }
        let replacementName = replacementScale == 1
            ? "the replacement line" : String(format: "%.0f%% of the replacement line", replacementScale * 100)
        let meanPrior = tuning.positionMeanPrior ? inputs.positionAverage : nil
        let blended: Double? = {
            guard let w = blendWeight, let last = lastSeason, let x = xfpPrior else { return nil }
            return w * last + (1 - w) * x.prior
        }()
        let prior = blended ?? lastSeason ?? xfpPrior?.prior ?? replacementPrior ?? meanPrior
        let priorLabel: String = {
            if blended != nil, let w = blendWeight, let last = lastSeason, let x = xfpPrior {
                return String(format: "%.0f%% last season's %.1f, %.0f%% his expected points %.1f", w * 100, last, (1 - w) * 100, x.prior)
            }
            if lastSeason != nil { return "last season" }
            if let x = xfpPrior { return String(format: "his expected points, %.1f × league scale %.2f", x.xfp, x.scale) }
            if replacementPrior != nil { return replacementName }
            return "the position average"
        }()

        // "13.5 this season over 6 games (11.6 after capping 1 outlier week at 22.1)"
        func seasonPhrase(_ this: Double) -> String {
            let games = inputs.thisSeasonGames
            let gamesText = "\(games) game\(games == 1 ? "" : "s")"
            guard let robust = inputs.thisSeasonPace, !robust.clippedWeeks.isEmpty else {
                return String(format: "%.1f this season over %@", this, gamesText)
            }
            let raw = inputs.thisSeasonRawPointsPerGame ?? robust.rawMean
            let n = robust.clippedWeeks.count
            let caps = robust.clippedWeeks.map { String(format: "%.1f", $0.counted) }
            var seen = Set<String>()
            let distinct = caps.filter { seen.insert($0).inserted }
            return String(format: "%.1f this season over %@ (%.1f after capping %d outlier week%@ at %@)",
                          roundHalfUp(roundHalfUp(raw, places: 2), places: 1), gamesText, roundHalfUp(roundHalfUp(this, places: 2), places: 1), n, n == 1 ? "" : "s", distinct.joined(separator: " and "))
        }

        // Pace: this season regressed toward a prior.
        var pace: Double
        switch (inputs.thisSeasonPointsPerGame, prior) {
        case let (this?, prior?):
            let games = Double(max(0, inputs.thisSeasonGames))
            let regression = inputs.position == .qb ? tuning.qbRegressionGames ?? tuning.regressionGames : tuning.regressionGames
            let weight = games / (games + regression)
            pace = weight * this + (1 - weight) * prior
            factors.append(ProjectionFactor(
                name: "Pace",
                value: pace,
                detail: seasonPhrase(this) + String(format: ", regressed %.0f%% toward %.1f (%@)",
                                                    (1 - weight) * 100, prior, priorLabel)
            ))
        case let (this?, nil):
            pace = this
            factors.append(ProjectionFactor(
                name: "Pace", value: this,
                detail: seasonPhrase(this) + ", nothing to regress toward"
            ))
        case let (nil, prior?):
            pace = prior
            let detail: String
            if blended != nil {
                detail = String(format: "no games yet this season — %.1f (%@)", prior, priorLabel)
            } else if lastSeason != nil {
                detail = String(format: "no games yet this season — last season's %.1f", prior)
            } else if xfpPrior != nil {
                detail = String(format: "no games yet this season — %.1f (%@)", prior, priorLabel)
            } else if replacementPrior != nil {
                detail = String(format: "no line either season — %@, %.1f", replacementName, prior)
            } else {
                detail = String(format: "no line either season — the position average, %.1f", prior)
            }
            factors.append(ProjectionFactor(name: "Pace", value: prior, detail: detail))
        case (nil, nil):
            return CommandCenterProjection(
                weekly: nil, restOfSeasonPerGame: nil, pace: nil, factors: [],
                note: "No points per game this season or last, and no replacement line at his position.",
                notes: []
            )
        }

        // Optional pull toward his usage-based level, in league scoring.
        if tuning.xfpBlend > 0, let xfp = inputs.expectedPointsSeason, let scale = inputs.leagueScale, scale > 0,
           inputs.expectedPointsWeeks > 0 {
            let level = xfp * scale
            pace = (1 - tuning.xfpBlend) * pace + tuning.xfpBlend * level
            factors.append(ProjectionFactor(
                name: "Expected points", value: level,
                detail: String(format: "%.0f%% toward his expected points in league scoring, %.1f", tuning.xfpBlend * 100, level)
            ))
        }

        // Usage: is he being used more or less than his season average.
        var usage = 1.0
        if tuning.usageFactor, let recent = inputs.expectedPointsRecent, let season = inputs.expectedPointsSeason, season > 0 {
            usage = min(max(recent / season, usageBounds.lowerBound), usageBounds.upperBound)
            factors.append(ProjectionFactor(
                name: "Usage", value: usage,
                detail: String(format: "expected points last 4 (%.1f) against the season (%.1f)", recent, season)
            ))
        } else if tuning.usageFactor {
            factors.append(ProjectionFactor(name: "Usage", value: 1, detail: "no expected-points data — no adjustment"))
        }

        // This week only: a share of the expected points a sidelined same-position teammate leaves behind.
        var roleBump = 0.0
        let bumpShare = inputs.position.flatMap { tuning.roleBump[$0] } ?? 0
        if bumpShare > 0, let freed = inputs.teammatesOutExpectedPoints, freed > 0,
           let scale = inputs.leagueScale, scale > 0 {
            roleBump = bumpShare * freed * scale
            factors.append(ProjectionFactor(
                name: "Role", value: roleBump,
                detail: String(format: "this week, %.0f%% of the %.1f expected points a game of teammates at his position listed Out or Doubtful", bumpShare * 100, freed * scale)
            ))
        }

        let matchupWeight = skill ? tuning.matchupWeight ?? scheduleWeight : scheduleWeight
        func clamped(_ value: Double) -> Double {
            min(max(value, scheduleBounds.lowerBound), scheduleBounds.upperBound)
        }
        func schedule(allowed: Double, average: Double) -> Double {
            guard average > 0 else { return 1 }
            return clamped(1 + matchupWeight * (allowed - average) / average)
        }

        var thisWeek = 1.0
        let matchup: (allowed: Double, average: Double)? = {
            if tuning.defenseMatchup, let cell = inputs.defenseMatchup { return cell }
            guard let allowed = inputs.opponentAllowedPerGame, let average = inputs.leagueAverageAllowed else { return nil }
            return (allowed, average)
        }()
        if let matchup {
            thisWeek = schedule(allowed: matchup.allowed, average: matchup.average)
            factors.append(ProjectionFactor(
                name: "Matchup", value: thisWeek,
                detail: String(format: "opponent allows %.1f pts/gm to his position against a %.1f average", matchup.allowed, matchup.average)
            ))
        } else {
            factors.append(ProjectionFactor(name: "Matchup", value: 1, detail: "no defense-vs-position for this opponent — no adjustment"))
        }

        let remaining = inputs.remainingOpponents.map { schedule(allowed: $0.allowed, average: $0.average) }
        let restOfSeasonSchedule = remaining.isEmpty ? 1 : remaining.reduce(0, +) / Double(remaining.count)
        if !remaining.isEmpty {
            factors.append(ProjectionFactor(
                name: "Remaining schedule", value: restOfSeasonSchedule,
                detail: "mean matchup factor over \(remaining.count) remaining game\(remaining.count == 1 ? "" : "s")"
            ))
        }

        // Game environment from the betting lines, bounded like the matchup.
        var environment = 1.0
        if let average = inputs.averageImpliedPoints, average > 0 {
            if inputs.position == .def, tuning.defenseVegasWeight > 0, let opponent = inputs.opponentImpliedPoints {
                environment = clamped(1 + tuning.defenseVegasWeight * (average - opponent) / average)
                factors.append(ProjectionFactor(
                    name: "Game environment", value: environment,
                    detail: String(format: "opponent implied for %.1f against a %.1f average", opponent, average)
                ))
            } else if inputs.position != .def, inputs.position != .k, tuning.teamTotalWeight > 0, let team = inputs.teamImpliedPoints {
                environment = clamped(1 + tuning.teamTotalWeight * (team - average) / average)
                factors.append(ProjectionFactor(
                    name: "Game environment", value: environment,
                    detail: String(format: "team implied for %.1f against a %.1f average", team, average)
                ))
            }
        }

        let availability = inputs.designation.map { tuning.availability[$0] ?? 1 } ?? 1
        if availability != 1, let designation = inputs.designation {
            factors.append(ProjectionFactor(
                name: "Availability", value: availability,
                detail: "listed \(designation.rawValue) on the injury report"
            ))
        }

        return CommandCenterProjection(
            weekly: roundHalfUp((pace + roleBump) * usage * thisWeek * environment * availability, places: 1),
            restOfSeasonPerGame: roundHalfUp(pace * usage * restOfSeasonSchedule, places: 1),
            pace: roundHalfUp(pace, places: 2),
            factors: factors,
            note: nil,
            notes: notes
        )
    }
}
