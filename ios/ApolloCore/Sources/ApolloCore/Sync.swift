import Foundation

/// The two courses keep their records apart, as on the site.
public enum Course: String, Sendable, CaseIterable {
    case python
    case english

    public var path: String { self == .python ? "/api/state" : "/api/en/state" }
}

/// This phone's copy of one course's records and what it knows about the database copy.
public struct SyncBox: Equatable, Sendable {
    /// the records; nil until they are first read
    public var state: JSONValue?
    /// the database version the copy is based on
    public var revision: Int
    /// the last version this phone and the database agreed on (the base of the three-way merge), and its revision
    public var base: JSONValue?
    public var baseRevision: Int
    /// there are changes the database has not got yet
    public var dirty: Bool
    /// when this phone last changed the records (ISO time, as ui.savedAt on the site)
    public var savedAt: String?
    /// counts changes, so a change made while a save is on its way is not marked as saved
    public var edits: Int

    public init(state: JSONValue? = nil, revision: Int = 0, base: JSONValue? = nil, baseRevision: Int = 0,
                dirty: Bool = false, savedAt: String? = nil, edits: Int = 0) {
        self.state = state; self.revision = revision; self.base = base; self.baseRevision = baseRevision
        self.dirty = dirty; self.savedAt = savedAt; self.edits = edits
    }

    public var json: JSONValue {
        .object(["state": state ?? .null, "revision": .number(Double(revision)), "base": base ?? .null,
                 "baseRevision": .number(Double(baseRevision)), "dirty": .bool(dirty),
                 "savedAt": savedAt.map(JSONValue.string) ?? .null, "edits": .number(Double(edits))])
    }

    public init(json v: JSONValue) {
        state = v["state"].flatMap { $0.isNull ? nil : $0 }
        revision = v["revision"]?.int ?? 0
        base = v["base"].flatMap { $0.isNull ? nil : $0 }
        baseRevision = v["baseRevision"]?.int ?? 0
        dirty = v["dirty"]?.bool ?? false
        savedAt = v["savedAt"]?.string
        edits = v["edits"]?.int ?? 0
    }
}

/// Where the copies live on the phone. Tests keep them in memory.
public protocol SyncStorage: AnyObject, Sendable {
    func load(_ course: Course) -> SyncBox?
    func save(_ box: SyncBox, for course: Course)
    /// every version read from the database is also kept apart (the last ones), whatever happens to the copy
    func backup(_ raw: Data, course: Course, revision: Int)
}

public final class FileSyncStorage: SyncStorage, @unchecked Sendable {
    public let folder: URL
    public static let backupsKept = 30
    private let lock = NSLock()

    /// folder — one per account: records of two accounts never mix
    public init(folder: URL) {
        self.folder = folder
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    func file(_ course: Course) -> URL { folder.appendingPathComponent("\(course.rawValue).json") }
    public func backupsFolder(_ course: Course) -> URL { folder.appendingPathComponent("backups/\(course.rawValue)", isDirectory: true) }

    public func load(_ course: Course) -> SyncBox? {
        lock.lock(); defer { lock.unlock() }
        guard let data = try? Data(contentsOf: file(course)), let v = try? JSONValue(parsing: data) else { return nil }
        return SyncBox(json: v)
    }

    public func save(_ box: SyncBox, for course: Course) {
        lock.lock(); defer { lock.unlock() }
        try? box.json.data().write(to: file(course), options: .atomic)
    }

    public func backup(_ raw: Data, course: Course, revision: Int) {
        lock.lock(); defer { lock.unlock() }
        let dir = backupsFolder(course)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let name = "r" + String(revision).leftPadded(to: 7) + ".json"
        try? raw.write(to: dir.appendingPathComponent(name), options: .atomic)
        let files = ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).filter { $0.hasSuffix(".json") }.sorted()
        for old in files.dropLast(Self.backupsKept) { try? FileManager.default.removeItem(at: dir.appendingPathComponent(old)) }
    }

    /// the newest kept version from the database, for «Резервная копия»
    public func latestBackup(_ course: Course) -> URL? {
        let dir = backupsFolder(course)
        let files = ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).filter { $0.hasSuffix(".json") }.sorted()
        return files.last.map { dir.appendingPathComponent($0) }
    }

    public func eraseAll() {
        lock.lock(); defer { lock.unlock() }
        try? FileManager.default.removeItem(at: folder)
    }
}

public final class MemorySyncStorage: SyncStorage, @unchecked Sendable {
    private let lock = NSLock()
    private var boxes: [Course: SyncBox] = [:]
    public private(set) var backups: [(course: Course, revision: Int, raw: Data)] = []
    public init() {}
    public func load(_ course: Course) -> SyncBox? { lock.lock(); defer { lock.unlock() }; return boxes[course] }
    public func save(_ box: SyncBox, for course: Course) { lock.lock(); boxes[course] = box; lock.unlock() }
    public func backup(_ raw: Data, course: Course, revision: Int) { lock.lock(); backups.append((course, revision, raw)); lock.unlock() }
}

/// Checks the app makes on itself before it writes anything to the database.
public enum Safety {
    /// What was read, taken apart and put together again, is what was read. If not, the app does not understand
    /// these records and must not write them back.
    public static func roundTrip(_ raw: Data) -> Bool {
        guard let first = try? JSONValue(parsing: raw), let again = try? JSONValue(parsing: first.data()) else { return false }
        return first == again
    }

    /// A save never loses a section that the database copy has: every key on top and in notes is still there.
    public static func keepsSections(sending: JSONValue, reference: JSONValue?) -> Bool {
        guard let reference, let ref = reference.object else { return true }
        guard let sent = sending.object else { return false }
        for key in ref.keys where sent[key] == nil { return false }
        if let rn = ref["notes"]?.object {
            guard let sn = sent["notes"]?.object else { return false }
            for key in rn.keys where sn[key] == nil { return false }
        }
        return true
    }

    /// Records of a format version the app does not know (the site writes version 1).
    public static func knownVersion(_ state: JSONValue) -> Bool {
        guard let v = state["version"] else { return true }
        return v == .number(1)
    }
}

/// Keeps one course's copy in step with the database, by the site's rules: the copy opens at once, changes go to the
/// database, a conflict (409) is merged — Python with merge3, English by `upd` — and saved again.
public actor Syncer {
    public let course: Course
    let api: APIClient
    let storage: SyncStorage
    public private(set) var box: SyncBox
    /// why the app refuses to write these records (nil — it does not)
    public private(set) var blocked: String?
    /// the database answered in this session
    public private(set) var pulled = false
    var now: @Sendable () -> Date

    public init(course: Course, api: APIClient, storage: SyncStorage, now: @escaping @Sendable () -> Date = { Date() }) {
        self.course = course
        self.api = api
        self.storage = storage
        self.now = now
        box = storage.load(course) ?? SyncBox()
    }

    public var state: JSONValue? { box.state }

    func persist() { storage.save(box, for: course) }

    func isoNow() -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        f.timeZone = TimeZone(identifier: "UTC")
        return f.string(from: now())
    }

    // MARK: changes on this phone

    /// Changes the records here; they go to the database with the next push().
    public func edit(_ change: (inout JSONValue) -> Void) {
        guard var s = box.state else { return }
        let before = s
        change(&s)
        guard s != before else { return }
        box.state = s
        box.dirty = true
        box.edits += 1
        if course == .python { box.savedAt = isoNow() }
        persist()
    }

    /// Like edit(), and for an account whose database has no records yet (read in this session) the change starts
    /// from `initial` — the site's records of a new learner.
    public func edit(starting initial: JSONValue, _ change: (inout JSONValue) -> Void) {
        if box.state == nil {
            guard pulled else { return }
            box.state = initial
        }
        edit(change)
    }

    /// Marks the copy as changed without changing it: the next push() sends exactly what was read (tests use it).
    func markChanged() {
        guard box.state != nil else { return }
        box.dirty = true
        box.edits += 1
        persist()
    }

    // MARK: reading

    /// Reads the database copy. Returns true when the records here changed.
    @discardableResult
    public func pull() async throws -> Bool {
        let reply = try await api.send("GET", course.path)
        let body = reply.body.isEmpty ? nil : try? JSONValue(parsing: reply.body)
        guard reply.status == 200, let v = body else { throw APIClient.error(status: reply.status, body: body) }
        guard Safety.roundTrip(reply.body) else {
            blocked = "Приложение не смогло прочитать записи без изменений и ничего не отправляет. Обнови приложение."
            throw APIError.unsafeToWrite(blocked!)
        }
        let remote = v["state"].flatMap { $0.isNull ? nil : $0 }
        let revision = v["revision"]?.int ?? 0
        pulled = true
        if let remote {
            if !Safety.knownVersion(remote) {
                blocked = "Записи в базе новее, чем знает приложение. Обнови приложение — до этого оно ничего не отправит."
                throw APIError.unsafeToWrite(blocked!)
            }
            if revision != box.revision || box.state == nil { storage.backup(reply.body, course: course, revision: revision) }
        }
        guard let remote else {
            // nothing in the database yet: this phone's changes go there as the first version
            if box.dirty, box.state != nil { box.revision = revision; try await push() }
            return false
        }
        if revision == box.revision, box.state != nil {
            if box.dirty { try await push() }
            return false
        }
        let before = box.state
        try await take(remote, revision: revision, savedAt: v["saved_at"]?.string, tries: 0)
        return box.state != before
    }

    /// Takes a database version: as it is when nothing changed here, merged with this phone's changes otherwise.
    func take(_ remote: JSONValue, revision: Int, savedAt: String?, tries: Int) async throws {
        guard let local = box.state else { adopt(remote, revision: revision, savedAt: savedAt); return }
        switch course {
        case .python:
            guard box.dirty else { adopt(remote, revision: revision, savedAt: savedAt); return }
            // ui.savedAt > remote.saved_at: this phone saved later, so its version of a record changed on both sides wins
            let localWins = JS.less(savedAt ?? "", box.savedAt ?? "")
            let base = box.baseRevision == box.revision ? box.base : nil
            let merged = PythonMerge.merge(base: base, local: local, remote: remote, localWins: localWins)
            box.revision = revision
            box.base = remote
            box.baseRevision = revision
            if merged == remote { adopt(remote, revision: revision, savedAt: savedAt); return }
            box.state = merged
            box.savedAt = isoNow()
            box.dirty = true
            box.edits += 1
            persist()
            try await push(tries: tries)
        case .english:
            box.state = EnglishMerge.merge(local: local, remote: remote)
            box.revision = revision
            box.base = remote
            box.baseRevision = revision
            persist()
            if box.dirty { try await push(tries: tries) }
        }
    }

    func adopt(_ remote: JSONValue, revision: Int, savedAt: String?) {
        box.state = remote
        box.revision = revision
        box.base = remote
        box.baseRevision = revision
        box.dirty = false
        if course == .python, let savedAt { box.savedAt = savedAt }
        persist()
    }

    // MARK: writing

    /// Sends this phone's changes. Does nothing when there are none.
    public func push(tries: Int = 0) async throws {
        guard box.dirty, let state = box.state else { return }
        if let blocked { throw APIError.unsafeToWrite(blocked) }
        // the site saves only on top of a version it remembers; otherwise it reads and merges first
        if course == .python, box.revision > 0, box.baseRevision != box.revision {
            try await pull()
            return
        }
        guard Safety.keepsSections(sending: state, reference: box.base) else {
            throw APIError.unsafeToWrite("Приложение чуть не потеряло часть записей и ничего не отправило.")
        }
        let edits = box.edits
        var body: [String: JSONValue] = ["state": state, "base_revision": .number(Double(box.revision))]
        if course == .python { body["saved_at"] = box.savedAt.map(JSONValue.string) ?? .null }
        let reply = try await api.send("PUT", course.path, json: .object(body))
        let answer = reply.body.isEmpty ? nil : try? JSONValue(parsing: reply.body)
        switch reply.status {
        case 200:
            guard let revision = answer?["revision"]?.int else { throw APIError.badAnswer("нет revision") }
            box.revision = revision
            box.base = state
            box.baseRevision = revision
            if box.edits == edits { box.dirty = false }
            persist()
        case 409 where tries < 3:
            let detail = answer?["detail"]
            let revision = detail?["revision"]?.int ?? 0
            if let remote = detail?["state"], !remote.isNull {
                guard Safety.knownVersion(remote) else {
                    blocked = "Записи в базе новее, чем знает приложение. Обнови приложение — до этого оно ничего не отправит."
                    throw APIError.unsafeToWrite(blocked!)
                }
                try await take(remote, revision: revision, savedAt: detail?["saved_at"]?.string, tries: tries + 1)
            } else {
                box.revision = revision
                box.baseRevision = revision
                persist()
                try await push(tries: tries + 1)
            }
        default:
            throw APIClient.error(status: reply.status, body: answer)
        }
    }

    /// Forgets this phone's copy (sign-out).
    public func reset() {
        box = SyncBox()
        blocked = nil
        persist()
    }
}
