import SwiftUI
import UIKit

/// The site's colours (the variables at the top of index.html's styles), light and dark.
enum Palette {
    static func dynamic(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }

    static let bg = dynamic(0xF5F5F7, 0x000000)
    static let bg2 = dynamic(0xE8E8ED, 0x1D1D1F)
    static let surface = dynamic(0xFFFFFF, 0x1D1D1F)
    static let surface2 = dynamic(0xFAFAFC, 0x2C2C2E)
    static let ink = dynamic(0x1D1D1F, 0xF5F5F7)
    static let muted = dynamic(0x6E6E73, 0xA1A1A6)
    static let line = dynamic(0xD2D2D7, 0x424245)
    /// grey buttons and empty bars: visible on a white tile and on a graphite one
    static let fill = dynamic(0xE8E8ED, 0x2C2C2E)
    /// the main action: graphite, white in the dark theme
    static let accent = dynamic(0x1D1D1F, 0xF5F5F7)
    static let onAccent = dynamic(0xFFFFFF, 0x1D1D1F)
    /// orange: the current quest and the streak
    static let now = dynamic(0xB64400, 0xFF9F0A)
    static let ok = dynamic(0x0A7A35, 0x30D158)
    static let bad = dynamic(0xD70015, 0xFF6961)
    static let sun = Color(UIColor(hex: 0xFF9F0A))
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

/// The theme setting of the account (/api/prefs, key theme): system, light or dark — the same on the site.
enum ThemeChoice: String, CaseIterable, Identifiable {
    case system, light, dark
    var id: String { rawValue }
    var title: String { self == .system ? "Как в системе" : self == .light ? "Светлая" : "Тёмная" }
    var scheme: ColorScheme? { self == .system ? nil : self == .light ? .light : .dark }
}

/// The Apollo logo: a graphite tile, the white letter A, an orange sun instead of the crossbar.
struct ApolloMark: View {
    var size: CGFloat = 40

    var body: some View {
        Canvas { ctx, s in
            let k = s.width / 512
            let tile = Path(roundedRect: CGRect(origin: .zero, size: s), cornerRadius: 116 * k, style: .continuous)
            ctx.fill(tile, with: .linearGradient(Gradient(colors: [Color(UIColor(hex: 0x48484A)), Color(UIColor(hex: 0x1D1D1F))]),
                                                 startPoint: .zero, endPoint: CGPoint(x: 0, y: s.height)))
            ctx.fill(Path(ellipseIn: CGRect(x: (256 - 48) * k, y: (328 - 48) * k, width: 96 * k, height: 96 * k)), with: .color(Palette.sun))
            var a = Path()
            a.move(to: CGPoint(x: 136 * k, y: 404 * k))
            a.addLine(to: CGPoint(x: 256 * k, y: 110 * k))
            a.addLine(to: CGPoint(x: 376 * k, y: 404 * k))
            ctx.stroke(a, with: .color(.white), style: StrokeStyle(lineWidth: 56 * k, lineCap: .round, lineJoin: .round))
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// A white tile without border or shadow, as the site's cards.
struct Tile<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 12) { content }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

/// The progress bar of the site (.meter).
struct Meter: View {
    var value: Double
    var tint: Color = Palette.accent
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.fill)
                Capsule().fill(tint).frame(width: max(0, min(1, value)) * g.size.width)
            }
        }
        .frame(height: 6)
        .accessibilityElement()
        .accessibilityValue(Text(verbatim: "\(Int((value * 100).rounded())) %"))
    }
}

/// Pill-shaped buttons: the main one graphite (white in the dark theme), the others grey.
struct PillButtonStyle: ButtonStyle {
    var primary = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.75)
            .padding(.horizontal, 12)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity)
            .foregroundStyle(primary ? Palette.onAccent : Palette.ink)
            .background(primary ? Palette.accent : Palette.fill, in: Capsule())
            .opacity(enabled ? (configuration.isPressed ? 0.75 : 1) : 0.45)
    }
}

/// Russian plural forms, as plural() of the site.
func plural(_ n: Int, _ one: String, _ few: String, _ many: String) -> String {
    let m10 = n % 10, m100 = n % 100
    if m10 == 1 && m100 != 11 { return one }
    if (2...4).contains(m10) && !(12...14).contains(m100) { return few }
    return many
}
