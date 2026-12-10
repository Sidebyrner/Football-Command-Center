import SwiftUI
import FCCore
import FCData

/// Dashboard — "what needs me right now" (§7.1).
///
/// Ordered by urgency: what to fix before kickoff, then this week's game, then
/// who to pick up, then the season so far. This is the screen a notification
/// deep-links into, so the top of it has to answer that notification.
public struct DashboardView: View {
    @ObservedObject var model: DashboardModel
    @Environment(\.openScreen) private var openScreen
    @State private var showAllStandings = false
    @State private var showAllMoves = false
    @Environment(\.openTrade) private var openTrade

    public init(model: DashboardModel) {
        self.model = model
    }

    /// The Board is the iPhone's dashboard tab; My Team links to it there.
    static var showsBoardCard: Bool {
        #if os(iOS)
        UIDevice.current.userInterfaceIdiom == .phone
        #else
        false
        #endif
    }

    /// "84.2–71.5 · 2 to fix", from what My Team already knows.
    private var boardSummary: String {
        var parts: [String] = []
        if let week = model.thisWeek, let mine = week.myPoints, let theirs = week.opponentPoints, mine + theirs > 0 {
            parts.append("\(StreamFormat.one(mine))–\(StreamFormat.one(theirs))")
        }
        if let readiness = model.readiness {
            parts.append(readiness.problems > 0 ? "\(readiness.problems) to fix" : "lineup set")
        }
        return parts.isEmpty ? "Your week at a glance" : parts.joined(separator: " · ")
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.xl) {
                if let error = model.errorMessage, model.context != nil {
                    InlineErrorBanner(message: error)
                }
                if model.context == nil, model.isLoading || model.errorMessage == nil {
                    LoadingPlaceholder(label: "Loading your league…")
                } else if model.context == nil, let error = model.errorMessage {
                    LoadFailureView(title: "Could not load your league", message: error) { await model.refresh() }
                } else if let context = model.context {
                    TeamHeroHeader(model: model, context: context)
                        .appear()
                    SlidingPicker(options: MyTeamZoom.allCases, selection: $model.zoom) { $0.rawValue }
                    Group {
                        switch model.zoom {
                        case .thisWeek:
                            if Self.showsBoardCard {
                                BoardCard(summary: boardSummary) { openScreen(.board) }
                            }
                            if let readiness = model.readiness {
                                ReadinessCard(readiness: readiness) { openScreen(.sitStart) }
                            }
                            alertsSection
                            thisWeekCard
                            waiverTargetsSection
                            newsSection
                        case .season:
                            standingsSection
                            if !model.results.isEmpty {
                                ResultsStrip(results: model.results)
                            }
                            if !model.upcoming.isEmpty {
                                UpcomingOpponentsCard(upcoming: model.upcoming)
                            }
                            if !model.byeStrip.isEmpty {
                                ByeStripCard(weeks: model.byeStrip) { openScreen(.planning) }
                            }
                            StartTradeCard { openTrade() }
                            trendSection
                            benchSection
                            draftSection
                            transactionsSection
                        }
                    }
                    .id(model.zoom)
                    .transition(.opacity.combined(with: .move(edge: model.zoom == .season ? .trailing : .leading)))
                    AboutThisData {
                        FreshnessBanner(provenance: context.provenance)
                    }
                }
            }
            .padding(.horizontal, Space.l)
            .padding(.vertical, Space.m)
            .frame(maxWidth: .infinity, alignment: .leading)
            .readableWidth()
            .motion(Motion.snappy, value: model.zoom)
        }
        .background(Surface.page.ignoresSafeArea())
        .refreshable { await model.refresh() }
        .sensoryFeedback(.success, trigger: model.refreshCount)
        .hubTitle("My Team")
    }

    // MARK: - Alerts

    @ViewBuilder
    private var alertsSection: some View {
        if model.alerts.isEmpty {
            StatusLabel(tone: .start, text: "Lineup looks clean for this week.")
                .card()
                .appear()
        } else {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Label("Before kickoff", systemImage: "exclamationmark.triangle.fill")
                        .font(.headline)
                        .foregroundStyle(Palette.caution)
                        .symbolEffect(.bounce, value: model.alerts.count)
                    Spacer()
                    Button {
                        openScreen(.sitStart)
                    } label: {
                        Label("Fix in Sit/Start", systemImage: "arrow.right")
                            .labelStyle(.titleAndIcon)
                            .font(.caption.weight(.semibold))
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }
                if let next = model.nextLock, let context = model.context {
                    TimelineView(.periodic(from: .now, by: 30)) { _ in
                        Label("Next lineup lock in \(LockCountdown.format(next.timeIntervalSince(context.now()))) (\(LockCountdown.kickoffLabel(next)))", systemImage: "lock.open")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                ForEach(Array(model.alerts.enumerated()), id: \.element.id) { offset, alert in
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: icon(for: alert.kind))
                            .foregroundStyle(colour(for: alert.kind))
                            .frame(width: 20)
                        VStack(alignment: .leading, spacing: 1) {
                            if let name = alert.playerName {
                                Text(name).font(.subheadline.weight(.semibold))
                            }
                            Text(alert.detail)
                                .font(.caption)
                                .foregroundStyle(colour(for: alert.kind))
                                .fixedSize(horizontal: false, vertical: true)
                            if let asOf = alert.asOf {
                                Text("as of \(asOf.formatted(.dateTime.weekday(.abbreviated).hour().minute()))")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    .appear(index: offset)
                }
                if let context = model.context, let url = SleeperLinks.team(for: context) {
                    Link(destination: url) {
                        Label("Open in \(context.provider.label)", systemImage: "arrow.up.forward.app")
                            .font(.caption.weight(.semibold))
                    }
                }
            }
            .callout(.caution)
        }
    }

    private func icon(for kind: LineupAlert.Kind) -> String {
        switch kind {
        case .onBye: return "calendar.badge.minus"
        case .emptySlot: return "square.dashed"
        case .injured: return "cross.case.fill"
        }
    }

    private func colour(for kind: LineupAlert.Kind) -> Color {
        switch kind {
        case .onBye: return Palette.sit
        case .emptySlot, .injured: return Palette.caution
        }
    }

    // MARK: - This week

    @ViewBuilder
    private var thisWeekCard: some View {
        if let week = model.thisWeek {
            Button {
                openScreen(.matchup)
            } label: {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("WEEK \(week.week)")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .kerning(1.2)
                        Spacer()
                        HStack(spacing: 3) {
                            Text("Matchup")
                            Image(systemName: "chevron.right")
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.accentColor)
                    }
                    HStack(alignment: .firstTextBaseline) {
                        score(week.myManager, week.myPoints, week.myAverageTeamTotal, alignment: .leading)
                        if let opponent = week.opponentManager {
                            score(opponent, week.opponentPoints, week.opponentAverageTeamTotal, alignment: .trailing)
                        }
                    }
                    HStack {
                        Text(week.status)
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text(week.opponentLeftToPlay.map { "\(week.myLeftToPlay) vs \($0) left to play" }
                             ?? "\(week.myLeftToPlay) left to play")
                            .font(.caption.weight(.semibold).monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(PressableCardStyle())
            .appear(index: 1)
        }
    }

    private func score(_ manager: String, _ points: Double?, _ average: Double?, alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 2) {
            Text(manager)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.primary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            Text(points.map { String(format: "%.1f", $0) } ?? "—")
                .textStyle(.title)
                .foregroundStyle(.primary)
                .contentTransition(.numericText())
            if let average {
                Text(String(format: "teams avg %.1f pts", average))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: alignment == .leading ? .leading : .trailing)
    }

    // MARK: - Waiver targets

    @ViewBuilder
    private var waiverTargetsSection: some View {
        if !model.waiverTargets.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(
                    title: "Waiver targets",
                    subtitle: "Trending adds nobody in your league has. Popularity only.",
                    systemImage: "tray.and.arrow.down",
                    count: model.waiverTargets.count
                )
                ForEach(model.waiverTargets) { target in
                    HStack(spacing: 8) {
                        PositionChip(position: target.position)
                            .frame(width: 40, alignment: .leading)
                        VStack(alignment: .leading, spacing: 1) {
                            HStack(spacing: 4) {
                                Text(target.name).font(.subheadline).lineLimit(1)
                                if let team = target.team {
                                    Text(team).font(.caption2).foregroundStyle(.secondary)
                                }
                            }
                            if target.fillsNeedThisWeek {
                                Label("Fills a hole this week", systemImage: "checkmark.circle.fill")
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(Palette.start)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Text(target.adds.formatted(.number.notation(.compactName)) + " adds")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                            .fixedSize()
                    }
                }
                Button {
                    openScreen(.planning)
                } label: {
                    Label("Plan waivers for the weeks ahead", systemImage: "arrow.right")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.borderless)
                .padding(.top, 2)
            }
            .card()
        }
    }

    // MARK: - Standings

    @ViewBuilder
    private var standingsSection: some View {
        #if os(macOS)
        if !model.standings.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                SectionHeader(title: "Standings", systemImage: "list.number")
                    .padding(.bottom, 4)
                StandingsTable(rows: model.standings)
            }
            .card()
        }
        #else
        phoneStandings
        #endif
    }

    @ViewBuilder
    private var phoneStandings: some View {
        if !model.standings.isEmpty {
            let shown = showAllStandings ? model.standings : Array(model.standings.prefix(5))
            VStack(alignment: .leading, spacing: 4) {
                SectionHeader(title: "Standings", systemImage: "list.number")
                    .padding(.bottom, 4)
                ForEach(Array(shown.enumerated()), id: \.element.id) { index, row in
                    HStack(spacing: 8) {
                        Text("\(index + 1)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.tertiary)
                            .frame(width: 18, alignment: .trailing)
                        Text(row.isUser ? "\(row.manager) (you)" : row.manager)
                            .font(.subheadline)
                            .lineLimit(1)
                            .fontWeight(row.isUser ? .semibold : .regular)
                        Spacer()
                        Text(row.record).font(.subheadline.monospacedDigit())
                        Text(String(format: "%.1f", row.pointsFor))
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                            .frame(width: 58, alignment: .trailing)
                    }
                    .padding(.vertical, 4)
                    .padding(.horizontal, 6)
                    .background(row.isUser ? Color.accentColor.opacity(0.12) : .clear)
                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                    // One sentence per team, rather than four loose numbers.
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(index + 1). \(row.isUser ? "\(row.manager), you" : row.manager)")
                    .accessibilityValue("\(row.record), \(String(format: "%.1f", row.pointsFor)) points for")
                }
                if model.standings.count > 5 {
                    Button(showAllStandings ? "Show top 5" : "Show all \(model.standings.count)") {
                        showAllStandings.toggle()
                    }
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.borderless)
                    .padding(.top, 4)
                }
            }
            .card()
            .motion(Motion.snappy, value: showAllStandings)
        }
    }

    // MARK: - Bench points

    @ViewBuilder
    private var benchSection: some View {
        if !model.benchWeeks.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(
                    title: "Left on your bench",
                    subtitle: "What your lineup scored against the best one you had.",
                    systemImage: "chair"
                )
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(String(format: "%.1f", model.totalLeftOnBench))
                        .textStyle(.display)
                        .contentTransition(.numericText())
                    Text("pts across \(model.benchWeeks.count) week\(model.benchWeeks.count == 1 ? "" : "s")")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                let worst = model.benchWeeks.filter { $0.left > 0 }.sorted { $0.left > $1.left }.prefix(3)
                if worst.isEmpty {
                    Text("Perfect lineups every week so far.")
                        .font(.caption)
                        .foregroundStyle(Palette.start)
                } else {
                    ForEach(worst) { week in
                        HStack(alignment: .firstTextBaseline) {
                            VStack(alignment: .leading, spacing: 1) {
                                Text("Week \(week.week)").font(.caption.weight(.semibold))
                                if let hero = week.shouldHaveStarted.first {
                                    Text("should have started \(hero.name) (\(String(format: "%.1f", hero.points)))")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                            }
                            Spacer()
                            Text(String(format: "−%.1f", week.left))
                                .font(.caption.weight(.semibold).monospacedDigit())
                                .foregroundStyle(Palette.sit)
                        }
                    }
                }
            }
            .card()
        }
    }

    // MARK: - Trend

    @ViewBuilder
    private var trendSection: some View {
        if !model.trend.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Weekly scoring", subtitle: "You against the league average — real results only.",
                              systemImage: "chart.xyaxis.line")
                ForEach(model.trend) { point in
                    HStack(spacing: 8) {
                        Text("W\(point.week)")
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.secondary)
                            .frame(width: 26, alignment: .leading)
                        bar(point)
                        Text(point.mine.map { String(format: "%.1f", $0) } ?? "—")
                            .font(.caption.monospacedDigit())
                            .frame(width: 48, alignment: .trailing)
                        Text(point.rank.map { "#\($0)" } ?? "")
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.secondary)
                            .frame(width: 28, alignment: .trailing)
                    }
                }
            }
            .card()
        }
    }

    private func bar(_ point: TrendPoint) -> some View {
        GeometryReader { geometry in
            let maximum = max(
                model.trend.compactMap(\.mine).max() ?? 1,
                model.trend.compactMap(\.leagueAverage).max() ?? 1
            )
            let width = geometry.size.width
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.surfaceRaised)
                if let mine = point.mine, maximum > 0 {
                    Capsule()
                        .fill(Color.accentColor)
                        .frame(width: width * mine / maximum, height: 8)
                }
                if let average = point.leagueAverage, maximum > 0 {
                    Rectangle()
                        .fill(Color.primary.opacity(0.6))
                        .frame(width: 2, height: 12)
                        .offset(x: width * average / maximum - 1)
                }
            }
        }
        .frame(height: 12)
    }

    // MARK: - Draft

    private var draftSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionHeader(
                title: "Draft value realized",
                subtitle: "Each pick against what that pick number actually returned league-wide.",
                systemImage: "trophy"
            )
            if let unavailable = model.draftUnavailable {
                Text(unavailable).font(.caption).foregroundStyle(.secondary)
            } else if model.draftResults.isEmpty {
                Text("No graded picks yet.").font(.caption).foregroundStyle(.secondary)
            } else {
                ForEach(model.draftResults.prefix(6)) { pick in
                    HStack(spacing: 8) {
                        PositionChip(position: pick.position)
                            .frame(width: 40, alignment: .leading)
                        Text(pick.name).font(.subheadline).lineLimit(1)
                        Text("#\(pick.pickNo)").font(.caption2).foregroundStyle(.secondary)
                        Spacer()
                        Text(String(format: "%+.1f", pick.surplus))
                            .font(.caption.weight(.semibold).monospacedDigit())
                            .foregroundStyle(Palette.delta(pick.surplus))
                    }
                }
            }
        }
        .card()
    }

    // MARK: - News and transactions

    @ViewBuilder
    private var newsSection: some View {
        if !model.news.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                SectionHeader(title: "Your players in the news", systemImage: "newspaper")
                ForEach(model.news.prefix(6), id: \.title) { item in
                    VStack(alignment: .leading, spacing: 1) {
                        Text(item.title).font(.caption).lineLimit(2)
                        if let published = item.publishedAt {
                            Text(published).font(.caption2).foregroundStyle(.tertiary)
                        }
                    }
                }
            }
            .card()
        }
    }

    @ViewBuilder
    private var transactionsSection: some View {
        if !model.transactions.isEmpty {
            let shown = showAllMoves ? model.transactions : Array(model.transactions.prefix(5))
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Recent league moves", systemImage: "arrow.left.arrow.right.circle")
                ForEach(shown) { transaction in
                    VStack(alignment: .leading, spacing: 1) {
                        HStack {
                            Text(transaction.manager).font(.caption.weight(.semibold)).lineLimit(1)
                            Text(transaction.type.replacingOccurrences(of: "_", with: " "))
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            Spacer()
                            Text("W\(transaction.week)").font(.caption2).foregroundStyle(.tertiary)
                        }
                        if !transaction.addedNames.isEmpty {
                            Text("+ \(transaction.addedNames.joined(separator: ", "))")
                                .font(.caption2)
                                .foregroundStyle(Palette.start)
                                .lineLimit(1)
                        }
                        if !transaction.droppedNames.isEmpty {
                            Text("− \(transaction.droppedNames.joined(separator: ", "))")
                                .font(.caption2)
                                .foregroundStyle(Palette.sit)
                                .lineLimit(1)
                        }
                    }
                }
                if model.transactions.count > 5 {
                    Button(showAllMoves ? "Show fewer" : "Show all \(model.transactions.count)") {
                        showAllMoves.toggle()
                    }
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.borderless)
                }
            }
            .card()
            .motion(Motion.snappy, value: showAllMoves)
        }
    }
}

/// A link from My Team to the Board tab.
struct BoardCard: View {
    let summary: String
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "square.grid.2x2.fill")
                    .font(.title3)
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 36, height: 36)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.accentColor.opacity(0.12)))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Board").font(.headline)
                    Text(summary).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(.tertiary)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(PressableCardStyle())
        .accessibilityIdentifier("myteam.board")
    }
}


#if os(macOS)
/// The Mac's standings: the whole league in a table you can sort by record,
/// points for or points against. It sits inside the page's scroll, so it is
/// sized to its rows and doesn't scroll itself.
struct StandingsTable: View {
    let rows: [StandingsRow]
    @State private var order: [KeyPathComparator<Ranked>] = [KeyPathComparator(\.rank)]

    struct Ranked: Identifiable {
        let rank: Int
        let row: StandingsRow
        var id: Int { row.id }
        var manager: String { row.manager }
        var winPct: Double {
            let games = row.wins + row.losses + row.ties
            return games == 0 ? 0 : (Double(row.wins) + Double(row.ties) / 2) / Double(games)
        }
        var pointsFor: Double { row.pointsFor }
        var pointsAgainst: Double { row.pointsAgainst }
    }

    private var ranked: [Ranked] {
        rows.enumerated().map { Ranked(rank: $0.offset + 1, row: $0.element) }.sorted(using: order)
    }

    private static let rowHeight: CGFloat = 26

    var body: some View {
        Table(ranked, sortOrder: $order) {
            TableColumn("#", value: \.rank) { item in
                Text("\(item.rank)").monospacedDigit().foregroundStyle(.secondary)
            }
            .width(28)
            TableColumn("Team", value: \.manager) { item in
                Text(item.row.isUser ? "\(item.manager) (you)" : item.manager)
                    .fontWeight(item.row.isUser ? .semibold : .regular)
                    .lineLimit(1)
            }
            TableColumn("Record", value: \.winPct) { item in
                Text(item.row.record).monospacedDigit()
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            .width(min: 60, ideal: 70, max: 90)
            TableColumn("PF", value: \.pointsFor) { item in
                Text(String(format: "%.1f", item.pointsFor)).monospacedDigit()
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .help("Points for")
            }
            .width(min: 60, ideal: 72, max: 96)
            TableColumn("PA", value: \.pointsAgainst) { item in
                Text(String(format: "%.1f", item.pointsAgainst)).monospacedDigit()
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .help("Points against")
            }
            .width(min: 60, ideal: 72, max: 96)
        }
        .tableStyle(.inset(alternatesRowBackgrounds: true))
        .scrollDisabled(true)
        .frame(height: CGFloat(rows.count) * Self.rowHeight + 34)
        .accessibilityLabel("Standings")
    }
}
#endif
