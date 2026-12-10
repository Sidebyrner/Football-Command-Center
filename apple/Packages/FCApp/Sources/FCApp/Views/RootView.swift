import SwiftUI
import FCCore
import FCData

/// The app shell.
///
/// One multiplatform view rather than Catalyst, per §2: `NavigationSplitView`
/// gives the Mac a sidebar and iPad a column, while iPhone falls back to a tab
/// bar — the four screens are list-shaped and adapt without a separate layout.
public struct RootView: View {
    /// The only models the shell itself reads — whether setup is complete and
    /// the accent colour, and where the user is — so the only ones it observes.
    @StateObject private var settingsModel: SettingsModel
    @StateObject private var router: AppRouter
    #if os(iOS)
    /// Feeds `ShellLayout.resolve` — an iPad in Slide Over or a narrow Split
    /// View reports compact here, and must fall back to the phone shell.
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    #endif

    /// Every screen model, held but not observed — see `AppServices`.
    @State private var services: AppServices

    public init(services: AppServices, router: AppRouter) {
        _services = State(initialValue: services)
        _settingsModel = StateObject(wrappedValue: services.settingsModel)
        _router = StateObject(wrappedValue: router)
    }

    /// - Parameter initialScreen: the tab to open on. The app passes a Debug-only
    ///   launch argument through here so screenshots and UI tests can open any
    ///   screen directly.
    public init(
        sleeper: SleeperService,
        staticData: StaticDataStore,
        settingsStore: AppSettingsStore,
        initialScreen: Screen = .dashboard,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.init(
            services: AppServices(sleeper: sleeper, staticData: staticData, settingsStore: settingsStore, now: now),
            router: AppRouter(selection: .screen(initialScreen))
        )
    }

    /// The four screens of the first release (§7), plus Settings.
    public enum Screen: String, CaseIterable, Identifiable, Hashable, Sendable {
        /// Parses a launch-argument value like `matchup` or `sitstart`.
        public init?(argument: String) {
            let wanted = argument.lowercased().filter(\.isLetter)
            // "dashboard" still opens the hub it became.
            if wanted == "dashboard" { self = .dashboard; return }
            guard let match = Screen.allCases.first(where: {
                $0.rawValue.lowercased().filter(\.isLetter) == wanted
            }) else { return nil }
            self = match
        }

        /// The iPhone's glanceable dashboard. The desktop has workspaces.
        case board = "Board"
        case dashboard = "My Team"
        case injuries = "Injuries"
        case discovery = "Discover"
        case planning = "Planning"
        case waivers = "Waivers"
        case trades = "Trades"
        case idpStream = "IDP Stream"
        case wrStream = "WR Stream"
        case teStream = "TE Stream"
        case rbStream = "RB Stream"
        case qbStream = "QB Stream"
        case dstStream = "D/ST Stream"
        case kStream = "K Stream"
        case matchup = "Matchup"
        case sitStart = "Sit/Start"
        case decide = "Decide"
        case settings = "Settings"

        public var id: String { rawValue }

        var systemImage: String {
            switch self {
            case .board: return "square.grid.2x2"
            case .planning: return "calendar.badge.exclamationmark"
            case .dashboard: return "person.crop.square"
            case .injuries: return "cross.case"
            case .discovery: return "binoculars"
            case .waivers: return "tray.and.arrow.down"
            case .trades: return "arrow.triangle.swap"
            case .idpStream: return "shield.lefthalf.filled"
            case .wrStream: return "figure.american.football"
            case .teStream: return "figure.strengthtraining.functional"
            case .rbStream: return "figure.run"
            case .qbStream: return "football"
            case .dstStream: return "shield"
            case .kStream: return "figure.australian.football"
            case .matchup: return "person.2"
            case .sitStart: return "arrow.left.arrow.right"
            case .decide: return "scalemass"
            case .settings: return "gearshape"
            }
        }

        /// Which sidebar group this screen sits under on desktop.
        var section: SidebarSection {
            switch self {
            case .board, .dashboard, .sitStart, .decide, .injuries: return .team
            case .matchup: return .week
            case .planning, .waivers, .trades, .idpStream, .wrStream, .teStream, .rbStream, .discovery, .qbStream, .dstStream, .kStream:
                return .market
            case .settings: return .settings
            }
        }

        /// The sidebar's screens. The Board is the phone's home; on the Mac,
        /// Settings is its own window (⌘,) rather than a sidebar row.
        static var sidebarCases: [Screen] {
            allCases.filter { screen in
                #if os(macOS)
                if screen == .settings { return false }
                #endif
                return screen != .board
            }
        }
    }

    @Environment(\.demoControls) private var demo
    @Environment(\.openWindow) private var openWindow

    public var body: some View {
        Group {
            if settingsModel.settings.isConfigured {
                shell
            } else {
                // Nothing to show until a league (or the demo) is loaded, so a
                // new user sees only the welcome — no tabs of empty screens.
                welcome
            }
        }
        .tint(settingsModel.settings.accentTheme.color)
        // One loop keeps every live score current while the app is in front.
        .liveUpdates(services)
        .environment(\.appServices, services)
        .environmentObject(services.linkBus)
        .environment(\.watchlist, services.watchlist)
        .environment(\.searchRequest, SearchRequest(count: router.searchRequest) { [router] in router.takeSearchRequest() })
        .environment(\.openScreen, OpenScreenAction { [router] screen in
            router.open(screen)
        })
        .environment(\.openTrade, OpenTradeAction { [router, services] prefill in
            // From a Player Card: close it, so the trade isn't hidden behind it.
            router.playerCard = nil
            router.open(.trades)
            Task { await services.trades.open(prefill) }
        })
        .environment(\.openPlayerCard, OpenPlayerCardAction { [router, services, openWindow] id, context in
            #if os(macOS)
            // The Mac opens each card in its own window, so you can keep
            // several open beside the screen you came from.
            _ = services.playerCard(id, context: context)
            openWindow(id: PlayerCardWindow.sceneID, value: id)
            _ = router
            #else
            router.playerCard = services.playerCard(id, context: context)
            #endif
        })
        .sheet(item: $router.playerCard) { model in
            PlayerCardSheet(model: model)
        }
        .task { await services.loadIfConfigured() }
        .onChange(of: settingsModel.settings.relayBaseURL) { _, url in
            services.setRelay(baseURL: url)
        }
    }

    private var welcome: some View {
        WelcomeView(model: settingsModel) {
            Task { await services.loadIfConfigured(force: true) }
        }
    }

    @ViewBuilder
    private var shell: some View {
        Group {
            #if os(iOS)
            let layout = ShellLayout.resolve(
                isPhone: UIDevice.current.userInterfaceIdiom == .phone,
                horizontalSizeClass: horizontalSizeClass == .compact ? .compact : .regular
            )
            switch layout {
            case .tabs: phoneLayout
            case .split: splitLayout
            }
            #else
            splitLayout
            #endif
        }
    }

    // MARK: - Layouts

    /// Five hubs — Board · Team · Lineup · Market · Streams — so nothing
    /// hides under "More". Each hub switches its screens with a segment bar.
    private var phoneLayout: some View {
        TabView(selection: $router.phoneHub) {
            ForEach(PhoneHub.allCases) { hub in
                hubTab(hub)
                    // Controls inside keep the accent; the tab bar below takes
                    // the selected tab's hue.
                    .tint(settingsModel.settings.accentTheme.color)
                    .modifier(DemoBannerAboveTabBar(demo: demo))
                    .tabItem { Label(hub.title, systemImage: hub.systemImage) }
                    .tag(hub)
            }
        }
        .tint(HubStyle.tint(for: router.phoneScreen))
        .sensoryFeedback(.selection, trigger: router.phoneHub)
        .modifier(DemoTabAccessory(demo: demo))
    }

    @ViewBuilder
    private func hubTab(_ hub: PhoneHub) -> some View {
        let content = PhoneHubView(hub: hub, router: router, services: services) { screen in view(for: screen) }
        switch hub {
        case .lineup: LineupTabBadge(sitStart: services.sitStart, injuries: services.injuries) { content }
        default: content
        }
    }

    private var splitLayout: some View {
        NavigationSplitView {
            SidebarView(router: router, store: services.workspaces)
            #if os(macOS)
            .navigationSplitViewColumnWidth(min: 190, ideal: 210, max: 260)
            #endif
        } detail: {
            NavigationStack {
                detail(for: router.selection)
                    .toolbar {
                        ToolbarItemGroup(placement: .navigation) {
                            HistoryButtons(router: router, store: services.workspaces)
                        }
                        #if os(macOS)
                        ToolbarItem(placement: .primaryAction) {
                            Button {
                                Task { await services.loadIfConfigured(force: true) }
                            } label: {
                                Label("Refresh", systemImage: "arrow.clockwise")
                            }
                            .help("Refresh league data (⌘R)")
                        }
                        #endif
                    }
                    .modifier(CameFromSubtitle(router: router, store: services.workspaces))
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if demo.isActive { DemoBanner(demo: demo, style: .bar) }
            }
            #if os(macOS)
            .frame(minWidth: 620)
            #endif
        }
        #if os(macOS)
        .frame(minWidth: 900, minHeight: 600)
        #endif
    }

    @ViewBuilder
    private func detail(for item: SidebarItem) -> some View {
        switch item {
        case .screen(let screen):
            view(for: screen)
                .environment(\.hubTint, HubStyle.tint(for: screen))
        case .workspace(let id):
            if settingsModel.settings.isConfigured {
                WorkspaceScreen(workspaceID: id, store: services.workspaces, router: router, services: services)
                    .id(id)
            } else {
                needsSetup
            }
        }
    }

    @ViewBuilder
    private func view(for screen: Screen) -> some View {
        switch screen {
        case .board:
            if settingsModel.settings.isConfigured { BoardView(services: services) } else { needsSetup }
        case .planning:
            if settingsModel.settings.isConfigured {
                PlanningView(
                    model: services.planning,
                    introSeen: settingsModel.settings.hasSeenPlanningIntro,
                    onDismissIntro: { settingsModel.markPlanningIntroSeen() }
                )
            } else {
                needsSetup
            }
        case .dashboard:
            if settingsModel.settings.isConfigured {
                DashboardView(model: services.dashboard)
            } else {
                needsSetup
            }
        case .settings:
            SettingsView(model: settingsModel) {
                Task { await services.loadIfConfigured(force: true) }
            }
        case .matchup:
            if settingsModel.settings.isConfigured {
                MatchupView(model: services.matchup)
            } else {
                needsSetup
            }
        case .sitStart:
            if settingsModel.settings.isConfigured {
                SitStartView(model: services.sitStart)
            } else {
                needsSetup
            }
        case .decide:
            if settingsModel.settings.isConfigured {
                DecideView(services: services)
            } else {
                needsSetup
            }
        case .injuries:
            if settingsModel.settings.isConfigured {
                InjuryCenterView(model: services.injuries)
            } else {
                needsSetup
            }
        case .waivers:
            if settingsModel.settings.isConfigured {
                WaiverBoardView(model: services.waivers)
            } else {
                needsSetup
            }
        case .trades:
            if settingsModel.settings.isConfigured {
                TradeDeskScreen(screen: services.trades)
            } else {
                needsSetup
            }
        case .idpStream:
            if settingsModel.settings.isConfigured {
                IDPStreamView(model: services.idpStream)
            } else {
                needsSetup
            }
        case .wrStream:
            if settingsModel.settings.isConfigured {
                WRStreamView(model: services.wrStream)
            } else {
                needsSetup
            }
        case .teStream:
            if settingsModel.settings.isConfigured { TEStreamView(model: services.teStream) } else { needsSetup }
        case .rbStream:
            if settingsModel.settings.isConfigured {
                RBStreamView(model: services.rbStream)
            } else {
                needsSetup
            }
        case .discovery:
            if settingsModel.settings.isConfigured {
                DiscoverView(model: services.discovery, services: services)
            } else {
                needsSetup
            }
        case .qbStream:
            if settingsModel.settings.isConfigured { QBStreamView(model: services.qbStream) } else { needsSetup }
        case .dstStream:
            if settingsModel.settings.isConfigured { DSTStreamView(model: services.dstStream) } else { needsSetup }
        case .kStream:
            if settingsModel.settings.isConfigured { KStreamView(model: services.kStream) } else { needsSetup }
        }
    }

    /// A screen reached before setup finished (a workspace restored, say)
    /// shows the same welcome as the empty shell.
    private var needsSetup: some View { welcome }
}
