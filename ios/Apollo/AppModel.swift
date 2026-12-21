import ApolloCore
import Foundation
import Observation
import SwiftUI

/// Everything the screens show: who is signed in, the two courses' records, the account settings.
/// The records open at once from the phone; the database is asked in the background, as on the site.
@MainActor
@Observable
final class AppModel {
    enum Phase { case launching, signedOut, signedIn }

    private(set) var phase: Phase = .launching
    private(set) var login: String?
    private(set) var account: AccountInfo?
    private(set) var python: PythonSummary?
    private(set) var english: EnglishSummary?
    private(set) var pythonStarted = false
    /// the server has not answered for 1.5 s: it is probably waking up (the free plan sleeps) — not an error
    private(set) var waking = false
    /// the last problem worth telling (no network is not one: the app just tries again later)
    var notice: String?
    /// the recovery code to show once, after registration or recovery
    var recoveryToShow: String?
    private(set) var theme: ThemeChoice = ThemeChoice(rawValue: UserDefaults.standard.string(forKey: "apollo.theme") ?? "") ?? .system

    // the Python course: its records as the screens see them, and the material loaded so far
    private(set) var pythonState: JSONValue?
    private(set) var weeks: [Int: JSONValue] = [:]
    private(set) var lessonsIndex: LessonsIndex?
    private(set) var courseLessons: [String: JSONValue] = [:]
    private(set) var loadingWeeks: Set<Int> = []
    /// why the material of a week did not open (by week)
    private(set) var weekErrors: [Int: String] = [:]
    /// a day recorded by itself (all its parts done): shown once
    var recorded: String?
    private var content: ContentStore?
    private var pushTask: Task<Void, Never>?

    private(set) var api: APIClient
    private var syncers: [Course: Syncer] = [:]
    private var storage: FileSyncStorage?
    private var refreshing = false
    private var retry: Task<Void, Never>?
    private var retryDelay: Double = 15

    /// The API address: the real one, or in a Debug build the local server for development (ios/README.md).
    static var apiURL: URL {
        #if DEBUG
        if let s = UserDefaults.standard.string(forKey: "apollo.devAPI"), !s.isEmpty, let u = URL(string: s) { return u }
        #endif
        return APIClient.production
    }

    /// Debug builds started with -ApolloDemo: a made-up account without network, for screenshots in the simulator.
    private(set) var demo = false

    init() {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-ApolloDemo") {
            api = APIClient(baseURL: URL(string: "http://demo.invalid")!)
            startDemo()
            return
        }
        #endif
        let saved = Keychain.load()
        api = APIClient(baseURL: Self.apiURL, token: saved?.token)
        if let saved {
            open(login: saved.login)
        } else {
            phase = .signedOut
        }
    }

    // MARK: accounts

    private static func folder(for login: String) -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("Apollo/accounts/\(login)", isDirectory: true)
    }

    /// Opens an account's copy on this phone at once; the database is read after that.
    private func open(login: String) {
        self.login = login
        let storage = FileSyncStorage(folder: Self.folder(for: login))
        self.storage = storage
        syncers = Dictionary(uniqueKeysWithValues: Course.allCases.map { ($0, Syncer(course: $0, api: api, storage: storage)) })
        content = ContentStore(api: api, folder: Self.folder(for: login).appendingPathComponent("content", isDirectory: true))
        phase = .signedIn
        Task { await recount() }
    }

    private func signedIn(_ s: Session) {
        Keychain.save(.init(token: s.token, login: s.login))
        api.token = s.token
        recoveryToShow = s.recovery
        UserDefaults.standard.set(s.login, forKey: "apollo.lastLogin")
        open(login: s.login)
        Task { await refresh() }
    }

    func signIn(login: String, password: String) async throws {
        let s = try await withWaking { try await self.api.login(login: login, password: password) }
        signedIn(s)
    }

    func register(login: String, password: String, invite: String) async throws {
        let s = try await withWaking { try await self.api.register(login: login, password: password, invite: invite) }
        signedIn(s)
    }

    func recover(login: String, recovery: String, password: String) async throws {
        let s = try await withWaking { try await self.api.recover(login: login, recovery: recovery, password: password) }
        signedIn(s)
    }

    func changePassword(old: String, new: String) async throws {
        try await withWaking { try await self.api.changePassword(old: old, new: new) }
    }

    /// Signs out on this phone. Changes not yet saved are sent first; the copies on the phone are removed, as on the site.
    func signOut() async {
        for s in syncers.values { try? await s.push() }
        try? await api.logout()
        forget()
    }

    /// The session ended on the server (password changed elsewhere, 180 days passed): back to the sign-in screen.
    /// Unsent changes stay on the phone and go with the next sign-in to the same account.
    private func sessionLost() {
        Keychain.delete()
        api.token = nil
        syncers = [:]
        python = nil; english = nil; account = nil
        clearCourse()
        phase = .signedOut
        notice = "Сессия закончилась: войди ещё раз."
    }

    private func forget() {
        if let storage { storage.eraseAll() }
        if let content { Task { await content.eraseAll() } }
        clearCourse()
        Keychain.delete()
        api.token = nil
        syncers = [:]
        storage = nil
        python = nil; english = nil; account = nil; login = nil
        phase = .signedOut
    }

    // MARK: talking to the database

    /// Runs a request; if it takes longer than 1.5 s, the screens say the server is waking up.
    func withWaking<T>(_ work: @escaping () async throws -> T) async throws -> T {
        let timer = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            if !Task.isCancelled { self.waking = true }
        }
        defer { timer.cancel(); waking = false }
        return try await work()
    }

    /// Reads both courses and the account settings. Errors other than «no network» are shown once.
    func refresh() async {
        guard phase == .signedIn, !refreshing, !demo else { return }
        refreshing = true
        defer { refreshing = false }
        do {
            try await withWaking {
                for course in Course.allCases { _ = try await self.syncers[course]?.pull() }
            }
            await recount()
            retryDelay = 15
            await loadPrefs()
            if account == nil { account = try? await api.me() }
        } catch APIError.unauthorized {
            sessionLost()
        } catch APIError.offline {
            scheduleRetry()
        } catch {
            notice = String(describing: error)
            await recount()
        }
    }

    /// No answer: try again in 15 s, 30 s … up to 5 minutes, and when the app comes back to the screen.
    private func scheduleRetry() {
        retry?.cancel()
        let delay = retryDelay
        retryDelay = min(300, retryDelay * 2)
        retry = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard !Task.isCancelled else { return }
            await self?.refresh()
        }
    }

    func recount() async {
        let today = StudyDate.today()
        pythonState = await syncers[.python]?.state
        if let s = pythonState {
            python = PythonRules(state: s, today: today).summary()
            pythonStarted = python!.done > 0 || !(s["days"]?.object?.isEmpty ?? true)
        } else {
            python = PythonRules(state: .object(["start": .string(Site.curriculum.start), "days": .emptyObject, "notes": .emptyObject]), today: today).summary()
            pythonStarted = false
        }
        english = EnglishSummary(state: await syncers[.english]?.state, today: today)
    }

    /// The newest version of the records read from the database, as a JSON file to share (the site's backup format).
    func backupFile(_ course: Course) -> URL? { storage?.latestBackup(course) }

    #if DEBUG
    private func startDemo() {
        demo = true
        let storage = MemorySyncStorage()
        storage.save(SyncBox(state: DemoData.python(), revision: 1), for: .python)
        storage.save(SyncBox(state: DemoData.english(), revision: 1), for: .english)
        login = "dinmukhamad"
        account = AccountInfo(login: "dinmukhamad", createdAt: "2026-12-01T10:00:00+00:00")
        syncers = Dictionary(uniqueKeysWithValues: Course.allCases.map { ($0, Syncer(course: $0, api: api, storage: storage)) })
        phase = .signedIn
        Task { await recount() }
    }
    #endif

    // MARK: settings of the account

    private func loadPrefs() async {
        guard let prefs = try? await api.prefs() else { return }
        if let t = prefs["theme"]?.string, let choice = ThemeChoice(rawValue: t) { apply(choice) }
    }

    private func apply(_ choice: ThemeChoice) {
        theme = choice
        UserDefaults.standard.set(choice.rawValue, forKey: "apollo.theme")
    }

    /// The theme is a setting of the account: the site and the app show the same one.
    func setTheme(_ choice: ThemeChoice) {
        apply(choice)
        Task { try? await api.setPrefs(["theme": .string(choice.rawValue)]) }
    }
}
