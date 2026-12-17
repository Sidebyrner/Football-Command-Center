import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

/// Every animation in the app goes through here, so Reduce Motion is honoured in
/// one place rather than remembered at every call site.
///
/// The three named animations read the system setting each time they're used:
/// with Reduce Motion on they finish instantly, so a direct
/// `withAnimation(Motion.snappy)` or `.animation(Motion.smooth, value:)` — and
/// any slide or scale transition it drives — moves nothing.
enum Motion {
    /// Selection changes, toggles, small layout moves.
    static var snappy: Animation { gate(.snappy(duration: 0.28)) }
    /// Content arriving: cards, lists, sheets.
    static var smooth: Animation { gate(.smooth(duration: 0.4)) }
    /// Numbers ticking over.
    static var number: Animation { gate(.smooth(duration: 0.5)) }

    /// Whether the system asks for reduced motion right now.
    static var systemReducesMotion: Bool {
        #if canImport(UIKit)
        UIAccessibility.isReduceMotionEnabled
        #elseif canImport(AppKit)
        NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        #else
        false
        #endif
    }

    /// `animation`, or an instant one under Reduce Motion — for the few
    /// call sites that need their own timing.
    static func gate(_ animation: Animation) -> Animation {
        systemReducesMotion ? .linear(duration: 0) : animation
    }

    /// `nil` under Reduce Motion, which SwiftUI treats as "no animation".
    static func respecting(_ reduceMotion: Bool, _ animation: Animation) -> Animation? {
        reduceMotion ? nil : animation
    }
}

/// Animates on a value change unless the user has asked for reduced motion.
struct MotionModifier<Value: Equatable>: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let animation: Animation
    let value: Value

    func body(content: Content) -> some View {
        content.animation(Motion.respecting(reduceMotion, animation), value: value)
    }
}

/// Fades and lifts a view in when it first appears, optionally staggered by its
/// position in a list. Nothing moves under Reduce Motion.
struct AppearModifier: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let index: Int
    @State private var shown = false

    func body(content: Content) -> some View {
        content
            .opacity(shown || reduceMotion ? 1 : 0)
            .offset(y: shown || reduceMotion ? 0 : 8)
            .onAppear {
                guard !shown else { return }
                withAnimation(Motion.smooth.delay(Double(min(index, 12)) * 0.03)) {
                    shown = true
                }
            }
    }
}

extension View {
    func motion<Value: Equatable>(_ animation: Animation = Motion.snappy, value: Value) -> some View {
        modifier(MotionModifier(animation: animation, value: value))
    }

    /// Staggered entrance for list rows; pass the row's index.
    func appear(index: Int = 0) -> some View {
        modifier(AppearModifier(index: index))
    }
}

/// Rows ease back and fade slightly as they scroll past the edges — the depth
/// cue good list apps have. Off entirely under Reduce Motion.
struct ScrollFadeModifier: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        if reduceMotion {
            content
        } else {
            content.scrollTransition(.interactive, axis: .vertical) { view, phase in
                view
                    .opacity(phase.isIdentity ? 1 : 0.55)
                    .scaleEffect(phase.isIdentity ? 1 : 0.97)
            }
        }
    }
}

extension View {
    func scrollFade() -> some View {
        modifier(ScrollFadeModifier())
    }
}
