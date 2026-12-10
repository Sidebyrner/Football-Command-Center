#if os(macOS)
import SwiftUI
import FCCore
import FCData

/// The Mac's free-agent table, shared by Waivers and Discover: every measure
/// in its own column, ranked by clicking a header.
///
/// The screen's model still does the ranking — a header click sets its sort,
/// so the robust paces and "absent sinks to the bottom" rules are the same as
/// on the phone. Clicking the same header again flips the order of the ranked
/// rows; the unranked ones stay at the bottom.
struct FreeAgentTable<Actions: View, Menu: View>: View {
    /// In the model's ranked order.
    let rows: [WaiverRow]
    /// The measure the rows are ranked on; nil ranks by name.
    @Binding var sort: WaiverSort?
    /// Whether the Player column ranks by name (Discover) or not (Waivers).
    var sortsByName = false
    /// Opens a row: double-click or Return.
    let open: (WaiverRow) -> Void
    @ViewBuilder let actions: (WaiverRow) -> Actions
    @ViewBuilder let menu: (WaiverRow) -> Menu
    var actionsWidth: CGFloat = 64

    @State private var selection: WaiverRow.ID?
    @State private var ascending = false
    /// The table takes the keyboard when the screen opens, so ↑↓ move
    /// through players and Return opens one without reaching for the mouse.
    /// Find (⌘F) and a click elsewhere still take focus away from it.
    @FocusState private var focused: Bool

    var body: some View {
        Table(displayed, selection: $selection, sortOrder: sortOrder) {
            TableColumn("Player", value: \.name) { row in
                HStack(spacing: 8) {
                    PlayerAvatar(sleeperID: row.id, name: row.name, position: row.position, size: 20)
                    Text(row.name).fontWeight(.medium).lineLimit(1)
                    PositionChip(position: row.position)
                    if let badge = row.outlierBadge {
                        QuietBadge(text: badge)
                            .help("Ranked on a pace that caps that game; the pts/gm shown is raw.")
                    }
                }
            }
            .width(min: 170, ideal: 200)
            TableColumn("Team") { row in
                Text(Self.teamText(row))
                    .foregroundStyle(row.availability == .freeAgent ? Color.secondary : Palette.caution)
                    .lineLimit(1)
                    .help(Self.teamText(row))
            }
            .width(min: 80, ideal: 110)
            Group {
                measure(.projectedOverLine, "Over line", \.kOverLine)
                measure(.projected, "Proj", \.kProjected)
                measure(.expectedPoints, "xPts", \.kExpected)
                measure(.snapShare, "Snap %", \.kSnap)
                measure(.targetShare, "Tgt %", \.kTarget)
            }
            Group {
                measure(.redZone, "RZ", \.kRedZone)
                measure(.sleeperPointsPerGame, "Pts/gm", \.kSleeperPPG)
                measure(.seasonPointsPerGame, "Stats pts/gm", \.kSeasonPPG)
                measure(.trending, "Adds", \.kTrending)
                TableColumn("") { row in actions(row) }
                    .width(actionsWidth)
            }
        }
        .tableStyle(.inset(alternatesRowBackgrounds: true))
        .contextMenu(forSelectionType: WaiverRow.ID.self) { ids in
            if let id = ids.first, let row = rows.first(where: { $0.id == id }) {
                menu(row)
            }
        } primaryAction: { ids in
            // Double-click or Return opens the row, like opening a file.
            if let id = ids.first, let row = rows.first(where: { $0.id == id }) { open(row) }
        }
        .onChange(of: sort) { ascending = false }
        .focused($focused)
        // Not defaultFocus: the sidebar's list claims the window's default
        // focus first, so the table asks once it is on screen.
        .task { focused = true }
        .accessibilityLabel("Free agents")
    }

    // MARK: - Rows and order

    private var displayed: [WaiverRow] {
        guard ascending else { return rows }
        guard let sort else { return rows.reversed() }
        let ranked = rows.filter { $0.value(sort) != nil }
        return ranked.reversed() + rows.filter { $0.value(sort) == nil }
    }

    private var sortOrder: Binding<[KeyPathComparator<WaiverRow>]> {
        Binding(
            get: { [Self.comparator(sort, ascending: ascending)] },
            set: { new in
                guard let first = new.first else { return }
                let picked: WaiverSort?
                if first.keyPath == \WaiverRow.name {
                    guard sortsByName else { return }
                    picked = nil
                } else if let match = WaiverSort.allCases.first(where: {
                    Self.comparator($0, ascending: false).keyPath == first.keyPath
                }) {
                    picked = match
                } else {
                    return
                }
                if picked == sort {
                    ascending = first.order == (picked == nil ? .reverse : .forward)
                } else {
                    sort = picked
                }
            }
        )
    }

    /// Measures rank high-to-low; names rank A to Z.
    private static func comparator(_ sort: WaiverSort?, ascending: Bool) -> KeyPathComparator<WaiverRow> {
        guard let sort else {
            return KeyPathComparator(\.name, order: ascending ? .reverse : .forward)
        }
        let order: SortOrder = ascending ? .forward : .reverse
        switch sort {
        case .projectedOverLine: return KeyPathComparator(\.kOverLine, order: order)
        case .projected: return KeyPathComparator(\.kProjected, order: order)
        case .expectedPoints: return KeyPathComparator(\.kExpected, order: order)
        case .snapShare: return KeyPathComparator(\.kSnap, order: order)
        case .targetShare: return KeyPathComparator(\.kTarget, order: order)
        case .redZone: return KeyPathComparator(\.kRedZone, order: order)
        case .sleeperPointsPerGame: return KeyPathComparator(\.kSleeperPPG, order: order)
        case .seasonPointsPerGame: return KeyPathComparator(\.kSeasonPPG, order: order)
        case .trending: return KeyPathComparator(\.kTrending, order: order)
        }
    }

    // MARK: - Cells

    private func measure(_ column: WaiverSort, _ title: String, _ key: KeyPath<WaiverRow, Double>)
        -> TableColumn<WaiverRow, KeyPathComparator<WaiverRow>, some View, Text> {
        TableColumn(title, value: key) { row in
            Group {
                if let value = row.value(column) {
                    Text(WaiverBoardView.valueText(value, column))
                        .fontWeight(column == sort ? .semibold : .regular)
                } else {
                    Text("—").foregroundStyle(.tertiary)
                }
            }
            .monospacedDigit()
            .frame(maxWidth: .infinity, alignment: .trailing)
            .help(column.label)
        }
        .width(min: 44, ideal: column == .seasonPointsPerGame ? 84 : 56)
    }

    static func teamText(_ row: WaiverRow) -> String {
        [row.team, row.opponent.map { "vs \($0)" }, row.playsThisWeek ? nil : "bye", row.injuryTag,
         row.availability == .freeAgent ? nil : row.availability.label,
         row.isLocked ? "locked" : nil]
            .compactMap { $0 }.joined(separator: " · ")
    }
}

/// The waiver board's table: a row opens the Player Card, and the + claims.
struct WaiverTable: View {
    @ObservedObject var model: WaiverBoardModel
    let context: LeagueContext
    @Binding var adding: WaiverRow?
    @Environment(\.openPlayerCard) private var openPlayerCard
    @Environment(\.watchlist) private var watchlist

    var body: some View {
        FreeAgentTable(
            rows: model.rows,
            sort: Binding(get: { model.sort }, set: { if let next = $0 { model.sort = next } }),
            open: { openPlayerCard($0.id, context: context) },
            actions: { row in
                HStack(spacing: 4) {
                    Button {
                        adding = row
                    } label: {
                        Image(systemName: "plus.circle.fill").foregroundStyle(Color.accentColor)
                    }
                    .buttonStyle(.borderless)
                    .help("Claim \(row.name) — shows what each drop does")
                    .accessibilityLabel("Claim \(row.name)")
                    if let watchlist {
                        WatchButton(watchlist: watchlist, playerID: row.id, name: row.name, compact: true)
                    }
                }
            },
            menu: { row in
                Button("Open Player Card") { openPlayerCard(row.id, context: context) }
                Button("Claim \(row.name)…") { adding = row }
            },
            actionsWidth: watchlist == nil ? 34 : 64
        )
    }
}

/// Sort keys for the table's columns: a missing measure sorts below every
/// real one. Only used to name the column; the model does the ranking.
private extension WaiverRow {
    var kOverLine: Double { value(.projectedOverLine) ?? -.infinity }
    var kProjected: Double { value(.projected) ?? -.infinity }
    var kExpected: Double { value(.expectedPoints) ?? -.infinity }
    var kSnap: Double { value(.snapShare) ?? -.infinity }
    var kTarget: Double { value(.targetShare) ?? -.infinity }
    var kRedZone: Double { value(.redZone) ?? -.infinity }
    var kSleeperPPG: Double { value(.sleeperPointsPerGame) ?? -.infinity }
    var kSeasonPPG: Double { value(.seasonPointsPerGame) ?? -.infinity }
    var kTrending: Double { value(.trending) ?? -.infinity }
}
#endif
