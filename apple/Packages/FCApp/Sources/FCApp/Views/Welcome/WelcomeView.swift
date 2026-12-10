import SwiftUI
import FCCore
import FCData

/// The first thing a new user sees: what the app is for, and all three ways
/// in — Sleeper, ESPN, or the demo league. Connecting happens in a sheet
/// right here, so nobody is sent hunting for Settings. Mirrors the web's
/// `NeedsSetup` card.
struct WelcomeView: View {
    @ObservedObject var model: SettingsModel
    /// Called once a league is connected, so the shell can load it.
    var onReady: () -> Void

    @Environment(\.demoControls) private var demo
    @State private var connecting = false
    /// Building the demo takes a moment on the main actor, so the button
    /// shows progress first and the switch happens on the next turn.
    @State private var openingDemo = false

    var body: some View {
        ScrollView {
            VStack(spacing: Space.l) {
                Image(systemName: "link")
                    .font(.system(size: 32, weight: .semibold))
                    .foregroundStyle(.tint)
                    .accessibilityHidden(true)
                Text("Welcome to Football Command Center")
                    .font(.title2.weight(.bold))
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                Text("Your fantasy league in one place — who to start, who to pick up, and which trades help, from public stats and projections.")
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)

                // Stacked full width on every platform. (A ViewThatFits
                // choosing a row here sent SwiftUI into an endless update.)
                VStack(spacing: Space.s) { actions }
                    .frame(maxWidth: 360)
                    .controlSize(.large)
                .padding(.top, Space.xs)

                if demo.canEnter {
                    Text("The demo is a generated league frozen on week 7, so you can try every screen. Nothing you do there touches a real league.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(Space.xl)
            .frame(maxWidth: 520)
            .card(padding: 0)
            .frame(maxWidth: 520)
            .padding(.horizontal, Space.l)
            .padding(.vertical, Space.tier)
            .frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        .defaultScrollAnchor(.center)
        .background(Surface.page.ignoresSafeArea())
        .accessibilityIdentifier("welcome")
        .sheet(isPresented: $connecting) {
            ConnectLeagueSheet(model: model) {
                connecting = false
                onReady()
            }
        }
    }

    @ViewBuilder
    private var actions: some View {
        Button {
            connect(.sleeper)
        } label: {
            Text("Connect Sleeper")
                .foregroundStyle(Palette.onFill)
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .accessibilityIdentifier("welcome.sleeper")

        Button {
            connect(.espn)
        } label: {
            Text("Connect ESPN").frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .accessibilityIdentifier("welcome.espn")

        if demo.canEnter {
            Button {
                openingDemo = true
                Task {
                    try? await Task.sleep(for: .milliseconds(60))
                    demo.enter()
                }
            } label: {
                Group {
                    if openingDemo {
                        ProgressView().accessibilityLabel("Opening the demo")
                    } else {
                        Text("Try the demo")
                    }
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .disabled(openingDemo)
            .accessibilityIdentifier("welcome.demo")
        }
    }

    private func connect(_ provider: LeagueProvider) {
        model.setProvider(provider)
        connecting = true
    }
}

/// The league half of Settings — platform, sign-in, league and team — in a
/// sheet over the welcome screen. Appearance and the relay stay in Settings.
struct ConnectLeagueSheet: View {
    @ObservedObject var model: SettingsModel
    var onReady: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            SettingsView(model: model, connectOnly: true, onReady: onReady)
                // Grouped reads as a setup sheet on the Mac too, rather than a
                // two-column preferences form clipped by the sheet's width.
                .formStyle(.grouped)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }
                    }
                }
        }
        #if os(macOS)
        .frame(minWidth: 460, idealWidth: 520, minHeight: 420, idealHeight: 560)
        #endif
    }
}

/// Marks the demo league while it is showing, so it is never mistaken for a
/// real league and the way out is always in reach.
struct DemoBanner: View {
    enum Style { case bar, accessory }
    var demo: DemoControls
    var style: Style = .bar

    var body: some View {
        HStack(spacing: Space.s) {
            Label("Demo league", systemImage: "flask")
                .font(.footnote.weight(.semibold))
                .labelStyle(.titleAndIcon)
            Spacer(minLength: Space.s)
            Button("Leave demo") { demo.leave() }
                .font(.footnote.weight(.semibold))
                .buttonStyle(.borderless)
                .accessibilityIdentifier("demo.leave")
        }
        .padding(.horizontal, Space.l)
        .padding(.vertical, style == .bar ? Space.s : 0)
        .frame(maxWidth: .infinity)
        .background {
            if style == .bar {
                Rectangle().fill(.bar)
                    .overlay(alignment: .top) { Divider() }
                    .ignoresSafeArea(edges: .bottom)
            }
        }
        .accessibilityElement(children: .contain)
    }
}

/// iOS 26 has a slot for exactly this: an accessory riding on the tab bar.
struct DemoTabAccessory: ViewModifier {
    var demo: DemoControls

    func body(content: Content) -> some View {
        #if os(iOS)
        if #available(iOS 26, *), demo.isActive {
            content.tabViewBottomAccessory { DemoBanner(demo: demo, style: .accessory) }
        } else {
            content
        }
        #else
        content
        #endif
    }
}

/// Before iOS 26, the same strip sits above the tab bar inside each tab.
struct DemoBannerAboveTabBar: ViewModifier {
    var demo: DemoControls

    func body(content: Content) -> some View {
        #if os(iOS)
        if #available(iOS 26, *) {
            content
        } else {
            content.safeAreaInset(edge: .bottom, spacing: 0) {
                if demo.isActive { DemoBanner(demo: demo, style: .bar) }
            }
        }
        #else
        content
        #endif
    }
}
