#if os(macOS)
import SwiftUI
import FCCore
import FCData

/// A Player Card in its own Mac window — opened from any row, closed with ⌘W,
/// and as many open at once as you like.
///
/// The card is the one the click built (`AppServices.playerCards`). A window
/// restored at launch, before that card exists, builds one from the league
/// once it has loaded.
public struct PlayerCardWindow: View {
    public static let sceneID = "player-card"

    let playerID: String
    let services: AppServices
    let router: AppRouter
    @ObservedObject private var dashboard: DashboardModel
    @Environment(\.openWindow) private var openWindow

    public init(playerID: String, services: AppServices, router: AppRouter) {
        self.playerID = playerID
        self.services = services
        self.router = router
        self.dashboard = services.dashboard
    }

    public var body: some View {
        Group {
            if let model = services.playerCards.cached(playerID)
                ?? dashboard.context.map({ services.playerCard(playerID, context: $0) }) {
                PlayerCardWindowContent(model: model, watchlist: services.watchlist)
            } else {
                ProgressView("Loading your league…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .task { await services.loadIfConfigured() }
            }
        }
        .frame(minWidth: 420, idealWidth: 480, minHeight: 520, idealHeight: 720)
        .tint(services.settingsModel.settings.accentTheme.color)
        .environment(\.appServices, services)
        .environmentObject(services.linkBus)
        .environment(\.watchlist, services.watchlist)
        .environment(\.openScreen, OpenScreenAction { [router] screen in router.open(screen) })
        .environment(\.openTrade, OpenTradeAction { [router, services] prefill in
            router.open(.trades)
            Task { await services.trades.open(prefill) }
        })
        .environment(\.openPlayerCard, OpenPlayerCardAction { [services, openWindow] id, context in
            _ = services.playerCard(id, context: context)
            openWindow(id: Self.sceneID, value: id)
        })
    }
}

private struct PlayerCardWindowContent: View {
    @ObservedObject var model: PlayerCardModel
    let watchlist: WatchlistModel

    var body: some View {
        NavigationStack {
            PlayerCardView(model: model)
                .toolbar {
                    ToolbarItem(placement: .primaryAction) {
                        WatchButton(watchlist: watchlist, playerID: model.id, name: model.name)
                    }
                }
        }
        .navigationTitle(model.name)
    }
}
#endif
