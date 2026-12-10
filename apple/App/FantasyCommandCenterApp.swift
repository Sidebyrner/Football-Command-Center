import SwiftUI
import FCApp
import FCData

/// The app target is deliberately thin: it builds the three dependencies and
/// hands them to `RootView`. Everything else lives in the packages, which is
/// what lets the whole app be tested without a simulator.
@main
struct FantasyCommandCenterApp: App {
    @StateObject private var session = AppSession()
    @Environment(\.scenePhase) private var scenePhase

    private var composition: Composition { session.composition }

    init() {
        #if os(macOS)
        // AppKit treats any launch argument that isn't a `-key value` pair as a
        // file to open, and SwiftUI then skips the main window, so the app
        // launches with none. The bare switch `-FCCDemoLeague` pairs with the
        // next flag as its value, which strands the one after it: `-FCCDemoLeague
        // -FCCTab planning` left "planning" as a "file". This app opens no
        // documents, so arguments are never files.
        UserDefaults.standard.register(defaults: ["NSTreatUnknownArgumentsAsOpen": "NO"])
        #endif
    }

    var body: some Scene {
        WindowGroup {
            RootView(services: composition.services, router: composition.router)
                // A new composition is a new app: rebuild the shell's state.
                .id(ObjectIdentifier(composition))
                .environment(\.demoControls, demoControls)
                .preferredColorScheme(Composition.debugColorScheme)
        }
        .onChange(of: scenePhase) { _, phase in
            // Pick up watchlist changes made on the other device.
            if phase == .active { composition.services.watchlist.synchronize() }
        }
        #if os(macOS)
        .defaultSize(width: 1_280, height: 820)
        .windowResizability(.contentMinSize)
        #endif
        .commands {
            WorkspaceCommands(router: composition.router, store: composition.services.workspaces)
            GoCommands(router: composition.router)
            RefreshCommands(services: composition.services)
            FindCommands(router: composition.router)
        }

        #if os(macOS)
        // A Player Card per window, opened from any row.
        WindowGroup("Player Card", id: PlayerCardWindow.sceneID, for: String.self) { $playerID in
            if let playerID {
                PlayerCardWindow(playerID: playerID, services: composition.services, router: composition.router)
                    .id(ObjectIdentifier(composition))
                    .environment(\.demoControls, demoControls)
                    .preferredColorScheme(Composition.debugColorScheme)
            }
        }
        .defaultSize(width: 480, height: 720)
        .windowResizability(.contentMinSize)
        .commandsRemoved()

        // Discover's comparison, one window beside the table.
        Window("Compare", id: CompareWindow.sceneID) {
            CompareWindow(services: composition.services, router: composition.router)
                .id(ObjectIdentifier(composition))
                .environment(\.demoControls, demoControls)
                .preferredColorScheme(Composition.debugColorScheme)
        }
        .defaultSize(width: 760, height: 640)
        .windowResizability(.contentMinSize)

        // App ▸ Settings… (⌘,): its own window, as Mac apps do, instead of a
        // sidebar row.
        Settings {
            SettingsView(model: composition.services.settingsModel) { [services = composition.services] in
                Task { await services.loadIfConfigured(force: true) }
            }
            .id(ObjectIdentifier(composition))
            .environment(\.demoControls, demoControls)
            .tint(composition.services.settingsModel.settings.accentTheme.color)
            .frame(width: 520)
            .frame(minHeight: 420, idealHeight: 620)
        }
        #endif
    }

    private var demoControls: DemoControls {
        DemoControls(
            isActive: composition.isDemo,
            enter: { [session] in session.enterDemo() },
            leave: { [session] in session.leaveDemo() }
        )
    }
}

/// The composition root.
///
/// `StaticDataStore` refreshes the nflverse files from the repo's `data` branch,
/// which a scheduled GitHub Action rebuilds from nflverse (§9). The copies bundled
/// at build time are the fallback: a first launch works with no network, and if
/// the data host is unreachable — or the branch doesn't exist yet — nothing
/// breaks; the screens just say the data shipped with the app.
/// Which composition is live: the user's own league, or the demo. Switching
/// builds a fresh one — every service, cache and model — rather than patching
/// the old one, so nothing from the demo can leak into a real league.
@MainActor
final class AppSession: ObservableObject {
    @Published private(set) var composition: Composition

    init() {
        composition = Composition(demo: DemoMode.isActiveAtLaunch)
    }

    func enterDemo() {
        guard !composition.isDemo else { return }
        UserDefaults.standard.set(true, forKey: DemoMode.defaultsKey)
        composition = Composition(demo: true)
    }

    func leaveDemo() {
        guard composition.isDemo else { return }
        UserDefaults.standard.removeObject(forKey: DemoMode.defaultsKey)
        composition = Composition(demo: false)
    }
}

@MainActor
final class Composition {
    let isDemo: Bool
    let sleeper: SleeperService
    let staticData: StaticDataStore
    let settingsStore: AppSettingsStore
    let services: AppServices
    let router: AppRouter

    /// Where refreshed nflverse files are published. Paths under it mirror
    /// `public/data` (`weekly/index.json`, `schedule-2026.json`, …).
    static let dataHost = URL(string: "https://raw.githubusercontent.com/Sidebyrner/Football-Command-Center/data/")

    /// Debug-only `-FCCTab <screen>` opens a specific tab, and
    /// `-FCCTab workspace:<preset-id>` a workspace, for screenshots and UI
    /// tests. Release builds open on the Board on iPhone, My Team elsewhere.
    static func initialSelection(in store: WorkspaceStore) -> SidebarItem {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        if let flag = arguments.firstIndex(of: "-FCCTab"), arguments.indices.contains(flag + 1) {
            let value = arguments[flag + 1]
            if value.hasPrefix("workspace:") {
                let presetID = String(value.dropFirst("workspace:".count))
                if let workspace = store.workspaces.first(where: { $0.presetID == presetID }) {
                    return .workspace(workspace.id)
                }
            } else if let screen = RootView.Screen(argument: value) {
                return .screen(screen)
            }
        }
        #endif
        #if os(iOS)
        return .screen(PhoneHub.launchScreen(isPhone: UIDevice.current.userInterfaceIdiom == .phone))
        #else
        return .screen(.dashboard)
        #endif
    }

    /// Debug-only `-FCCAppearance dark|light` forces the app's appearance, for
    /// screenshots without changing the system setting. Nil follows the system.
    static var debugColorScheme: ColorScheme? {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        if let flag = arguments.firstIndex(of: "-FCCAppearance"), arguments.indices.contains(flag + 1) {
            switch arguments[flag + 1] {
            case "dark": return .dark
            case "light": return .light
            default: break
            }
        }
        #endif
        return nil
    }

    /// The app's clock. Debug-only `-FCCNow <ISO8601>` fixes it; the demo league
    /// is frozen on week 7's Sunday afternoon, so some games are locked.
    static func clock(demo: Bool) -> @Sendable () -> Date {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        if let flag = arguments.firstIndex(of: "-FCCNow"), arguments.indices.contains(flag + 1),
           let fixed = ISO8601DateFormatter().date(from: arguments[flag + 1]) {
            return { fixed }
        }
        #endif
        if demo {
            let sundayAfternoon = DemoMode.frozenNow
            return { sundayAfternoon }
        }
        return { Date() }
    }

    init(demo: Bool) {
        self.isDemo = demo
        if demo {
            let cache = DiskCache(directory: DemoMode.cacheDirectory())
            self.sleeper = SleeperService(
                client: SleeperClient(transport: DemoTransport(), retries: 0), cache: cache
            )
            self.staticData = StaticDataStore(
                bundle: .main, bundleSubdirectory: nil, cache: cache,
                transport: DemoTransport(), baseURL: nil
            )
            // The demo keeps the user's accent, and never touches their settings.
            let accent = UserDefaultsSettingsStore().load().accentTheme
            self.settingsStore = InMemorySettingsStore(DemoMode.settings(accent: accent))
            self.services = AppServices(
                sleeper: sleeper, staticData: staticData, settingsStore: settingsStore,
                workspacePersistence: InMemoryWorkspacePersistence(),
                watchlistStore: DemoMode.watchlistStore(), now: Composition.clock(demo: true)
            )
            self.router = AppRouter(selection: Composition.initialSelection(in: services.workspaces))
            return
        }

        let cache = DiskCache()
        self.sleeper = SleeperService(client: SleeperClient(), cache: cache)
        self.staticData = StaticDataStore(
            bundle: .main,
            bundleSubdirectory: nil,
            cache: cache,
            transport: URLSessionTransport(),
            baseURL: Composition.dataHost
        )
        self.settingsStore = UserDefaultsSettingsStore()
        self.services = AppServices(
            sleeper: sleeper, staticData: staticData, settingsStore: settingsStore,
            watchlistStore: WatchlistStoreFactory.make(), now: Composition.clock(demo: false)
        )
        self.router = AppRouter(selection: Composition.initialSelection(in: services.workspaces))
    }
}

/// The Workspace menu: lock and unlock, add a panel, make a new workspace.
struct WorkspaceCommands: Commands {
    @ObservedObject var router: AppRouter
    @ObservedObject var store: WorkspaceStore

    private var inWorkspace: Bool { router.selection.workspaceID != nil }

    var body: some Commands {
        CommandMenu("Workspace") {
            Button(router.workspaceEditing ? "Lock Layout" : "Edit Layout") {
                router.workspaceEditing.toggle()
                if !router.workspaceEditing { router.selectedPanelID = nil; store.flush() }
            }
            .keyboardShortcut("e", modifiers: .command)
            .disabled(!inWorkspace)

            Button("Add Panel…") {
                router.workspaceEditing = true
                router.showPanelLibrary = true
            }
            .keyboardShortcut("a", modifiers: [.command, .shift])
            .disabled(!inWorkspace)

            Divider()

            Button("New Workspace") {
                let workspace = store.addEmpty()
                router.open(workspace: workspace.id)
                router.workspaceEditing = true
                router.showPanelLibrary = true
            }
            .keyboardShortcut("n", modifiers: [.command, .shift])

            Menu("New From Preset") {
                ForEach(WorkspacePresets.all) { preset in
                    Button(preset.name) {
                        let workspace = store.add(preset: preset)
                        router.open(workspace: workspace.id)
                    }
                }
            }

            if !store.workspaces.isEmpty {
                Divider()
                ForEach(Array(store.workspaces.prefix(9).enumerated()), id: \.element.id) { index, workspace in
                    Button(workspace.name) { router.open(workspace: workspace.id) }
                        .keyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: [.command, .option])
                }
            }
        }
    }
}
