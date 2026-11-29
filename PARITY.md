# Web ↔ native parity

The native app (iPhone, iPad, Mac) is the reference. The web app ports its logic line for line and proves it against the same test fixtures, read in place from `apple/**/Tests/**/Fixtures/`. A feature is **done** when it ships on both platforms, or its gap is written down here.

Run both suites with `npm run check-parity` (Swift builds go to a scratch folder outside the repo; nothing under `apple/` is written).

Legend: ✅ ported with its Swift tests · 🟡 ported, tests partial · ⬜ not yet · — not applicable on the web

## Engines (FCCore)

| Area | Status | Parity check |
|---|---|---|
| Scoring engine, profile, Sleeper translation | ✅ | 2025's 6,037 rows score to the cent against nflverse |
| Sleeper stat-line scoring (projections, DEF, IDP) | ✅ | reproduces Sleeper's own `pts_std` |
| Roster slots, lineup optimizer (augmenting path, locks) | ✅ | Swift tests |
| Weekly file, schedule, game lines | ✅ | Swift tests |
| Bye calendar, kickoff calendar (US Eastern, DST) | ✅ | Swift tests |
| Distribution, percentile, team grades, fuzzy search | ✅ | Swift tests |
| In-season files, season scan, baselines, flex demand | ✅ | Swift tests |
| Defense vs position, bye crunch, team needs, acquisition signals | ✅ | Swift tests |
| Player grade, weighted grade, Command Center projection | ✅ | Swift tests |
| Stream decision layer and rest of season | ✅ | `erf` matches libm to 2e-16 |
| QB, D/ST, K streams | ✅ | fixtures to 1e-6, week / balanced / ROS |
| RB, WR, IDP streams | ✅ | fixtures to 1e-6 |
| TE stream | ✅ | `te-stream` fixture to 1e-9 under league and TE-premium scoring |

## Data (FCData)

| Area | Status | Notes |
|---|---|---|
| Sleeper client and cache-through service | ✅ | IndexedDB cache instead of files; same keys and TTLs |
| Static data store (bundled → ETag refresh from the `data` branch) | ✅ | bundled copy is the site's `public/data` |
| Relay client, secret store | ✅ | token in `localStorage` (no Keychain in a browser) |
| ESPN leagues (client, translator, id mapper, cache-through service, provider seam) | ✅ | same fixture as Swift; cookies are pasted, not captured from a sign-in sheet, and private-league reads go through `netlify/functions/espn.mjs` because a page can't set a `Cookie` header |
| Demo league | ✅ | `public/demo/routes.json`, exported from the native demo |

## App models (FCApp)

| Area | Status |
|---|---|
| League context and loader, in-season data, freshness, start availability | ✅ |
| Defense lookup, Command Center projector, player metrics, grade context, trend comparison | ✅ |
| Navigation history and router | ✅ |
| Sit/Start, Matchup | ✅ |
| Injury Center, Waiver Board | ✅ |
| Trade wizard, trade desk, player schedule | ✅ |
| Planning, planning jobs, season history | ✅ |
| Stream screens (seven kinds, store, candidate builders, week contexts) | ✅ |
| Workspaces (model, geometry, presets, store, link bus, tray) | ✅ |
| Board (dashboard), this week, My Team, board layout | ✅ |
| Discovery, Player Card, compare, player card cache | ✅ |
| Decide: start verdict, signal tally, free-agent hopper, compare lens | ✅ |
| Settings, app settings, Game Day, live poller | ✅ |
| App services (every model on one shared load) | ✅ plus a web-only check that the demo league loads on every screen |

## Screens

| Area | Status |
|---|---|
| Shell: five hubs, segments, back trail, light and dark | ✅ |
| Board (ten tiles, live, editable layout), My Team | ✅ Release 1 |
| Lineup: Sit/Start, Matchup (live), Injuries, lineup status header | ✅ Release 1 |
| Lineup: Decide (row action, hub segment) | ✅ |
| Market: Discover with compare, Waivers with add/drop, trade desk, Planning | ✅ Release 1 |
| Streams: all seven, with compare, snapshots, game context and editors | ✅ Release 1 |
| Player Card sheet (status, news, schedule, log, projections, grade) | ✅ Release 1 |
| Settings: connect a league, demo league, accent, light/dark, relay, export/import | ✅ Release 1 |
| Installable app with offline support | ✅ Release 1 |
| Desktop workspaces: 12-column grid, drag and resize with push-and-float, panel tray and library, five presets, link colours, compare lists of four, sidebar list, ⌘[ ⌘] | ✅ Release 2 |
| All 26 workspace panels (team, market, streams, discovery, player detail, compare, metric, trend) | ✅ Release 2 |
| Web-only tools on the new design: Draft, Draft Plan, Research, Power Rankings, Odds (Tools sidebar; Team › Season on phones) | — web only |
| Legacy dark-only app retired; old URLs redirect to their new screens | ✅ Phase 4 |

## Owed to Swift: the sale-ready branch (web first)

The web app gained a public build (`VITE_DATA_PROFILE=public`, see `src/config/dataSources.ts` and `docs/SALE_READY.md`). Today's behaviour is the default on both platforms; the native app still runs it. Before an App Store release of the public build, port:

| Web change | Web location | Native counterpart to change |
|---|---|---|
| Data-source flags (stats source, licensed insights, ESPN, images, restricted data) | `src/config/dataSources.ts` | a build-setting equivalent in `FCData` / `FCApp` |
| Week stats from published nflverse lines, crosswalk-less players matched by name and team, Sleeper position labels applied | `src/data/nflverseWeekStats.ts`, `LeagueContextLoader.weekStats` | `FCData/SleeperService`, `FCApp/LeagueContextLoader` |
| Undocumented routes refused when a build leaves them out (`notInThisBuild`) | `src/data/SleeperService.ts`, `src/data/errors.ts` | `FCData/SleeperService.swift`, `DataLayerError` |
| Command Center projection stands in for Rotowire (`commandCenterStandsIn`) | `LeagueContext.projectedPoints`, `InSeasonData`, `PlayerCardModel` | `FCApp/LeagueContext`, `PlayerCardModel.swift` |
| Restricted PFR/QBR columns withheld | `src/core/InSeasonFiles.ts` | `FCCore/InSeasonFiles.swift` |
| Initials and team-code badges in place of Sleeper CDN images | `src/ui/components/Player.tsx` | `FCApp/Views/PlayerAvatar.swift` |
| ESPN hidden and the league source pinned to Sleeper | `SettingsScreen.tsx`, `SettingsModel.ts`, `AppServices.ts` | `SettingsView.swift`, `SettingsModel.swift`, `AppServices.swift` |
| Demo league pays for IDP stats (it starts two IDP_FLEX slots) | `scripts/export-demo-league.mjs` → `public/demo/routes.json` | `apple/Tools/make-demo-league.py`, `DemoLeagueData.swift` |
| Demo league scores from shipped nflverse week lines (2025 weeks 1–6, week 7 before its frozen Sunday) | `src/data/demo.ts`, `public/demo/weekstats/` | the native demo services and bundle |

Web-only, nothing to port: the landing page and waitlist, analytics, `/credits` and `/terms`.

## Known platform differences

- **Storage:** the phone keeps its cache in Application Support and secrets in the Keychain; the web uses IndexedDB and `localStorage`.
- **ESPN sign-in:** the phone signs in on ESPN's page in a throwaway web view and reads the two cookies out; a browser page cannot read another site's cookies, so the web asks the user to paste `espn_s2` and `SWID` from dev tools. The web also needs the site's Netlify function as a proxy for private leagues; public leagues are read straight from the browser. Settings, Board layout and workspaces move between devices with an export file.
- **Sort stability:** JavaScript's sort is stable and Swift's isn't. Where Swift relies on an explicit tie-break the port copies it; exact ties with no tie-break (display-only breakdown lists) may order differently.
- **Stream snapshots** are stored in a web-specific JSON shape; they don't move between devices yet.
- **Number formatting** rounds exact halves to even, as Foundation does (`formatNumber`).
- **Web adaptations:** pull to refresh is a Refresh button; swipe actions and context menus are menu buttons; haptics are dropped; the Discover row opens the Player Card rather than the desktop player page (that arrives with workspaces).
- **Decide:** the phone's compare sheet is generic over a watchlist or a Decide session; the web has no watchlist, so the shared compare dialog takes Discover's compare list (link group Blue) or a Decide session. The phone's Sit/Start row context menu is just the row's Decide button, and the "Replace" menu on a full Decide set is an inline list of Replace buttons.
- **`-0`:** a pick'em spread of exactly -0.0 prints "+-0.0" in one Swift explain line and "+0.0" on the web.

## Found while porting

Data:
- **`cohorts.json` came out empty early in the season** (nobody had six games), so Draft and Power Rankings scores went blank. The pipeline now falls back to the newest season where every position has a cohort.


Fixed on both sides:
- **Matchup live tick dropped IDP matchups** — fixed on `ios-port` (64913ba) and here: live refreshes reuse the full defense lookup.

Fixed on the web, Swift side waiting for approval:
- **Standings ignored losses.** They sorted by wins, ties, then points for, so a 1-3 team could rank above a 1-0 team. The web now sorts by win percentage, then wins, then points for (`sortStandings`); `DashboardModel.buildStandings` in Swift still needs the same change.

Native behaviour, not changed (the web mirrors it until the Swift side changes):
- **Stale Board panels.** A reload that hits an early "unavailable" exit leaves the previous load's draft results and news on screen.
