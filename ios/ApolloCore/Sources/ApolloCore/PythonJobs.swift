import Foundation

/// What the app gives the site's Python runner (the harness run_job in Pyodide), built exactly as checkTask(),
/// runTask(), lsCheck() and lsRun() of index.html build it: the same job in the same Pyodide gives the same verdict.
public enum PyJobs {
    static func bool(_ v: JSONValue?) -> JSONValue { .bool(JS.truthy(v)) }
    static func orNull(_ v: JSONValue?) -> JSONValue { JS.truthy(v) ? v! : .null }

    static func object(_ pairs: [(String, JSONValue?)]) -> JSONValue {
        var o: [String: JSONValue] = [:]
        // a key whose value is undefined in JavaScript does not go into the JSON
        for (k, v) in pairs { if let v { o[k] = v } }
        return .object(o)
    }

    /// «Отправить на проверку» of a task of the weeks
    public static func test(_ t: JSONValue, code: String) -> JSONValue {
        let tests = t["tests"]?.array ?? []
        if t["kind"] == .string("sql") {
            return object([("mode", .string("test")), ("kind", .string("sql")), ("code", .string(code)), ("check", orNull(t["check"])),
                           ("probes", orNull(t["probes"])), ("tolerate", bool(t["tolerate"])), ("ordered", bool(t["ordered"])),
                           ("cols", bool(t["cols"])), ("tests", .array(tests.map { object([("db", $0["db"]), ("out", $0["out"])]) }))])
        }
        let io = t["kind"] == .string("io")
        return object([("mode", .string("test")), ("kind", t["kind"]), ("fn", t["fn"]), ("num", bool(t["num"])), ("code", .string(code)),
                       ("tests", .array(tests.map { x in
                           io ? object([("in", x["in"]), ("out", x["out"])])
                              : object([("args", x["args"]), ("out", x["out"]), ("raises", orNull(x["raises"])), ("files", bool(x["files"]))])
                       }))])
    }

    /// «Запустить» of a task of the weeks, with the learner's own input
    public static func run(_ t: JSONValue, code: String, stdin: String) -> JSONValue {
        if t["kind"] == .string("sql") {
            return object([("mode", .string("run")), ("kind", .string("sql")), ("code", .string(code)), ("db", t["tests"]?.array?.first?["db"]),
                           ("check", orNull(t["check"])), ("probes", orNull(t["probes"])), ("tolerate", bool(t["tolerate"]))])
        }
        return object([("mode", .string("run")), ("code", .string(code)), ("stdin", .string(stdin))])
    }

    /// «Отправить на проверку» of a task of a course lesson
    public static func courseTest(_ s: JSONValue, code: String) -> JSONValue {
        object([("mode", .string("test")), ("kind", .string("io")), ("num", bool(s["num"])), ("code", .string(code)),
                ("tests", .array((s["tests"]?.array ?? []).map { object([("in", $0["in"]), ("out", $0["out"])]) }))])
    }

    /// «Запустить» of a task of a course lesson
    public static func courseRun(code: String, stdin: String) -> JSONValue {
        object([("mode", .string("run")), ("code", .string(code)), ("stdin", .string(stdin))])
    }

    /// how long the site waits, in milliseconds
    public static func testLimit(_ t: JSONValue) -> Int { t["kind"] == .string("sql") ? 20000 : 8000 }
    public static func runLimit(_ t: JSONValue) -> Int { t["kind"] == .string("sql") ? 20000 : 6000 }
    public static func courseLimit(_ s: JSONValue) -> Int { max(8000, (s["tests"]?.array?.count ?? 0) * 800) }
    public static let courseRunLimit = 6000
}

/// What the runner answered.
public struct PyResult: Equatable, Sendable {
    public struct Test: Equatable, Sendable {
        public let ok: Bool
        public let got: String
        public let err: String?
    }

    public var timeout = false
    /// the runner could not start the code (Python did not load, a package did not load, Python restarted)
    public var fatal: String?
    /// «Запустить»: the output and the error
    public var out: String?
    public var err: String?
    /// «Отправить на проверку»: one per test
    public var results: [Test] = []

    public init(json: JSONValue) {
        timeout = JS.truthy(json["timeout"])
        fatal = json["fatal"]?.string
        out = json["out"]?.string
        err = json["err"].flatMap { $0.isNull ? nil : PythonCourse.plain($0) }
        results = (json["results"]?.array ?? []).map {
            Test(ok: JS.truthy($0["ok"]), got: JS.text($0["got"]), err: $0["err"].flatMap { $0.isNull ? nil : PythonCourse.plain($0) })
        }
    }

    public init(fatal: String) { self.fatal = fatal }

    /// nil — the run stopped (time out, Python failed); otherwise whether every test passed
    public var allPassed: Bool? {
        if timeout || fatal != nil { return nil }
        // as the site: every result ok (passed === results.length)
        return results.allSatisfy(\.ok)
    }

    public var passed: Int { results.filter(\.ok).count }
    public var firstFailed: Int? { results.firstIndex { !$0.ok } }
}
