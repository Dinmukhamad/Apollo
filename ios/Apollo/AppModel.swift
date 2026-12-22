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
    var english: EnglishSummary?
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
    private(set) var content: ContentStore?
    private var pushTask: Task<Void, Never>?
    private var lastEdit: Task<Void, Never>?
    /// changes made on the screens and not yet in the records on the phone
    private var pendingEdits = 0

    /// Python for the tasks (the site's runner in a hidden web view)
    let runner = PythonRunner()
    /// focus blocks, shared with the site through /api/focus
    let focus = FocusModel()

    /// where the learner is: study minutes go to the lesson day open now (timeDay() of the site)
    enum Place: Equatable { case courses, python, review, day(Int, Int), lesson(String), english, other }
    var place: Place = .courses
    /// a short message at the bottom of the screen (the site's toast)
    private(set) var toast: String?
    @ObservationIgnored private var toastTask: Task<Void, Never>?
    /// topics of «Повторение дня» whose material was looked for (RV.tried)
    var reviewTried: Set<String> = []
    // the English course: its records as the screens see them, the months loaded, checks and conversations under way
    var englishState: JSONValue?
    var enMonths: [EnMonth] = []
    var enMonthsError: String?
    var enChecking: Set<String> = []
    var enSending: [String: String] = [:]
    @ObservationIgnored var enLastEdit: Task<Void, Never>?
    @ObservationIgnored var enPending = 0
    let speech = Speech()
    /// the library: books and audiobooks of the account, the reader and the player
    let library = LibraryModel()

    /// the AI mentor: checks under way, their messages, the journals the AI writes, the exam, the tutor chat
    var aiBusy: Set<String> = []
    var aiMessages: [String: String] = [:]
    @ObservationIgnored var journalBusy = false
    @ObservationIgnored var journalFailed: Set<String> = []
    var examBusy = false
    var examSay: [Int: String] = [:]
    let tutor = TutorModel()
    /// where the learner is now, for the tutor: the screen sets it when it opens or changes its step
    @ObservationIgnored var screen = TutorContext()
    /// what the learner typed on the screen now (code, an answer), read when a question goes to the tutor
    @ObservationIgnored var screenWork: () -> String = { "" }
    /// the app is on the screen, and when it was last touched (the site counts minutes only with input in 3 minutes)
    @ObservationIgnored var appActive = true
    @ObservationIgnored var lastTouch = Date()
    @ObservationIgnored private var clock: Task<Void, Never>?
    @ObservationIgnored private var studied: Double = 0

    private(set) var api: APIClient
    private(set) var syncers: [Course: Syncer] = [:]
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

    static func folder(for login: String) -> URL {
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
        focus.model = self
        focus.open(folder: Self.folder(for: login), api: api)
        tutor.model = self
        library.open(model: self, folder: Self.folder(for: login).appendingPathComponent("library", isDirectory: true))
        startClock()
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
        await library.flush()
        try? await api.logout()
        forget()
    }

    /// The session ended on the server (password changed elsewhere, 180 days passed): back to the sign-in screen.
    /// Unsent changes stay on the phone and go with the next sign-in to the same account.
    /// the session ended while the AI answered
    func sessionEnded() { sessionLost() }

    /// tutorContext(full): the place, the text of the screen and what was typed there
    func tutorContext() -> TutorContext {
        var c = screen
        if c.place.isEmpty {
            switch place {
            case .courses: c.place = "Мои курсы"
            case .review: c.place = "Повторение · неделя \(pythonRules.activeWeek)"
            case .english: c.place = "Английский · Курс"; c.course = "en"
            default: c.place = "Python Backend · неделя \(pythonRules.activeWeek)"
            }
        }
        let w = screenWork()
        if !w.isEmpty { c.work = w.jsPrefix(8000) }
        return c
    }

    func sessionLost() {
        Keychain.delete()
        api.token = nil
        syncers = [:]
        python = nil; english = nil; account = nil
        clearCourse()
        focus.close()
        library.close(erase: false)
        phase = .signedOut
        notice = "Сессия закончилась: войди ещё раз."
    }

    private func forget() {
        if let storage { storage.eraseAll() }
        if let content { Task { await content.eraseAll() } }
        clearCourse()
        focus.close()
        library.close(erase: true)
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
            await focus.pull()
            await library.load()
            if account == nil { account = try? await api.me() }
            aiJournals()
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
        // while a change is on its way to the records here, the screens keep showing it
        if pendingEdits == 0 { pythonState = await syncers[.python]?.state }
        if let s = pythonState {
            python = PythonRules(state: s, today: today).summary()
            pythonStarted = python!.done > 0 || !(s["days"]?.object?.isEmpty ?? true)
        } else {
            python = PythonRules(state: .object(["start": .string(Site.curriculum.start), "days": .emptyObject, "notes": .emptyObject]), today: today).summary()
            pythonStarted = false
        }
        if enPending == 0 { englishState = await syncers[.english]?.state }
        english = EnglishSummary(state: englishState, today: today)
        await Reminders.schedule(pythonRules)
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
        // the course material from a folder on the Mac that runs the simulator (protected/ of the repository)
        if let i = ProcessInfo.processInfo.arguments.firstIndex(of: "-ApolloDemoContent"), i + 1 < ProcessInfo.processInfo.arguments.count {
            let root = URL(fileURLWithPath: ProcessInfo.processInfo.arguments[i + 1], isDirectory: true)
            content = ContentStore(api: APIClient(baseURL: URL(string: "http://demo.invalid")!, transport: FolderTransport(root: root)), folder: nil)
        }
        phase = .signedIn
        focus.model = self
        focus.open(folder: nil, api: nil)
        tutor.model = self
        tutor.demo()
        library.demo(model: self)
        Task { await recount(); await loadEnglish() }
    }
    #endif

    #if DEBUG
    /// -ApolloPySelfTest (with -ApolloDemo and -ApolloDemoContent): runs tasks of three kinds with their reference
    /// solutions, a program that never stops and a run after it; writes what happened to Documents/pyselftest.json.
    func pythonSelfTest() async {
        guard demo, ProcessInfo.processInfo.arguments.contains("-ApolloPySelfTest") else { return }
        var report: [String: JSONValue] = [:]
        for n in [7, 16] { await loadWeek(n) }
        var picked: [(String, JSONValue)] = []
        for kind in ["io", "fn", "sql"] {
            outer: for n in [7, 16] {
                for (i, d) in (weeks[n]?["days"]?.array ?? []).enumerated() {
                    if let t = PythonCourse.lessonTasks(d).first(where: { $0["kind"] == .string(kind) && $0["solution"]?["code"] != nil }) {
                        picked.append(("\(kind) w\(n)d\(i + 1)t\(JS.text(t["id"]))", t)); break outer
                    }
                }
            }
        }
        for (name, t) in picked {
            let started = Date()
            do {
                let r = try await runner.run(PyJobs.test(t, code: JS.text(t["solution"]?["code"])), limit: PyJobs.testLimit(t))
                report[name] = .object(["all": r.allPassed.map(JSONValue.bool) ?? .null, "passed": .number(Double(r.passed)),
                                        "tests": .number(Double(r.results.count)), "fatal": r.fatal.map(JSONValue.string) ?? .null,
                                        "seconds": .number((Date().timeIntervalSince(started) * 10).rounded() / 10)])
            } catch { report[name] = .object(["error": .string("\(error)")]) }
        }
        do {
            let stuck = try await runner.run(PyJobs.courseRun(code: "while True:\n    pass", stdin: ""), limit: 3000)
            report["timeout"] = .bool(stuck.timeout)
            let after = try await runner.run(PyJobs.courseRun(code: "print(input()[::-1])", stdin: "Apollo"), limit: 20000)
            report["after timeout"] = .string(after.out ?? after.fatal ?? "")
        } catch { report["timeout"] = .string("\(error)") }
        report["page log"] = .array(runner.log.suffix(10).map(JSONValue.string))
        let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("pyselftest.json")
        try? JSONValue.object(report).data().write(to: url)
    }
    #endif

    // MARK: settings of the account

    private func loadPrefs() async {
        guard let prefs = try? await api.prefs() else { return }
        if let t = prefs["theme"]?.string, let choice = ThemeChoice(rawValue: t) { apply(choice) }
        library.readPrefs(prefs["read"])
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

// MARK: - the Python course

extension AppModel {
    /// The course rules over the records here and the material loaded so far.
    var pythonCourse: PythonCourse {
        PythonCourse(state: pythonState ?? Site.initialPython, today: StudyDate.today(), content: weeks, index: lessonsIndex)
    }

    var pythonRules: PythonRules { PythonRules(state: pythonState ?? Site.initialPython, today: StudyDate.today()) }

    fileprivate func clearCourse() {
        tutor.reset()
        speech.stop()
        englishState = nil
        enMonths = []
        enMonthsError = nil
        enChecking = []
        enSending = [:]
        enLastEdit?.cancel()
        journalFailed = []
        aiMessages = [:]
        examSay = [:]
        pythonState = nil
        weeks = [:]
        lessonsIndex = nil
        courseLessons = [:]
        weekErrors = [:]
        content = nil
        pushTask?.cancel()
    }

    /// The material of a week: the copy on the phone at once, then the server's (an unchanged file is not sent again).
    func loadWeek(_ n: Int) async {
        guard let content, (1...44).contains(n), !loadingWeeks.contains(n) else { return }
        let path = String(format: "content/w%02d.json", n)
        if weeks[n] == nil, let local = await content.local(path) { weeks[n] = local; settleCourse() }
        loadingWeeks.insert(n)
        defer { loadingWeeks.remove(n) }
        do {
            let w = try await withWaking { try await content.week(n) }
            weekErrors[n] = nil
            if weeks[n] != w { weeks[n] = w; settleCourse() }
        } catch APIError.unauthorized {
            sessionLost()
        } catch {
            if weeks[n] == nil {
                weekErrors[n] = (error as? APIError) == .offline
                    ? "Материал недели ещё не сохранён на телефоне, а сервер не отвечает. Проверь интернет и попробуй ещё раз."
                    : String(describing: error)
            }
        }
    }

    /// lessons/index.json: the course lessons of weeks 1–6.
    func loadIndex() async {
        guard let content else { return }
        if lessonsIndex == nil, let local = await content.local("lessons/index.json") { lessonsIndex = LessonsIndex(json: local); settleCourse() }
        do {
            let idx = try await content.lessonsIndex()
            let fresh = lessonsIndex == nil
            lessonsIndex = idx
            if fresh { settleCourse() }
        } catch APIError.unauthorized { sessionLost() } catch {}
    }

    /// One course lesson (lessons/<id>.json).
    func loadLesson(_ id: String) async -> String? {
        guard let content else { return "Нет связи с сервером." }
        if courseLessons[id] == nil, let local = await content.local("lessons/\(id).json") { courseLessons[id] = local }
        do {
            courseLessons[id] = try await withWaking { try await content.lesson(id) }
            return nil
        } catch APIError.unauthorized {
            sessionLost(); return nil
        } catch {
            return courseLessons[id] == nil ? "Урок не загрузился: \(error)" : nil
        }
    }

    /// The days that count now that more material is known (the site's autoComplete after loading).
    private func settleCourse() {
        guard pythonState != nil else { return }
        editPython { _ in }
        aiJournals()
    }

    /// A change of the Python records, written as the site writes it. The screens see it at once; the records on
    /// the phone get it in order, and the database a moment later (as the site's save after a pause).
    @discardableResult
    func editPython<T>(_ change: @escaping @Sendable (inout PythonCourse) -> T) -> T {
        lastTouch = Date()
        var local = pythonCourse
        let result = change(&local)
        let settled = local.settle()
        let new = local.state
        if new != (pythonState ?? Site.initialPython) {
            pythonState = new
            let weeks = self.weeks, index = self.lessonsIndex, today = StudyDate.today()
            pendingEdits += 1
            let previous = lastEdit
            lastEdit = Task { [weak self] in
                await previous?.value
                guard let self, let sy = self.syncers[.python] else { return }
                await sy.edit(starting: Site.initialPython) { s in
                    var c = PythonCourse(state: s, today: today, content: weeks, index: index)
                    _ = change(&c)
                    c.settle()
                    s = c.state
                }
                self.pendingEdits -= 1
                if self.pendingEdits == 0 { await self.recount() }
                self.schedulePush()
            }
        }
        if !settled.done.isEmpty {
            let names = settled.done.map { $0.replacingOccurrences(of: #"^w(\d+)d(\d)$"#, with: "$1.$2", options: .regularExpression) }
            recorded = (names.count == 1 ? "Занятие \(names[0]) засчитано." : "Засчитаны занятия: \(names.joined(separator: ", ")).")
                + (aiOn ? " ИИ пишет журнал." : "")
            aiJournals()
        }
        for n in settled.needWeeks where weeks[n] == nil { Task { await loadWeek(n) } }
        return result
    }

    /// Sends the changes after a short pause; without network they wait on the phone and go with the next refresh.
    func schedulePush() {
        guard !demo else { return }
        pushTask?.cancel()
        pushTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard !Task.isCancelled else { return }
            await self?.pushNow()
        }
    }

    /// Sends what is waiting now (leaving the app).
    func pushNow() async {
        guard !demo, let sy = syncers[.python] else { return }
        await lastEdit?.value
        await enLastEdit?.value
        do {
            try await sy.push()
            try await syncers[.english]?.push()
            if pendingEdits == 0 && enPending == 0 { await recount() }
        } catch APIError.unauthorized {
            sessionLost()
        } catch APIError.offline {
            scheduleRetry()
        } catch {
            notice = String(describing: error)
        }
    }
}

// MARK: - study time, messages

extension AppModel {
    func showToast(_ text: String) {
        toast = text
        toastTask?.cancel()
        toastTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 4_300_000_000)
            guard !Task.isCancelled else { return }
            self?.toast = nil
        }
    }

    /// timeDay(): the lesson day open now (a course lesson — its day), otherwise the current quest day; none on
    /// «Повторение дня» and «Мои курсы»
    func timeDay() -> String? {
        switch place {
        case .review, .courses, .english: return nil
        case .day(let n, let i): return PythonCourse.dkey(n, i)
        case .lesson(let id): return lessonsIndex?.meta[id]?.days.first ?? pythonCourse.questDay()
        case .python, .other: return pythonCourse.questDay()
        }
    }

    /// minutes of study on a date, to the records (notes.tday, and today the lesson day's notes.time)
    func creditStudy(_ minutes: Int, on date: String) {
        guard minutes > 0, phase == .signedIn else { return }
        // minutes on the English screens are the English course's (focusCredit() of english.js)
        if place == .english { editEnglish { c, now in c.credit(minutes, on: date, now: now) }; return }
        let day = timeDay()
        editPython { $0.creditMinutes(minutes, on: date, day: day) }
    }

    /// the site's counter: a quarter-minute counts while the app is on the screen and was touched in the last
    /// 3 minutes; not while a focus block runs (its minutes are the time then)
    func startClock() {
        clock?.cancel()
        studied = 0
        clock = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 15_000_000_000)
                guard let self, !Task.isCancelled else { return }
                guard self.appActive, self.phase == .signedIn, Date().timeIntervalSince(self.lastTouch) <= 180, self.focus.running == nil else { continue }
                self.studied += 15
                if self.studied >= 60 {
                    self.studied -= 60
                    self.creditStudy(1, on: StudyDate.today())
                }
            }
        }
    }

    /// the app came to the screen or left it
    func scene(active: Bool) {
        appActive = active
        if active { lastTouch = Date() }
        focus.scene(active: active)
    }
}
