import ApolloCore
import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// The circle of the site's focus blocks: in the corner of the course screens. Idle — a clock; while a block runs —
/// the time left on a ring; while resting — the rest left. A tap opens the panel with «Начать» and «Остановить».
struct FocusButton: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let f = model.focus
        let b = f.running, rest = f.restLeft
        let total = Double((b?.m ?? FocusEngine.minutes) * 60)
        let tint = b != nil ? (b!.w != 0 ? Palette.muted : Palette.now) : rest > 0 ? Palette.ok : Palette.ink
        Button { f.panel = true } label: {
            ZStack {
                Circle().fill(.regularMaterial)
                if b != nil || rest > 0 {
                    Circle().stroke(tint.opacity(0.18), lineWidth: 4.5).padding(5)
                    Circle()
                        .trim(from: 0, to: b != nil ? max(0, min(1, f.left / total)) : rest / Double(FocusEngine.rest * 60))
                        .stroke(tint, style: StrokeStyle(lineWidth: 4.5, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                        .padding(5)
                    VStack(spacing: 1) {
                        Text(FocusEngine.mmss(b != nil ? f.left : rest)).font(.system(size: 14, weight: .bold).monospacedDigit())
                        Text(b != nil ? "фокус" : "отдых").font(.system(size: 8.5, weight: .bold)).textCase(.uppercase).foregroundStyle(tint)
                    }
                } else {
                    Image(systemName: "timer").font(.title2)
                }
            }
            .frame(width: 64, height: 64)
            .shadow(color: .black.opacity(0.16), radius: 12, y: 6)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(b != nil ? "Фокус-блок: осталось \(FocusEngine.mmss(f.left))" : rest > 0 ? "Отдых: осталось \(FocusEngine.mmss(rest))" : "Фокус-блок")
        .accessibilityHint("Открывает панель фокус-блока")
        .sheet(isPresented: Binding(get: { f.panel }, set: { f.panel = $0 })) {
            FocusPanel().environment(model).presentationDetents([.medium, .large])
        }
    }
}

struct FocusPanel: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let f = model.focus, today = StudyDate.today()
        let b = f.running, rest = f.restLeft
        let done = f.engine.done(today).count, broken = f.engine.broken(today)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let b {
                        Label("Фокус-блок идёт", systemImage: "circle.fill").font(.headline).foregroundStyle(Palette.now)
                        Text(FocusEngine.mmss(f.left)).font(.system(size: 56, weight: .bold).monospacedDigit())
                        Meter(value: 1 - f.left / Double(b.m * 60), tint: Palette.now)
                        Text("Уход из приложения больше чем на минуту сорвёт блок; короткий уход только сдвигает конец.")
                            .font(.subheadline).foregroundStyle(Palette.muted)
                        Button(role: .destructive) { f.stop() } label: { Label("Остановить", systemImage: "stop.fill") }
                            .buttonStyle(PillButtonStyle())
                    } else {
                        if rest > 0 {
                            Label("Отдых", systemImage: "cup.and.saucer").font(.headline).foregroundStyle(Palette.ok)
                            Text(FocusEngine.mmss(rest)).font(.system(size: 44, weight: .bold).monospacedDigit())
                        } else {
                            Label("Фокус-блок", systemImage: "timer").font(.headline)
                        }
                        Text("\(FocusEngine.minutes) минут учёбы, потом \(FocusEngine.rest) минут отдыха. Пока блок идёт, его минуты — это время учёбы: они идут в журнал курса, как на сайте. Блок общий с сайтом.")
                            .font(.subheadline).foregroundStyle(Palette.muted)
                        Button { f.start() } label: { Label("Начать", systemImage: "play.fill") }
                            .buttonStyle(PillButtonStyle(primary: true))
                    }
                    Divider()
                    Text(done > 0 || broken > 0
                         ? "Сегодня \(done) \(plural(done, "блок", "блока", "блоков"))" + (done > 0 ? " · \(hm(f.engine.doneMinutes(today)))" : "") + (broken > 0 ? " · сорвано \(broken)" : "")
                         : "Сегодня блоков ещё не было.")
                        .font(.subheadline)
                    Text("Если уйти из приложения во время блока, телефон напомнит вернуться. Напоминания включаются в «Аккаунте».")
                        .font(.caption).foregroundStyle(Palette.muted)
                }
                .padding(16)
            }
            .navigationTitle("Фокус")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Готово") { dismiss() } } }
        }
    }
}

/// The toast of the site: a short message at the bottom, gone after a few seconds.
struct ToastView: View {
    let text: String
    var body: some View {
        Text(text)
            .font(.subheadline)
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
            .padding(.horizontal, 16)
            .accessibilityAddTraits(.isStaticText)
    }
}

/// Remembers when the app was last touched (taps and scrolling): the study counter counts minutes only with input in
/// the last 3 minutes, as the site does. The touches go on to the screens as before.
struct TouchWatcher: UIViewRepresentable {
    let touched: () -> Void

    final class Recognizer: UIGestureRecognizer, UIGestureRecognizerDelegate {
        var touched: () -> Void = {}
        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            touched()
            state = .failed
        }
        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    }

    final class Host: UIView {
        var touched: () -> Void = {}
        private var installed: Recognizer?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let window, installed == nil else { return }
            let r = Recognizer(target: nil, action: nil)
            r.touched = { [weak self] in self?.touched() }
            r.cancelsTouchesInView = false
            r.delaysTouchesBegan = false
            r.delaysTouchesEnded = false
            r.delegate = r
            window.addGestureRecognizer(r)
            installed = r
        }
    }

    func makeUIView(context: Context) -> Host {
        let v = Host()
        v.isUserInteractionEnabled = false
        v.touched = touched
        return v
    }

    func updateUIView(_ v: Host, context: Context) { v.touched = touched }
}
