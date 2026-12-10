import Foundation
import FCApp
import FCData

/// The demo league: the whole app against a generated league, with no network.
///
/// A new user opens it from the welcome screen's "Try the demo"; the choice is
/// remembered until they leave it. Debug builds can also launch straight into
/// it with `-FCCDemoLeague` (the UI tests do), so everything a screen shows is
/// reproducible — which is what lets layout bugs like the Matchup drift be
/// reproduced in a simulator, and screenshots be compared between changes.
enum DemoMode {
    /// Remembers that the user chose the demo, across launches.
    static let defaultsKey = "FCCDemoLeagueActive"

    /// Whether to open in the demo: the user's last choice, or, in Debug,
    /// the launch argument.
    static var isActiveAtLaunch: Bool {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-FCCDemoLeague") { return true }
        #endif
        return UserDefaults.standard.bool(forKey: defaultsKey)
    }

    /// Week 7's Sunday afternoon, so some games are locked and some live.
    static let frozenNow = ISO8601DateFormatter().date(from: "2025-10-19T18:30:00Z")!

    /// Already configured, so the app opens straight onto the screens.
    /// Debug `-FCCAccent <theme>` picks the accent, for comparing themes in
    /// screenshots; otherwise the user's own accent carries over.
    static func settings(accent userAccent: AccentTheme) -> AppSettings {
        var accent = userAccent
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        if let flag = arguments.firstIndex(of: "-FCCAccent"), arguments.indices.contains(flag + 1) {
            accent = AccentTheme(stored: arguments[flag + 1])
        }
        #endif
        return AppSettings(
            sleeperUsername: "connor", userID: "u1", leagueID: "L1", rosterID: 1,
            accentTheme: accent
        )
    }

    /// `-FCCWatchlist id1,id2,…` starts the demo with those players on the
    /// watchlist, the first four compared — for UI tests and screenshots.
    /// Otherwise empty, and never iCloud's.
    static func watchlistStore() -> WatchlistStore {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        guard let flag = arguments.firstIndex(of: "-FCCWatchlist"), arguments.indices.contains(flag + 1) else {
            return InMemoryWatchlistStore()
        }
        let ids = arguments[flag + 1].split(separator: ",").map(String.init)
        let start = Date(timeIntervalSince1970: 1_760_000_000)
        let entries = ids.enumerated().map { index, id in
            let added = start.addingTimeInterval(Double(index))
            return WatchlistEntry(playerID: id, addedAt: added, isComparing: index < WatchlistModel.compareLimit,
                                  comparedAt: index < WatchlistModel.compareLimit ? added : nil)
        }
        let snapshot = WatchlistSnapshot(entries: entries, modifiedAt: start)
        return InMemoryWatchlistStore([WatchlistModel.key(leagueID: "L1"): snapshot])
        #else
        return InMemoryWatchlistStore()
        #endif
    }

    /// A throwaway cache, so demo data can never leak into a real install's cache.
    static func cacheDirectory() -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("fcc-demo-\(UUID().uuidString)", isDirectory: true)
    }
}

/// Serves `DemoLeagueData.routes` by URL path.
struct DemoTransport: HTTPTransport {
    /// A short delay, so loading states are visible rather than instantaneous.
    var latency: Duration = .milliseconds(250)

    func send(_ request: URLRequest) async throws -> HTTPResponse {
        try await Task.sleep(for: latency)
        guard let path = request.url?.path, let body = DemoLeagueData.routes[path] else {
            return HTTPResponse(status: 404, body: Data("null".utf8))
        }
        return HTTPResponse(status: 200, body: Data(body.utf8))
    }
}
