import ApolloCore
import Foundation
import Observation
import UserNotifications

/// Focus blocks in the app: the rules of the site's focus.js (ApolloCore.FocusEngine), checked once a second while the
/// app is open. The learner is «here» while the app is in the foreground: leaving it for longer than a minute breaks
/// the block, as leaving the site does. The blocks are the account's: they go to /api/focus and come back from it,
/// so the site and the app see the same block. A copy is kept on the phone for the time without network.
@MainActor
@Observable
final class FocusModel {
    /// the blocks; the screens see them through `engine`, which changes only when a block changes (not every second)
    @ObservationIgnored private var store = FocusEngine(course: "py")
    private var version = 0
    var engine: FocusEngine { _ = version; return store }
    /// the clock of the screens (the circle's time), once a second
    private(set) var now = Date()
    var panel = false

    @ObservationIgnored weak var model: AppModel?
    @ObservationIgnored private var file: URL?
    @ObservationIgnored private var api: APIClient?
    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var pushTask: Task<Void, Never>?
    @ObservationIgnored private var busy = false
    @ObservationIgnored private var again = false
    @ObservationIgnored private var active = true
    @ObservationIgnored private var restWas = false

    static func ms(_ d: Date = Date()) -> Double { (d.timeIntervalSince1970 * 1000).rounded() }
    var today: String { StudyDate.today() }

    /// the account's blocks: the copy on the phone at once, the server's after it
    func open(folder: URL?, api: APIClient?) {
        loop?.cancel()
        self.api = api
        file = folder?.appendingPathComponent("focus.json")
        if let file, let data = try? Data(contentsOf: file), let json = try? JSONValue(parsing: data) {
            store = FocusEngine(json: json, course: "py", today: today)
        } else {
            store = FocusEngine(course: "py")
        }
        version += 1
        apply([FocusEngine.Change(credit: store.stopStale(now: Self.ms(), today: today))])
        restWas = store.restLeft(Self.ms(), today: today) > 0
        loop = Task { [weak self] in
            while !Task.isCancelled {
                self?.tick()
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
        }
        Task { await pull() }
        #if DEBUG
        // simulator screenshots: a block running
        if model?.demo == true, ProcessInfo.processInfo.arguments.contains("-ApolloDemoFocus") {
            apply([store.start(now: Self.ms().advanced(by: -7 * 60_000 - 23_000), today: today)])
            store.lastTick = Self.ms()
        }
        #endif
    }

    func close() {
        loop?.cancel(); loop = nil
        pushTask?.cancel()
        store = FocusEngine(course: "py")
        version += 1
        file = nil
        api = nil
        Reminders.cancelFocus()
    }

    var running: FocusBlock? { _ = version; return store.running(today: today) }
    var restLeft: Double { _ = version; return store.restLeft(Self.ms(now), today: today) }

    /// seconds left of the running block
    var left: Double {
        guard let b = running else { return 0 }
        return Double(b.m * 60) - FocusEngine.studied(b, Self.ms(now))
    }

    // MARK: the learner

    func start() {
        if model?.demo != true { Task { _ = await Reminders.ask() } }
        apply([store.start(now: Self.ms(), today: today)])
    }

    func stop() { apply([store.stop(now: Self.ms(), today: today)]) }

    /// the app came to the screen or left it
    func scene(active: Bool) {
        self.active = active
        if active { Reminders.cancelFocusAway() }
        tick()
        if !active {
            if running != nil { Reminders.focusAway(in: FocusEngine.grace - 20) }
            save()
            Task { await push() }
        }
    }

    private func tick() {
        guard model?.phase == .signedIn else { return }
        now = Date()
        let changes = store.tick(now: Self.ms(now), today: today, present: active)
        apply(changes)
        let rest = store.restLeft(Self.ms(now), today: today) > 0
        if restWas && !rest && active && running == nil { model?.showToast("Отдых окончен — можно начать следующий блок.") }
        restWas = rest
    }

    private func apply(_ changes: [FocusEngine.Change]) {
        var touched = false
        for c in changes {
            for x in c.credit { model?.creditStudy(x.minutes, on: x.date) }
            if let say = c.say { model?.showToast(say) }
            if c.block?.r == "done" { Reminders.focusRest(at: Date().addingTimeInterval(Double(FocusEngine.rest * 60))) }
            if c.block != nil || !c.credit.isEmpty || c.changed { touched = true }
        }
        if touched { version += 1; save(); later() }
    }

    // MARK: the copy on the phone and the server

    private func save() {
        guard let file else { return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? store.json.data().write(to: file, options: .atomic)
    }

    private func later(_ seconds: Double = 1.5) {
        pushTask?.cancel()
        pushTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            guard !Task.isCancelled else { return }
            await self?.push()
        }
    }

    func push() async {
        guard let api, model?.demo != true else { return }
        if busy { again = true; return }
        let days = store.dirty.filter { store.days[$0] != nil }
        guard !days.isEmpty else { return }
        busy = true
        defer {
            busy = false
            if again { again = false; later(0.3) }
        }
        let sent = Dictionary(uniqueKeysWithValues: days.map { ($0, store.days[$0]!) })
        do {
            let answer = try await api.putFocus(sent.mapValues { .array($0.map(\.json)) })
            let credit = store.pushed(sent, answer: answer, today: today)
            apply([FocusEngine.Change(credit: credit)])
            save()
        } catch {
            // no network: the blocks go with the next change
        }
    }

    func pull() async {
        guard let api, model?.demo != true else { return }
        guard let days = try? await api.focusDays() else { return }
        if store.merge(days) {
            apply([FocusEngine.Change(credit: store.settled(today: today), changed: true)])
            save()
        }
        await push()
    }
}
