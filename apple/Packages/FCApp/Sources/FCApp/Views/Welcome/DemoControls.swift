import SwiftUI

/// The way in and out of the demo league.
///
/// The demo swaps every service for one served from bundled data, so only the
/// app's composition root can do it; it hands the shell these two actions.
/// Without them (previews, tests) the demo is simply not offered.
public struct DemoControls: Sendable {
    /// Whether the app is showing the demo league right now.
    public var isActive: Bool
    let enterHandler: (@MainActor @Sendable () -> Void)?
    let leaveHandler: (@MainActor @Sendable () -> Void)?

    public init(
        isActive: Bool,
        enter: (@MainActor @Sendable () -> Void)?,
        leave: (@MainActor @Sendable () -> Void)?
    ) {
        self.isActive = isActive
        self.enterHandler = enter
        self.leaveHandler = leave
    }

    public static let unavailable = DemoControls(isActive: false, enter: nil, leave: nil)

    /// Whether "Try the demo league" can be offered.
    public var canEnter: Bool { enterHandler != nil && !isActive }

    @MainActor public func enter() { enterHandler?() }
    @MainActor public func leave() { leaveHandler?() }
}

private struct DemoControlsKey: EnvironmentKey {
    static let defaultValue = DemoControls.unavailable
}

public extension EnvironmentValues {
    var demoControls: DemoControls {
        get { self[DemoControlsKey.self] }
        set { self[DemoControlsKey.self] = newValue }
    }
}
