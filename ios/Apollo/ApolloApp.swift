import ApolloCore
import SwiftUI

@main
struct ApolloApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .preferredColorScheme(model.theme.scheme)
                .tint(Palette.accent)
                .onChange(of: scenePhase) { _, phase in
                    // the focus block and the study counter: the learner is here while the app is on the screen
                    model.scene(active: phase == .active)
                    // back in the app: changes from other devices are read, as on the site
                    if phase == .active { Task { await model.refresh() } }
                    // leaving the app: what was changed goes to the database now
                    if phase == .background { Task { await model.pushNow() } }
                }
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            switch model.phase {
            case .launching:
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(Palette.bg)
            case .signedOut:
                AuthView()
            case .signedIn:
                MainTabs()
            }
        }
        .overlay(alignment: .top) {
            if model.waking { WakingBanner().transition(.move(edge: .top).combined(with: .opacity)) }
        }
        .overlay(alignment: .bottom) {
            if let t = model.toast { ToastView(text: t).padding(.bottom, 64).transition(.move(edge: .bottom).combined(with: .opacity)) }
        }
        .background { TouchWatcher { model.lastTouch = Date() }.frame(width: 1, height: 1) }
        .animation(.easeInOut(duration: 0.25), value: model.waking)
        .animation(.easeInOut(duration: 0.25), value: model.toast)
        .fullScreenCover(isPresented: Binding(get: { model.recoveryToShow != nil }, set: { if !$0 { model.recoveryToShow = nil } })) {
            RecoveryCodeView(code: model.recoveryToShow ?? "") { model.recoveryToShow = nil }
        }
        .alert("Apollo", isPresented: Binding(get: { model.notice != nil }, set: { if !$0 { model.notice = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.notice ?? "")
        }
    }
}

struct MainTabs: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        TabView {
            CoursesView()
                .tabItem { Label("Мои курсы", systemImage: "graduationcap") }
            LibraryView()
                .tabItem { Label("Библиотека", systemImage: "books.vertical") }
            AccountView()
                .tabItem { Label("Аккаунт", systemImage: "person.crop.circle") }
        }
        .background(alignment: .topLeading) {
            PythonHost(runner: model.runner).frame(width: 1, height: 1).allowsHitTesting(false).accessibilityHidden(true)
        }
        #if DEBUG
        .task { await model.pythonSelfTest() }
        #endif
    }
}

/// «Подключаюсь…» — the free server sleeps after 15 minutes and wakes for up to a minute. Not an error.
struct WakingBanner: View {
    var body: some View {
        HStack(spacing: 10) {
            ProgressView()
            VStack(alignment: .leading, spacing: 2) {
                Text("Подключаюсь…").font(.subheadline.weight(.semibold))
                Text("Бесплатный сервер просыпается до минуты.").font(.caption).foregroundStyle(Palette.muted)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(.regularMaterial, in: Capsule())
        .padding(.top, 6)
        .accessibilityElement(children: .combine)
    }
}
