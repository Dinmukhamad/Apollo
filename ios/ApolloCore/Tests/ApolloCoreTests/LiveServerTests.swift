import XCTest
@testable import ApolloCore

/// The same round trips against a real copy of the API (server/main.py with PostgreSQL) on this machine — never the
/// production server. Runs only when APOLLO_TEST_API is set, e.g. http://127.0.0.1:8000; the account is new each run,
/// registered with the local server's own invite code (APOLLO_TEST_INVITE).
final class LiveServerTests: XCTestCase {
    var base: URL!
    var invite = ""

    override func setUpWithError() throws {
        let env = ProcessInfo.processInfo.environment
        guard let s = env["APOLLO_TEST_API"], let url = URL(string: s) else { throw XCTSkip("APOLLO_TEST_API не задан: проверка с локальным сервером пропущена") }
        guard !s.contains("onrender.com") else { throw XCTSkip("тесты не ходят на настоящий сервер") }
        base = url
        invite = env["APOLLO_TEST_INVITE"] ?? ""
    }

    func newAccount() async throws -> APIClient {
        let api = APIClient(baseURL: base)
        let login = "ci" + String(UUID().uuidString.prefix(8)).lowercased()
        let s = try await api.register(login: login, password: "test-password-" + UUID().uuidString, invite: invite)
        XCTAssertNotNil(s.recovery)
        api.token = s.token
        return api
    }

    /// another device (the site) saves records as they are
    func siteSaves(_ api: APIClient, _ course: Course, _ state: JSONValue, base: Int) async throws -> Int {
        var body: [String: JSONValue] = ["state": state, "base_revision": .number(Double(base))]
        if course == .python { body["saved_at"] = .string("2026-12-21T08:00:00.000Z") }
        let v = try await api.call("PUT", course.path, json: .object(body))
        return try XCTUnwrap(v["revision"]?.int)
    }

    func testRecordsComeBackUnchangedFromARealServer() async throws {
        let api = try await newAccount()
        for (fixture, course) in [("python_full.json", Course.python), ("english_full.json", .english)] {
            let original = try Fixture.json(fixture)
            _ = try await siteSaves(api, course, original, base: 0)
            let sync = Syncer(course: course, api: api, storage: MemorySyncStorage())
            try await sync.pull()
            let read = await sync.state
            if let d = firstDifference(read, original) { XCTFail("\(fixture) прочитано не так: \(d)") }
            await sync.markChanged()
            try await sync.push()
            let back = try await api.call("GET", course.path)
            XCTAssertEqual(back["revision"]?.int, 2)
            if let d = firstDifference(back["state"], original) { XCTFail("\(fixture) после записи: \(d)") }
            Fixture.dump("roundtrip-\(course.rawValue)-live", .object(["input": original, "output": back["state"]!]))
        }
    }

    func testConflictOnARealServer() async throws {
        let api = try await newAccount()
        let original = try Fixture.json("python_full.json")
        _ = try await siteSaves(api, .python, original, base: 0)
        let sync = Syncer(course: .python, api: api, storage: MemorySyncStorage())
        try await sync.pull()
        var other = original
        other["notes"]?["roadmap"]?["pip"] = .bool(true)
        _ = try await siteSaves(api, .python, other, base: 1)
        await sync.edit { $0["notes"]?["roadmap"]?["decorators"] = .bool(true) }
        try await sync.push()
        let back = try await api.call("GET", "/api/state")
        XCTAssertEqual(back["revision"]?.int, 3)
        XCTAssertEqual(back["state"]?["notes"]?["roadmap"]?["pip"], JSONValue.bool(true))
        XCTAssertEqual(back["state"]?["notes"]?["roadmap"]?["decorators"], JSONValue.bool(true))
        XCTAssertEqual(back["state"]?["futureSection"], original["futureSection"])
    }

    func testAccountAndSettings() async throws {
        let api = try await newAccount()
        let me = try await api.me()
        XCTAssertTrue(me.login.hasPrefix("ci"))
        let prefs = try await api.setPrefs(["theme": .string("dark")])
        XCTAssertEqual(prefs["theme"], JSONValue.string("dark"))
        let again = try await api.prefs()
        XCTAssertEqual(again["theme"], JSONValue.string("dark"))
        do { _ = try await api.setPrefs(["unknown": JSONValue.bool(true)]); XCTFail("неизвестная настройка") } catch APIError.server(let status, _, _) { XCTAssertEqual(status, 422) }
        try await api.logout()
        do { _ = try await api.me(); XCTFail("сессия должна закончиться") } catch APIError.unauthorized {}
    }

    func testWrongPasswordIsReported() async throws {
        let api = APIClient(baseURL: base)
        do { _ = try await api.login(login: "nobody-here", password: "wrong-password-1"); XCTFail() }
        catch APIError.unauthorized(let m) { XCTAssertEqual(m, "Неверный логин или пароль.") }
    }

    /// focus blocks: the app's copy and the site's copy of the same block meet on the server, as two tabs of the site
    func testFocusBlocksOnARealServer() async throws {
        let api = try await newAccount()
        let today = StudyDate.today(), t0 = (Date().timeIntervalSince1970 * 1000).rounded() - 20 * 60_000
        var app = FocusEngine(course: "py")
        _ = app.start(now: t0, today: today)
        // ten minutes in the app, checked every 20 seconds as the app checks every second
        for k in 1...30 { _ = app.tick(now: t0 + Double(k) * 20_000, today: today, present: true) }
        XCTAssertEqual(app.days[today]?.first?.r, "run")
        let sent = app.days
        let answer = try await api.putFocus(sent.mapValues { .array($0.map(\.json)) })
        _ = app.pushed(sent, answer: answer, today: today)
        XCTAssertTrue(app.dirty.isEmpty)
        // the site finished the same block meanwhile
        var site = try XCTUnwrap(app.days[today]?.first)
        site.r = "done"; site.f = 1500; site.t = t0 + 1_500_000
        site.c = ["en": 300]
        _ = try await api.putFocus([today: .array([site.json])])
        let days = try await api.focusDays()
        XCTAssertTrue(app.merge(days))
        let b = try XCTUnwrap(app.days[today]?.first)
        XCTAssertEqual(b.r, "done")
        XCTAssertEqual(b.f, 1500)
        XCTAssertEqual(b.c?["en"], 300)
        XCTAssertNotNil(b.c?["py"])
    }
}
