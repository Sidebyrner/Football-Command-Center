import SwiftUI
import FCCore
import FCData

/// Player discovery on the go: every free agent (or anyone in the league),
/// searchable and sortable, and a page per player with his trends, schedule,
/// game log, profile and news. The deep, multi-panel version lives in the
/// desktop Discovery workspace; this is the same data in a phone's shape.
struct DiscoverView: View {
    @ObservedObject var model: DiscoveryModel
    let services: AppServices
    @EnvironmentObject private var linkBus: LinkBus
    @State private var scope: Scope = .freeAgents
    @State private var comparing = false
    @Environment(\.openWindow) private var openWindow
    @State private var shownFreeAgents = 100
    /// A player opened from the Mac's table (a table row can't be a link).
    @State private var opened: DiscoverPlayer?
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    #endif
    @AppStorage("discover.compareCharts") private var compareCharts: String?

    enum Scope: String, CaseIterable, Hashable {
        case freeAgents = "Free agents"
        case everyone = "Everyone"
    }

    /// The phone's comparison uses the Blue link colour's list, so it's the
    /// same list the desktop panels see on this device.
    static let compareGroup: LinkGroup = .one

    var body: some View {
        Group {
            if model.context != nil {
                #if os(macOS)
                if scope == .freeAgents { macFreeAgents } else { list }
                #else
                list
                #endif
            } else if let error = model.errorMessage, !model.isLoading {
                ScrollView {
                    LoadFailureView(title: "Could not load players", message: error) {
                        await services.loadIfConfigured(force: true)
                    }
                    .padding()
                }
            } else {
                LoadingPlaceholder(label: "Finding players…")
            }
        }
        .hubTitle("Discover")
        .searchable(text: $model.query, prompt: scope == .freeAgents ? "Free agent or team" : "Any player")
        .focusSearchOnFind()
        .toolbar { toolbar }
        .navigationDestination(for: DiscoverPlayer.self) { player in
            DiscoverPlayerView(playerID: player.id, services: services, discovery: model)
        }
        .navigationDestination(item: $opened) { player in
            DiscoverPlayerView(playerID: player.id, services: services, discovery: model)
        }
        .sheet(isPresented: $comparing) { compareSheet }
        .refreshable { await services.loadIfConfigured(force: true) }
    }

    // MARK: - List

    private var list: some View {
        List {
            Section {
                hero
                    .listRowInsets(EdgeInsets(top: Space.s, leading: Space.l, bottom: Space.m, trailing: Space.l))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
            Section {
                SlidingPicker(options: Scope.allCases, selection: $scope) { $0.rawValue }
                    .listRowSeparator(.hidden)
                if scope == .freeAgents {
                    positionChips
                        .listRowSeparator(.hidden)
                }
            }
            if scope == .freeAgents {
                freeAgents
            } else {
                everyone
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Surface.page.ignoresSafeArea())
    }

    /// The answer: the best free agent on the current sort, and how deep the
    /// pool is.
    private var hero: some View {
        let top = model.visible.first
        return ScreenHero(
            overline: "Market · Discover",
            systemImage: "binoculars",
            answer: top.map { StreamFormat.shortName($0.name) } ?? "No free agents",
            detail: top.map { row in
                let where_ = [row.position.rawValue, row.team].compactMap { $0 }.joined(separator: " · ")
                return value(row).map { "\(where_) · \($0) \(model.sort.unit ?? ""), best by \(model.sort.label.lowercased())" } ?? where_
            } ?? "Nobody at the positions your league starts.",
            stats: [("\(model.visible.count)", "free agents"), ("\(model.filterablePositions.count)", "positions")]
        )
    }

    private var positionChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                chip("All", selected: model.positionFilter == nil) { model.positionFilter = nil }
                ForEach(model.filterablePositions, id: \.self) { position in
                    chip(position.rawValue, selected: model.positionFilter == position) {
                        model.positionFilter = model.positionFilter == position ? nil : position
                    }
                }
            }
        }
        .trailingEdgeFade()
    }

    private func chip(_ label: String, selected: Bool, action: @escaping () -> Void) -> some View {
        FilterChip(title: label, isSelected: selected, action: action)
    }

    #if os(macOS)
    /// The Mac: every free agent in one sortable table that fills the window,
    /// instead of a paged list.
    private var macFreeAgents: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            hero
            SlidingPicker(options: Scope.allCases, selection: $scope) { $0.rawValue }
            positionChips
            if model.visible.isEmpty {
                Text(model.query.isEmpty ? "No free agents at the positions your league starts." : "Nobody matches “\(model.query)”.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Spacer()
            } else {
                FreeAgentTable(
                    rows: model.visible,
                    sort: Binding(
                        get: {
                            switch model.sort {
                            case .name: return nil
                            case .column(let column): return column
                            }
                        },
                        set: { model.sort = $0.map(DiscoverySort.column) ?? .name }
                    ),
                    sortsByName: true,
                    open: { opened = DiscoverPlayer(id: $0.id) },
                    actions: { row in
                        let comparing = linkBus.isComparing(row.id, in: Self.compareGroup)
                        Button {
                            toggleCompare(row.id)
                        } label: {
                            Image(systemName: comparing ? "person.2.fill" : "person.2")
                                .foregroundStyle(comparing ? Color.accentColor : Color.secondary)
                        }
                        .buttonStyle(.borderless)
                        .disabled(!comparing && !linkBus.canAddToCompare(in: Self.compareGroup))
                        .help(comparing ? "Remove from compare" : "Add to compare")
                        .accessibilityLabel(comparing ? "Remove \(row.name) from compare" : "Compare \(row.name)")
                    },
                    menu: { row in
                        Button("Open \(row.name)") { opened = DiscoverPlayer(id: row.id) }
                        compareButton(row.id)
                    },
                    actionsWidth: 34
                )
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .frame(minHeight: 240, idealHeight: 480, maxHeight: .infinity)
                Text("\(model.visible.count) free agents · sorted by \(model.sort.label.lowercased()). Click a column to rank by it; double-click a player to open him.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, Space.l)
        .padding(.vertical, Space.m)
        .frame(minHeight: 0, maxHeight: .infinity, alignment: .topLeading)
        .background(Surface.page.ignoresSafeArea())
    }
    #endif

    private var freeAgents: some View {
        let rows = Array(model.visible.prefix(shownFreeAgents))
        return Section {
            if rows.isEmpty {
                Text(model.query.isEmpty ? "No free agents at the positions your league starts." : "Nobody matches “\(model.query)”.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            ForEach(rows) { row in
                NavigationLink(value: DiscoverPlayer(id: row.id)) {
                    DiscoverRow(playerID: row.id, name: row.name, position: row.position,
                                detail: [row.team, row.opponent].compactMap { $0 }.joined(separator: " · "),
                                badge: row.injuryTag.flatMap(WaiverTargetsPanel.badge),
                                value: value(row), unit: model.sort.unit,
                                comparing: linkBus.isComparing(row.id, in: Self.compareGroup))
                }
                .accessibilityIdentifier("discover.row")
                .swipeActions(edge: .trailing) { compareAction(row.id) }
                .contextMenu { compareButton(row.id) }
            }
            ShowMoreButton(shown: $shownFreeAgents, total: model.visible.count, page: 100)
        } footer: {
            Text("\(min(shownFreeAgents, model.visible.count)) of \(model.visible.count) · sorted by \(model.sort.label.lowercased()). Swipe left to compare — it goes on your watchlist.")
        }
        .onChange(of: model.query) { shownFreeAgents = 100 }
    }

    @ViewBuilder
    private var everyone: some View {
        if let context = model.context {
            let matches = PlayerLookup.matches(model.query, in: context, limit: 40)
            Section {
                if model.query.trimmingCharacters(in: .whitespaces).isEmpty {
                    Text("Search any player in the league — rostered or not.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                } else if matches.isEmpty {
                    Text("Nobody matches “\(model.query)”.").font(.footnote).foregroundStyle(.secondary)
                }
                ForEach(matches, id: \.id) { player in
                    NavigationLink(value: DiscoverPlayer(id: player.id)) {
                        DiscoverRow(playerID: player.id, name: player.name, position: player.position,
                                    detail: [player.team, context.availability(ofSleeperID: player.id).label]
                                        .compactMap { $0 }.joined(separator: " · "),
                                    badge: StartAvailability.of(player.id, context: context).badge,
                                    value: context.sleeperPointsPerGame(player.id).map(PanelFormat.points),
                                    unit: "pts/gm",
                                    comparing: linkBus.isComparing(player.id, in: Self.compareGroup))
                    }
                    .accessibilityIdentifier("discover.row")
                    .swipeActions(edge: .trailing) { compareAction(player.id) }
                    .contextMenu { compareButton(player.id) }
                }
            }
        }
    }

    private func value(_ row: WaiverRow) -> String? {
        guard case .column(let column) = model.sort, let value = row.value(column) else { return nil }
        if column.isPercent { return "\(Int((value * 100).rounded()))%" }
        if column == .trending { return "\(Int(value))" }
        if column == .projectedOverLine { return PanelFormat.signed(value) }
        return PanelFormat.points(value)
    }

    // MARK: - Compare

    private func compareAction(_ id: String) -> some View {
        let comparing = linkBus.isComparing(id, in: Self.compareGroup)
        return Button {
            toggleCompare(id)
        } label: {
            Label(comparing ? "Remove" : "Compare", systemImage: comparing ? "person.2.slash" : "person.2")
        }
        .tint(comparing ? .gray : .accentColor)
    }

    private func compareButton(_ id: String) -> some View {
        let comparing = linkBus.isComparing(id, in: Self.compareGroup)
        return Button {
            toggleCompare(id)
        } label: {
            Label(comparing ? "Remove from compare" : "Add to compare", systemImage: "person.2")
        }
        .disabled(!comparing && !linkBus.canAddToCompare(in: Self.compareGroup))
    }

    private func toggleCompare(_ id: String) {
        let group = Self.compareGroup
        linkBus.publish(linkBus.isComparing(id, in: group) ? .removeCompare(id) : .addCompare(id), to: group)
    }

    /// The compare sheet's charts, kept between launches like a panel's.
    private var compareChartSettings: PanelSettingsUpdate {
        var settings = PanelSettings.default
        settings.extra["charts"] = compareCharts
        return PanelSettingsUpdate(settings: settings) { next in compareCharts = next.extra["charts"] }
    }

    @ViewBuilder
    private var compareSheet: some View {
        #if os(iOS)
        if horizontalSizeClass == .compact {
            NavigationStack {
                PhoneCompareView(services: services, discovery: model, watchlist: services.watchlist)
            }
            .presentationDetents([.large])
        } else {
            panelCompareSheet
        }
        #else
        panelCompareSheet
        #endif
    }

    private var panelCompareSheet: some View {
        NavigationStack {
            ComparePanel(services: services, discovery: model, rows: 6)
                .environment(\.panelLinkGroup, Self.compareGroup)
                .environment(\.linkPublish, LinkPublishAction(group: Self.compareGroup) { [linkBus] change in
                    linkBus.publish(change, to: Self.compareGroup)
                })
                .environment(\.panelSettingsUpdate, compareChartSettings)
                .navigationTitle("Compare")
                #if os(iOS)
                .navigationBarTitleDisplayMode(.inline)
                #endif
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { comparing = false } }
                }
        }
        .presentationDetents([.large])
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            Menu {
                Picker("Sort", selection: $model.sort) {
                    ForEach(DiscoverySort.all) { Text($0.label).tag($0) }
                }
                Toggle("Rival benches", isOn: $model.includeRivalBenches)
            } label: {
                Label("Sort", systemImage: "arrow.up.arrow.down")
            }
            .disabled(scope == .everyone)
            Button {
                #if os(macOS)
                openWindow(id: CompareWindow.sceneID)
                #else
                comparing = true
                #endif
            } label: {
                let count = linkBus.compareList(for: Self.compareGroup).count
                Label(count == 0 ? "Compare" : "Compare \(count)", systemImage: "person.2.crop.square.stack")
            }
            .accessibilityIdentifier("discover.compare")
            #if os(macOS)
            .help("Open the comparison in its own window")
            #endif
        }
    }
}

/// A player to open, as a navigation value.
struct DiscoverPlayer: Hashable {
    let id: String
}

private struct DiscoverRow: View {
    let playerID: String
    let name: String
    let position: Position?
    let detail: String
    let badge: String?
    let value: String?
    let unit: String?
    let comparing: Bool

    var body: some View {
        HStack(spacing: 10) {
            PlayerAvatar(sleeperID: playerID, name: name, position: position, size: 36)
                .overlay(alignment: .bottomTrailing) {
                    if comparing {
                        Image(systemName: "person.2.circle.fill")
                            .font(.caption)
                            .foregroundStyle(Color.accentColor)
                            .background(Circle().fill(.background))
                    }
                }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(name).font(.subheadline.weight(.semibold)).lineLimit(1)
                    PositionChip(position: position)
                    if let badge { InjuryBadge(label: badge) }
                }
                Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 0) {
                Text(value ?? "—")
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(value == nil ? .tertiary : .primary)
                if let unit, !unit.isEmpty { Text(unit).font(.caption2).foregroundStyle(.tertiary) }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Player page

/// Everything about one player, stacked for a phone: trends first, then his
/// schedule, game log, profile and news.
struct DiscoverPlayerView: View {
    let playerID: String
    let services: AppServices
    @ObservedObject var discovery: DiscoveryModel

    var body: some View {
        if let context = discovery.context {
            DiscoverPlayerPage(card: services.playerCard(playerID, context: context), context: context, discovery: discovery)
        } else {
            LoadingPlaceholder(label: "Loading…")
        }
    }
}

private struct DiscoverPlayerPage: View {
    @ObservedObject var card: PlayerCardModel
    let context: LeagueContext
    @ObservedObject var discovery: DiscoveryModel
    @EnvironmentObject private var linkBus: LinkBus
    @State private var metric: PlayerMetric = .fantasyPoints
    /// Overlay the compare list's lines on his trend.
    @State private var overlay = true
    @State private var hidden: Set<String> = []

    private var others: [String] { linkBus.compareList(for: DiscoverView.compareGroup).filter { $0 != card.id } }

    private var metrics: [PlayerMetric] { PlayerMetric.allCases.filter { $0.applies(to: card.position) } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                section("Trends", systemImage: "chart.xyaxis.line") {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(metrics) { option in
                                FilterChip(title: option.label, isSelected: option == metric) {
                                    withAnimation(Motion.snappy) { metric = option }
                                }
                            }
                        }
                    }
                    if let index = discovery.metrics {
                        if !others.isEmpty {
                            Toggle(isOn: $overlay.animation(Motion.snappy)) {
                                Label("Overlay compare list (\(others.count))", systemImage: "person.2")
                                    .font(.caption.weight(.semibold))
                            }
                            .toggleStyle(.switch)
                            .controlSize(.mini)
                            .accessibilityIdentifier("discover.trendOverlay")
                        }
                        if overlay, !others.isEmpty {
                            let trend = TrendComparison.build(
                                index: index, metric: metric, compareIDs: linkBus.compareList(for: DiscoverView.compareGroup),
                                focusedID: card.id, scope: .compare, lastN: 8
                            )
                            TrendComparisonChart(comparison: trend, hidden: hidden, height: 200)
                            TrendLegend(comparison: trend, hidden: $hidden)
                            TrendSummaryTable(comparison: trend)
                        } else {
                            MetricSummaryView(index: index, playerID: card.id, metric: metric, lastN: 8)
                        }
                    }
                }
                section("Schedule & strength of schedule", systemImage: "calendar") {
                    SchedulePanel(card: card, context: context, discovery: discovery)
                }
                section("Game log", systemImage: "list.bullet.rectangle") {
                    GameLogPanel(card: card, rows: 8)
                }
                section("Profile", systemImage: "person.crop.rectangle") {
                    PlayerProfilePanel(card: card)
                }
                section("News", systemImage: "newspaper") {
                    PlayerNewsPanel(card: card, rows: 5)
                }
            }
            .padding()
        }
        .accessibilityIdentifier("discover.page")
        .environment(\.panelInline, true)
        .navigationTitle(card.name)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                let comparing = linkBus.isComparing(card.id, in: DiscoverView.compareGroup)
                Button {
                    linkBus.publish(comparing ? .removeCompare(card.id) : .addCompare(card.id), to: DiscoverView.compareGroup)
                } label: {
                    Label(comparing ? "In compare" : "Compare", systemImage: comparing ? "checkmark.circle.fill" : "plus.circle")
                }
                .disabled(!comparing && !linkBus.canAddToCompare(in: DiscoverView.compareGroup))
                .sensoryFeedback(.selection, trigger: comparing)
            }
        }
        .task(id: card.id) {
            await card.load()
            if !metric.applies(to: card.position) { metric = .fantasyPoints }
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            PlayerAvatar(sleeperID: card.id, name: card.name, position: card.position, size: 56)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(card.name).font(.title3.weight(.bold)).lineLimit(1).minimumScaleFactor(0.8)
                    PositionChip(position: card.position)
                    if let badge = StartAvailability.of(card.id, context: context).badge { InjuryBadge(label: badge) }
                }
                Text([card.team, card.status?.opponent.map { "vs \($0) this week" }, card.status?.availability.label]
                    .compactMap { $0 }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                HStack(spacing: 14) {
                    if let ppg = context.sleeperPointsPerGame(card.id) {
                        StatPill(label: "pts/gm", value: PanelFormat.points(ppg))
                    }
                    if let projected = card.rotowireThisWeek {
                        StatPill(label: "proj this week", value: PanelFormat.points(projected))
                    }
                    if let ros = card.commandCenter?.restOfSeasonPerGame {
                        StatPill(label: "rest of season", value: PanelFormat.points(ros))
                    }
                }
                .padding(.top, 2)
            }
        }
    }

    private func section<Content: View>(_ title: String, systemImage: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: title, systemImage: systemImage)
            content()
        }
        .card()
    }
}
