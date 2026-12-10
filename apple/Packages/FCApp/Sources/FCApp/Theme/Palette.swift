import SwiftUI
import FCCore

extension Color {
    /// `0xRRGGBB`, for the handful of brand colours carried over from the web app.
    init(hex: UInt32) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}

/// The app's colour vocabulary, in one place.
///
/// Values come from the web app (`src/index.css`, `playerHelpers.js`) so the two
/// read as one product. Views use these names, never raw `.green` or `.red`, so
/// a colour decision is made once.
public enum Palette {
    // Status colours are verdicts only — never decoration — and always come
    // with an icon (`StatusTone`). Every colour here that can be text reads at
    // 4.5:1 or better (WCAG AA) on a card, the page and its own 16% tint, in
    // both modes. The values are the web app's `src/ui/tokens.css`, and
    // `ThemeTests` checks them.

    /// Good: a start, a gain, a clean lineup.
    public static let start = Color.dynamic(light: 0x046E50, dark: 0x10B981)
    /// Needs attention but isn't a guaranteed loss: an injury tag, a thin week.
    public static let caution = Color.dynamic(light: 0x9D4808, dark: 0xF59E0B)
    /// A guaranteed or likely loss: a bye starter, a negative delta.
    public static let sit = Color.dynamic(light: 0xB8113A, dark: 0xFB7185)

    /// Text and icons on a filled accent, status or hue: white on the deeper
    /// light-mode shades, black on the brighter dark-mode ones.
    public static let onFill = Color.dynamic(light: 0xFFFFFF, dark: 0x000000)

    /// A neutral fill that `onFill` reads on — a tie, a "nothing either way".
    public static let neutralFill = Color.dynamic(light: 0x5F5F66, dark: 0x98989F)

    /// Card fill, tuned to sit on the system background in light and dark.
    public static let surface = Color.secondary.opacity(0.08)
    public static let surfaceRaised = Color.secondary.opacity(0.14)

    /// Position colours, matching the web board in dark mode and deeper in
    /// light mode so chip text reads on white and on its own tint.
    public static func position(_ position: Position?) -> Color {
        switch position {
        case .qb: return .dynamic(light: 0x2158D1, dark: 0x60A5FA)
        case .rb: return .dynamic(light: 0x046F4E, dark: 0x34D399)
        case .wr: return .dynamic(light: 0x7537DF, dark: 0xA78BFA)
        case .te: return .dynamic(light: 0xA63E09, dark: 0xFB923C)
        case .k: return .dynamic(light: 0xB12060, dark: 0xF472B6)
        case .def: return .dynamic(light: 0x566478, dark: 0x94A3B8)
        case .lb: return .dynamic(light: 0x026699, dark: 0x38BDF8)
        case .dl: return .dynamic(light: 0xB72020, dark: 0xF87171)
        case .db: return .dynamic(light: 0x8C5506, dark: 0xFACC15)
        case nil: return .dynamic(light: 0x566478, dark: 0x94A3B8)
        }
    }

    /// Green for gains, red for losses, neutral for nothing either way.
    public static func delta(_ value: Double?) -> Color {
        guard let value else { return .secondary }
        if value > 0.05 { return start }
        if value < -0.05 { return sit }
        return .secondary
    }
}
