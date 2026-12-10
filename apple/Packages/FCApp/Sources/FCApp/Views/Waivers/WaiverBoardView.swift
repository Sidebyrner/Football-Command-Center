import SwiftUI
import FCCore
import FCData

/// Waiver Board — every free agent with what he has been doing and what he is
/// projected to do, ranked on one named column at a time. The league's own
/// waiver rules sit at the top because they price every move on the list.
public struct WaiverBoardView: View {
    @ObservedObject var model: WaiverBoardModel
    @State private var adding: WaiverRow?
    @State private var shown = WaiverBoardView.page
    /// The Mac's bench-and-sources inspector. Closed by default, so every
    /// column of the table fits; it remembers being opened.
    @AppStorage("waivers.inspector") private var showInspector = false
    @Environment(\.openPlayerCard) private var openPlayerCard
    private static let page = 60
    @Environment(\.watchlist) private var watchlist

    public init(model: WaiverBoardModel) {
        self.model = model
    }

    public var body: some View {
        Group {
            #if os(macOS)
            if let context = model.context { macBoard(context: context) } else { scrollingBoard }
            #else
            scrollingBoard
            #endif
        }
        .background(Surface.page.ignoresSafeArea())
        .refreshable { await model.refresh() }
        .sensoryFeedback(.success, trigger: model.refreshCount)
        .hubTitle("Waivers")
        .searchable(text: $model.query, prompt: "Player or team")
        .focusSearchOnFind()
        .sheet(item: $adding) { row in
            AddDropSheet(model: model, add: row)
        }
    }

    private var scrollingBoard: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.xl) {
                if let error = model.errorMessage, model.context != nil {
                    InlineErrorBanner(message: error)
                }
                if model.context == nil, model.isLoading || model.errorMessage == nil {
                    LoadingPlaceholder(label: "Ranking the waiver wire…")
                } else if model.context == nil, let error = model.errorMessage {
                    LoadFailureView(title: "Could not load your league", message: error) { await model.refresh() }
                } else if let context = model.context {
                    hero
                    ScreenSection(title: "Rank by", systemImage: "arrow.up.arrow.down") { controls }
                    ScreenSection(title: "Free agents", systemImage: "tray.and.arrow.down",
                                  count: model.rows.isEmpty ? nil : min(model.rows.count, 60)) {
                        boardList(context: context)
                    }
                    dropSection
                    AboutThisData {
                        if let facts = model.facts {
                            CoverageNote(text: WaiverFactsStrip.detail(facts))
                        }
                        FreshnessBanner(provenance: context.provenance)
                        ForEach(model.sourceNotes, id: \.self) { CoverageNote(text: $0) }
                    }
                }
            }
            .padding(.horizontal, Space.l)
            .padding(.vertical, Space.m)
            .frame(maxWidth: .infinity, alignment: .leading)
            .motion(Motion.snappy, value: model.sort)
            .motion(Motion.snappy, value: model.positionFilter)
            .onChange(of: model.sort) { shown = Self.page }
            .onChange(of: model.positionFilter) { shown = Self.page }
        }
    }

    #if os(macOS)
    /// The Mac: the answer and filters on top, then every free agent in a
    /// sortable table that fills the window. Your bench and the sources move
    /// to an inspector, so the table keeps the height.
    private func macBoard(context: LeagueContext) -> some View {
        VStack(alignment: .leading, spacing: Space.m) {
            if let error = model.errorMessage {
                InlineErrorBanner(message: error)
            }
            hero
            controls
            if model.rows.isEmpty {
                boardList(context: context)
            } else {
                WaiverTable(model: model, context: context, adding: $adding)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .frame(minHeight: 240, idealHeight: 480, maxHeight: .infinity)
                if model.unvaluedCount > 0 {
                    Text("\(model.unvaluedCount) listed without this measure, at the bottom — absent, not zero.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.horizontal, Space.l)
        .padding(.vertical, Space.m)
        .frame(minHeight: 0, maxHeight: .infinity, alignment: .topLeading)
        .inspector(isPresented: $showInspector) {
            ScrollView {
                VStack(alignment: .leading, spacing: Space.l) {
                    dropSection
                    AboutThisData {
                        if let facts = model.facts {
                            CoverageNote(text: WaiverFactsStrip.detail(facts))
                        }
                        FreshnessBanner(provenance: context.provenance)
                        ForEach(model.sourceNotes, id: \.self) { CoverageNote(text: $0) }
                    }
                }
                .padding(Space.m)
            }
            .inspectorColumnWidth(min: 260, ideal: 300, max: 380)
        }
        .toolbar {
            ToolbarItem {
                Button {
                    showInspector.toggle()
                } label: {
                    Label("Your bench and sources", systemImage: "sidebar.trailing")
                }
                .help(showInspector ? "Hide your bench and sources" : "Show your bench and sources")
            }
        }
    }
    #endif

    // MARK: - Hero

    /// The answer: who to claim first, and what your league lets you spend.
    private var hero: some View {
        let top = model.rows.first
        var stats: [(value: String, label: String)] = []
        if let facts = model.facts {
            if facts.system != .unknown { stats.append((WaiverFactsStrip.systemShort(facts), "system")) }
            if let faab = facts.faabRemaining { stats.append(("$\(faab)", "FAAB left")) }
            if let position = facts.waiverPosition { stats.append(("#\(position)", "priority")) }
        }
        return ScreenHero(
            overline: "Market · Waivers",
            systemImage: "tray.and.arrow.down",
            answer: top.map { StreamFormat.shortName($0.name) } ?? "Nobody yet",
            detail: top.map { row in
                let where_ = [row.position.rawValue, row.team].compactMap { $0 }.joined(separator: " · ")
                guard let value = row.value(model.sort) else { return "\(where_) · top by \(model.sort.label.lowercased())" }
                return "\(where_) · \(Self.valueText(value, model.sort)) \(model.sort.unit)"
            } ?? "No free agent has this measure yet.",
            stats: stats
        )
    }

    static func valueText(_ value: Double, _ sort: WaiverSort) -> String {
        if sort.isPercent { return value.formatted(.percent.precision(.fractionLength(0))) }
        if sort == .trending { return value.formatted(.number.notation(.compactName)) }
        if sort == .projectedOverLine { return (value >= 0 ? "+" : "") + value.formatted(.number.precision(.fractionLength(1))) }
        return value.formatted(.number.precision(.fractionLength(1)))
    }

    // MARK: - Controls

    private var controls: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Menu {
                    Picker("Rank by", selection: $model.sort) {
                        ForEach(WaiverSort.allCases) { Text($0.label).tag($0) }
                    }
                } label: {
                    Label(model.sort.label, systemImage: "arrow.up.arrow.down")
                        .font(.footnote.weight(.semibold))
                }
                .menuStyle(.button)
                .buttonStyle(.bordered)
                .controlSize(.small)
                Spacer()
                Toggle(isOn: $model.includeRivalBenches) {
                    Text("Rival benches").font(.caption)
                }
                .toggleStyle(.switch)
                .controlSize(.mini)
                .fixedSize()
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    filterChip(label: "All", selected: model.positionFilter == nil) { model.positionFilter = nil }
                    ForEach(model.filterablePositions, id: \.self) { position in
                        filterChip(label: position.rawValue, selected: model.positionFilter == position) {
                            model.positionFilter = model.positionFilter == position ? nil : position
                        }
                    }
                    filterChip(label: "Plays this week", selected: model.playingThisWeekOnly) {
                        model.playingThisWeekOnly.toggle()
                    }
                }
            }
            .trailingEdgeFade()
            Text(model.sort.source)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func filterChip(label: String, selected: Bool, action: @escaping () -> Void) -> some View {
        FilterChip(title: label, isSelected: selected, action: action)
    }

    // MARK: - Board

    @ViewBuilder
    private func boardList(context: LeagueContext) -> some View {
        if model.rows.isEmpty {
            Text("Nobody matches. Loosen the filters, or the sources this board reads are unavailable — see the notes below.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .card()
        } else {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(model.rows.prefix(shown).enumerated()), id: \.element.id) { offset, row in
                    // A tap on the row opens the Player Card; claiming is its own
                    // button, and the star sits beside both.
                    HStack(spacing: 2) {
                        Button {
                            openPlayerCard(row.id, context: context)
                        } label: {
                            WaiverRowView(row: row, sort: model.sort)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Opens the player card")
                        .playerCardMenu(row.id, context: model.context)
                        Button {
                            adding = row
                        } label: {
                            Image(systemName: "plus.circle.fill")
                                .font(.title3)
                                .foregroundStyle(Color.accentColor)
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Claim \(row.name)")
                        .accessibilityHint("Shows what each drop does")
                        if let watchlist {
                            WatchButton(watchlist: watchlist, playerID: row.id, name: row.name)
                                .frame(width: 44)
                        }
                    }
                    .appear(index: min(offset, 12))
                }
                ShowMoreButton(shown: $shown, total: model.rows.count, page: Self.page)
                if watchlist != nil {
                    Text("Tap ☆ to shortlist a player for side-by-side comparison.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                if model.unvaluedCount > 0 {
                    Text("\(model.unvaluedCount) listed without this measure, at the bottom — absent, not zero.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    // MARK: - Drops

    @ViewBuilder
    private var dropSection: some View {
        if !model.dropCandidates.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(
                    title: "Your bench, weakest first",
                    subtitle: "Ranked on this week's projection. IR-eligible players free a bench spot without a drop.",
                    systemImage: "tray.and.arrow.up"
                )
                ForEach(model.dropCandidates) { candidate in
                    HStack(spacing: 8) {
                        PositionChip(position: candidate.row.position)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(candidate.row.name).font(.subheadline.weight(.medium))
                            Text([candidate.row.team, candidate.row.injuryTag,
                                  candidate.irEligible ? "IR-eligible" : nil,
                                  candidate.maybeIRWithLeagueSetting ? "IR-eligible if your league allows Out" : nil,
                                  candidate.row.isLocked ? "locked" : nil]
                                    .compactMap { $0 }.joined(separator: " · "))
                                .font(.caption2)
                                .foregroundStyle(candidate.irEligible ? Palette.start : Color.secondary)
                        }
                        Spacer()
                        if let projected = candidate.row.projected {
                            StatPill(label: "proj", value: projected.formatted(.number.precision(.fractionLength(1))))
                        } else {
                            Text("no proj").font(.caption2).foregroundStyle(.tertiary)
                        }
                    }
                }
            }
            .card()
        }
    }
}

// MARK: - Rows

struct WaiverRowView: View {
    let row: WaiverRow
    let sort: WaiverSort

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            PlayerAvatar(sleeperID: row.id, name: row.name, position: row.position, size: 32)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(row.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                    PositionChip(position: row.position)
                    if let badge = row.outlierBadge {
                        QuietBadge(text: badge)
                            .help("Ranked on a pace that caps that game; the pts/gm shown is raw.")
                    }
                }
                Text(subtitle)
                    .font(.caption2)
                    .foregroundStyle(row.availability == .freeAgent ? Color.secondary : Palette.caution)
                    .lineLimit(1)
                if !row.coversWeeks.isEmpty {
                    WeekChips(weeks: row.coversWeeks, prefix: "covers")
                }
            }
            Spacer(minLength: 4)
            secondary
            VStack(alignment: .trailing, spacing: 1) {
                if let value = row.value(sort) {
                    Text(format(value, sort))
                        .font(.subheadline.weight(.semibold).monospacedDigit())
                        .contentTransition(.numericText())
                } else {
                    Text("—").font(.subheadline).foregroundStyle(.tertiary)
                }
                Text(sort.unit).font(.caption2).foregroundStyle(.secondary)
            }
            .frame(minWidth: 52, alignment: .trailing)
        }
        .card(padding: 10)
        .contentShape(Rectangle())
        // Read the row as one item, so the number is heard with its unit
        // rather than as a loose figure after the name.
        .accessibilityElement(children: .combine)
    }

    private var subtitle: String {
        [row.team, row.opponent.map { "vs \($0)" }, row.playsThisWeek ? nil : "bye", row.injuryTag,
         row.availability == .freeAgent ? nil : row.availability.label,
         row.isLocked ? "locked" : nil]
            .compactMap { $0 }.joined(separator: " · ")
    }

    /// Two supporting numbers the current sort is not already showing.
    @ViewBuilder
    private var secondary: some View {
        let others: [WaiverSort] = [.projected, .snapShare, .expectedPoints].filter { $0 != sort }
        HStack(spacing: 8) {
            ForEach(others.prefix(2)) { other in
                if let value = row.value(other) {
                    StatPill(label: other.unit, value: format(value, other), tint: .secondary)
                }
            }
        }
    }

    private func format(_ value: Double, _ sort: WaiverSort) -> String {
        if sort.isPercent { return value.formatted(.percent.precision(.fractionLength(0))) }
        if sort == .trending { return value.formatted(.number.notation(.compactName)) }
        if sort == .projectedOverLine { return (value >= 0 ? "+" : "") + value.formatted(.number.precision(.fractionLength(1))) }
        return value.formatted(.number.precision(.fractionLength(1)))
    }
}

struct WaiverFactsStrip: View {
    let facts: WaiverFacts

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 14) {
                StatPill(label: "system", value: systemShort)
                if let position = facts.waiverPosition {
                    StatPill(label: "your priority", value: "#\(position)")
                }
                if let faab = facts.faabRemaining {
                    StatPill(label: "FAAB left", value: "$\(faab)")
                }
                StatPill(label: "IR free", value: "\(facts.irFree) of \(facts.irSlots)")
                Spacer()
            }
            Text(detail)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .card()
    }

    private var systemShort: String { Self.systemShort(facts) }

    static func systemShort(_ facts: WaiverFacts) -> String {
        switch facts.system {
        case .rolling: return "Rolling"
        case .reverseStandings: return "Rev. standings"
        case .faab: return "FAAB"
        case .unknown: return "Unknown"
        }
    }

    private var detail: String { Self.detail(facts) }

    static func detail(_ facts: WaiverFacts) -> String {
        var parts = [facts.system.label]
        if let day = facts.processingDay { parts.append("claims process \(day)") }
        parts.append("read live from your league settings")
        return parts.joined(separator: " · ")
    }
}

// MARK: - Add / drop

struct AddDropSheet: View {
    @ObservedObject var model: WaiverBoardModel
    let add: WaiverRow
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Claim \(add.name)").font(.title3.weight(.bold))
                        Text("What each drop does to your best lineup this week, on the projection.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    WaiverRowView(row: add, sort: .projected)
                    if model.dropCandidates.isEmpty {
                        Text("No bench player to drop — you would need to move someone to IR first.")
                            .font(.footnote).foregroundStyle(.secondary).card()
                    }
                    ForEach(model.dropCandidates) { drop in
                        let effect = model.pairEffect(add: add, drop: drop)
                        HStack(spacing: 8) {
                            PositionChip(position: drop.row.position)
                            VStack(alignment: .leading, spacing: 1) {
                                Text("Drop \(drop.row.name)").font(.subheadline.weight(.medium))
                                if let note = effect.note {
                                    Text(note).font(.caption2).foregroundStyle(.secondary)
                                } else if let before = effect.before, let after = effect.after {
                                    Text("lineup \(before.formatted(.number.precision(.fractionLength(1)))) → \(after.formatted(.number.precision(.fractionLength(1))))")
                                        .font(.caption2).foregroundStyle(.secondary)
                                }
                                if drop.irEligible {
                                    Text("IR-eligible — park him instead of dropping").font(.caption2).foregroundStyle(Palette.start)
                                }
                            }
                            Spacer()
                            if let delta = effect.delta {
                                StatPill(
                                    label: "this week",
                                    value: (delta >= 0 ? "+" : "") + delta.formatted(.number.precision(.fractionLength(1))),
                                    tint: delta > 0 ? Palette.start : (delta < 0 ? Palette.sit : .secondary)
                                )
                            }
                        }
                        .card()
                    }
                    if let context = model.context, let url = SleeperLinks.team(for: context) {
                        Link(destination: url) {
                            Label("Make the claim in \(context.provider.label)", systemImage: "arrow.up.forward.app")
                                .font(.caption.weight(.semibold))
                        }
                    }
                }
                .padding()
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .navigationTitle("Add / drop")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
            }
        }
        #if os(iOS)
        .presentationDetents([.large])
        #else
        .frame(minWidth: 520, minHeight: 520)
        #endif
    }
}
