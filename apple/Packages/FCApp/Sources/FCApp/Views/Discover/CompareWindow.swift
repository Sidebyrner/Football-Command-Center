#if os(macOS)
import SwiftUI
import FCCore
import FCData

/// Discover's comparison in its own Mac window, so it can sit beside the
/// table while you add and remove players. It reads the same compare list
/// (link colour Blue) as the Discover table and the workspace panels.
public struct CompareWindow: View {
    public static let sceneID = "compare"

    let services: AppServices
    let router: AppRouter
    @ObservedObject private var discovery: DiscoveryModel
    @AppStorage("discover.compareCharts") private var compareCharts: String?
    @Environment(\.openWindow) private var openWindow

    public init(services: AppServices, router: AppRouter) {
        self.services = services
        self.router = router
        self.discovery = services.discovery
    }

    public var body: some View {
        Group {
            if discovery.context != nil {
                ComparePanel(services: services, discovery: discovery, rows: 6)
            } else {
                ProgressView("Loading your league…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .task { await services.loadIfConfigured() }
            }
        }
        .padding(Space.m)
        .frame(minWidth: 560, idealWidth: 760, minHeight: 480, idealHeight: 640)
        .navigationTitle("Compare")
        .tint(services.settingsModel.settings.accentTheme.color)
        .environment(\.appServices, services)
        .environmentObject(services.linkBus)
        .environment(\.watchlist, services.watchlist)
        .environment(\.panelLinkGroup, DiscoverView.compareGroup)
        .environment(\.linkPublish, LinkPublishAction(group: DiscoverView.compareGroup) { [linkBus = services.linkBus] change in
            linkBus.publish(change, to: DiscoverView.compareGroup)
        })
        .environment(\.panelSettingsUpdate, chartSettings)
        .environment(\.openScreen, OpenScreenAction { [router] screen in router.open(screen) })
        .environment(\.openPlayerCard, OpenPlayerCardAction { [services, openWindow] id, context in
            _ = services.playerCard(id, context: context)
            openWindow(id: PlayerCardWindow.sceneID, value: id)
        })
    }

    /// The charts shown, kept between launches like a panel's.
    private var chartSettings: PanelSettingsUpdate {
        var settings = PanelSettings.default
        settings.extra["charts"] = compareCharts
        return PanelSettingsUpdate(settings: settings) { next in compareCharts = next.extra["charts"] }
    }
}
#endif
