import Foundation
import XCTest
@testable import ApolloCore

enum Fixture {
    static func url(_ name: String) throws -> URL {
        guard let dir = Bundle.module.url(forResource: "Fixtures", withExtension: nil) else {
            throw XCTSkip("no Fixtures folder in the test bundle")
        }
        return dir.appendingPathComponent(name)
    }

    static func data(_ name: String) throws -> Data { try Data(contentsOf: url(name)) }
    static func json(_ name: String) throws -> JSONValue { try JSONValue(parsing: data(name)) }

    /// ApolloCore tests write what the app produced here when APOLLO_DUMP_DIR is set; ios/tools/check_dump.mjs
    /// then lets the site's own code judge it.
    static func dump(_ name: String, _ value: JSONValue) {
        guard let dir = ProcessInfo.processInfo.environment["APOLLO_DUMP_DIR"], !dir.isEmpty else { return }
        let folder = URL(fileURLWithPath: dir, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? value.data().write(to: folder.appendingPathComponent(name + ".json"))
    }
}

/// Text that tells where two JSON values first differ (for failure messages).
func firstDifference(_ a: JSONValue?, _ b: JSONValue?, path: String = "$") -> String? {
    if a == b { return nil }
    if let x = a?.object, let y = b?.object {
        for key in Set(x.keys).union(y.keys).sorted() {
            if let d = firstDifference(x[key], y[key], path: path + "." + key) { return d }
        }
    }
    if let x = a?.array, let y = b?.array, x.count == y.count {
        for i in x.indices { if let d = firstDifference(x[i], y[i], path: "\(path)[\(i)]") { return d } }
    }
    return "\(path): \(a?.serialized().prefix(200) ?? "нет") ≠ \(b?.serialized().prefix(200) ?? "нет")"
}

/// The records API of server/main.py and server/english.py, in memory: revisions, 409 with the database version,
/// the shape check of check_state(), and notes kept when an old site version sends records without them.
/// The stored JSON is kept as text with keys in sorted order, as PostgreSQL jsonb reorders keys.
final class FakeServer: Transport, @unchecked Sendable {
    struct Row { var text: String; var revision: Int; var savedAt: String?; var updatedAt: String }
    private let lock = NSLock()
    var rows: [String: Row] = [:]     // "/api/state", "/api/en/state"
    var prefs: [String: JSONValue] = [:]
    var requests: [(method: String, path: String)] = []
    var token = "pbq_test"
    var offline = false
    private var clock = 0

    func state(_ path: String) -> JSONValue? {
        lock.lock(); defer { lock.unlock() }
        return rows[path].flatMap { try? JSONValue(parsing: $0.text) }
    }

    func revision(_ path: String) -> Int { lock.lock(); defer { lock.unlock() }; return rows[path]?.revision ?? 0 }

    /// another device saves (as the site does): a new revision with these records
    func otherDeviceSaves(_ path: String, _ state: JSONValue, savedAt: String = "2026-12-21T10:00:00.000Z") {
        lock.lock(); defer { lock.unlock() }
        let rev = (rows[path]?.revision ?? 0) + 1
        rows[path] = Row(text: state.serialized(), revision: rev, savedAt: savedAt, updatedAt: stamp())
    }

    private func stamp() -> String { clock += 1; return "2026-12-21T12:00:\(String(clock % 60).leftPadded(to: 2)).000000+00:00" }

    func reply(_ status: Int, _ v: JSONValue) -> HTTPReply { HTTPReply(status: status, headers: ["content-type": "application/json"], body: v.data()) }

    func snapshot(_ path: String) -> JSONValue {
        guard let r = rows[path] else {
            return .object(["state": .null, "revision": .number(0), "saved_at": .null, "updated_at": .null])
        }
        var o: [String: JSONValue] = ["state": try! JSONValue(parsing: r.text), "revision": .number(Double(r.revision)), "updated_at": .string(r.updatedAt)]
        if path == "/api/state" { o["saved_at"] = r.savedAt.map(JSONValue.string) ?? .null }
        return .object(o)
    }

    func send(_ request: HTTPExchange) async throws -> HTTPReply { try handle(request) }

    func handle(_ request: HTTPExchange) throws -> HTTPReply {
        lock.lock(); defer { lock.unlock() }
        let path = request.url.path
        requests.append((request.method, path))
        if offline { throw URLError(.notConnectedToInternet) }
        if path.hasPrefix("/api/"), !path.hasPrefix("/api/auth/login"), request.headers["Authorization"] != "Bearer " + token {
            return reply(401, .object(["detail": .string("Нужно войти.")]))
        }
        let body = request.body.flatMap { try? JSONValue(parsing: $0) }
        switch (request.method, path) {
        case ("GET", "/api/state"), ("GET", "/api/en/state"):
            return reply(200, snapshot(path))
        case ("PUT", "/api/state"), ("PUT", "/api/en/state"):
            guard let body, var state = body["state"], state.object != nil, let base = body["base_revision"]?.int, base >= 0 else {
                return reply(422, .object(["detail": .string("bad body")]))
            }
            if path == "/api/state" {
                var problems: [String] = []
                if state["version"] != .number(1) { problems.append("version должен быть 1") }
                if state["start"]?.string == nil { problems.append("нет даты старта") }
                for k in ["days", "reviews", "scores", "gates", "passed"] where state[k]?.object == nil { problems.append("\(k) должен быть объектом") }
                if state["pauses"]?.array == nil { problems.append("pauses должен быть списком") }
                if let n = state["notes"], n.object == nil { problems.append("notes должен быть объектом") }
                if !problems.isEmpty { return reply(422, .object(["detail": .string("Неверный формат записей: " + problems.joined(separator: "; ") + ".")])) }
            } else if state["version"] != .number(1) {
                return reply(422, .object(["detail": .string("Неверный формат записей курса английского.")]))
            }
            let current = rows[path]?.revision ?? 0
            if base != current {
                var detail = snapshot(path).object!
                detail["message"] = .string("В базе уже есть более новая версия.")
                return reply(409, .object(["detail": .object(detail)]))
            }
            if path == "/api/state", state["notes"] == nil, let old = rows[path], let oldNotes = (try? JSONValue(parsing: old.text))?["notes"] {
                state["notes"] = oldNotes
            }
            let saved = path == "/api/state" ? body["saved_at"]?.string : nil
            rows[path] = Row(text: state.serialized(), revision: current + 1, savedAt: saved, updatedAt: stamp())
            var answer: [String: JSONValue] = ["revision": .number(Double(current + 1))]
            if path == "/api/state" { answer["updated_at"] = .string(rows[path]!.updatedAt) }
            return reply(200, .object(answer))
        case ("GET", "/api/prefs"):
            return reply(200, .object(["prefs": .object(prefs)]))
        case ("PUT", "/api/prefs"):
            for (k, v) in body?["prefs"]?.object ?? [:] { prefs[k] = v }
            return reply(200, .object(["prefs": .object(prefs)]))
        default:
            return reply(404, .object(["detail": .string("Not Found")]))
        }
    }
}
