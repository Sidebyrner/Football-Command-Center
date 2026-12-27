import SwiftUI

/// The accent colour the user picked in Settings.
public enum AccentTheme: String, Codable, CaseIterable, Hashable, Sendable, Identifiable {
    /// The default: clear of every status colour, so a button never looks
    /// like a warning.
    case indigo
    /// The web app's accent — also the caution colour, which is why it is no
    /// longer the default.
    case amber
    case blue
    case green
    case purple
    case red
    case teal

    public static let `default`: AccentTheme = .indigo

    public var id: String { rawValue }

    public var label: String { rawValue.capitalized }

    /// The accent as the app draws it: deeper in light mode, brighter in
    /// dark, so it reads at 4.5:1 or better as text on a card and
    /// `Palette.onFill` reads on it as a fill. The web app's
    /// `ACCENT_THEME_COLORS` has the same values.
    public var color: Color {
        switch self {
        case .indigo: return .dynamic(light: 0x5154C6, dark: 0x8C8EF5)
        case .amber: return .dynamic(light: 0x875706, dark: 0xF59E0B)
        case .blue: return .dynamic(light: 0x2B5FB4, dark: 0x619AF8)
        case .green: return .dynamic(light: 0x0A6F4D, dark: 0x10B981)
        case .purple: return .dynamic(light: 0x6E49C2, dark: 0xAA87F8)
        case .red: return .dynamic(light: 0xB02D44, dark: 0xF66B83)
        case .teal: return .dynamic(light: 0x0C6D62, dark: 0x14B8A6)
        }
    }

    /// The status colour this accent shares, if any — said in Settings, since
    /// a button that looks like a warning muddies both.
    public var sharedStatus: String? {
        switch self {
        case .amber: return "caution"
        case .green: return "start"
        case .red: return "sit"
        default: return nil
        }
    }

    /// Reads a stored value, falling back to the default for anything this
    /// version does not know — so removing a theme later cannot break an
    /// existing install's settings.
    public init(stored: String?) {
        self = stored.flatMap(AccentTheme.init(rawValue:)) ?? .default
    }
}
