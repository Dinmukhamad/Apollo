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

    /// The AI part of the API with the app's own bodies. The local server's AI is a stand-in (ios/tools/fake_anthropic.py,
    /// set by APOLLO_TEST_AI=1 in CI): the server's code, limits and tables are real, the model's answers are fixed.
    func testAIMentorOnARealServer() async throws {
        guard ProcessInfo.processInfo.environment["APOLLO_TEST_AI"] == "1" else { throw XCTSkip("ИИ на локальном сервере не настроен") }
        let api = try await newAccount()
        let d = try AITests.data()
        var c = PythonCourse(state: d.file["cases"]!.array![1]["state"]!, today: StudyDate.today(), content: d.content, index: d.index)
        let L = try XCTUnwrap(c.lessonData(4, 0)), t = try XCTUnwrap(PythonCourse.lessonTasks(L).first)
        _ = c.recordTaskRun(4, 0, t, code: "print(1)", allPassed: false)
        // «Проверить ИИ»: a verdict that the records keep
        let body = try XCTUnwrap(c.aiTaskBody(4, 0, t, current: "print(1)").body)
        let r = try await api.ai("/api/ai/check", body)
        XCTAssertTrue(PythonCourse.aiVerdicts.contains(r["verdict"]?.string ?? ""))
        let today = try XCTUnwrap(AIToday(r["today"]))
        XCTAssertGreaterThan(today.limit, 0)
        c.recordAI(PythonCourse.taskId(4, 0, t), verdict: r["verdict"]!.string!, feedback: JS.text(r["feedback"]), next: JS.text(r["next_step"]), answer: body["answer"]!.string!)
        XCTAssertNotNil(c.aiReview(PythonCourse.taskId(4, 0, t)))
        for b in [c.aiWarmBody(4, 0), c.aiInterviewBody(4, 0)] { if let b = b.body { _ = try await api.ai("/api/ai/check", b) } }
        // a hint: the mentor first asks, the answer to its question brings the hint
        var hb = c.taskHintBody(4, 0, t, level: 1, code: "print(1)", output: "")
        hb["ask"] = .string("не понимаю условие"); hb["dialog"] = .array([])
        let q = try await api.ai("/api/ai/hint", hb)
        XCTAssertEqual(q["questions"]?.array?.count, 1)
        XCTAssertEqual(q["hint"]?.string, "")
        hb["dialog"] = .array([.object(["who": .string("ai"), "text": q["questions"]!.array![0]]), .object(["who": .string("me"), "text": .string("второй тест")])])
        let h = try await api.ai("/api/ai/hint", hb)
        let text = try XCTUnwrap(h["hint"]?.string)
        XCTAssertFalse(text.isEmpty)
        c.recordTaskHint(4, 0, t, level: 1, text: text, code: "print(1)")
        _ = try await api.ai("/api/ai/hint", c.journalHintBody(4, 0, level: 1))
        // the journal: a draft and the journal written whole
        let draft = try await api.ai("/api/ai/draft", c.journalDraftBody(4, 0, lessons: d.lessons, notes: "", checks: true))
        var f = PythonCourse.Journal()
        XCTAssertFalse(c.applyDraft(4, 0, &f, draft).isEmpty)
        let j = try await api.ai("/api/ai/journal", c.journalDraftBody(4, 0, lessons: d.lessons))
        XCTAssertNotNil(j["independence"]?.number)
        // the week exam: made, graded, written as the week check
        let ex = try await api.ai("/api/ai/exam", c.examBody(4))
        XCTAssertGreaterThanOrEqual(ex["task"]?["tests"]?.array?.count ?? 0, 4)
        let tests = (ex["task"]?["tests"]?.array ?? []).map { JSONValue.object(["in": $0, "out": .string("0")]) }
        c.startExam(4, ex, taskTests: tests, bugTests: [.object(["in": .string("9 10"), "out": .string("10")])])
        c.examAnswer(4, "code", "print(0)"); c.examAnswer(4, "why", "строки"); for k in 0..<3 { c.examAnswer(4, "q\(k)", "ответ") }
        XCTAssertNil(c.examMissing(4))
        let g = try await api.ai("/api/ai/grade", c.gradeBody(4, tp: 3, bp: 1))
        c.applyGrade(4, g, tp: 3, bp: 1)
        XCTAssertEqual(c.rules.scoreTotal(c.state["scores"]?["4"]), JS.number(g["total"]))
        Fixture.dump("lesson-ai-live", c.state)
        // the prompt and the tutor chat
        let prompt = try await api.mentorPrompt()
        XCTAssertGreaterThan(prompt.count, 200)
        let ask = try await api.askTutor("Что такое срез?", TutorContext(place: "Занятие 4.1", kind: "step", page: "Срезы", work: "a[::-1]"))
        XCTAssertEqual(ask.messages.map(\.role), ["user", "assistant"])
        XCTAssertEqual(ask.messages.first?.place, "Занятие 4.1")
        let chat = try await api.tutorMessages()
        XCTAssertEqual(chat.count, 2)
        try await api.clearTutor()
        let empty = try await api.tutorMessages()
        XCTAssertTrue(empty.isEmpty)
    }

    /// The English course through the server's own code: the materials from /api/content, a check by Claude and a
    /// conversation (the AI is the CI stand-in), the result kept as the site keeps it, saved and read back unchanged.
    func testEnglishOnARealServer() async throws {
        guard ProcessInfo.processInfo.environment["APOLLO_TEST_AI"] == "1" else { throw XCTSkip("ИИ на локальном сервере не настроен") }
        let api = try await newAccount()
        let store = ContentStore(api: api, folder: FileManager.default.temporaryDirectory.appendingPathComponent("en-" + UUID().uuidString))
        let list = EnMonth.list(try await store.json("english/months.json"))
        XCTAssertEqual(list.first?.file, "m01")
        let months = [EnMonth(n: list[0].n, json: try await store.json("english/\(list[0].file).json"))]
        var c = EnglishCourse(state: nil, months: months)
        let now = Date().timeIntervalSince1970 * 1000
        let t = months[0].days[0].tasks.first { $0.type == "speak" }!, key = EnglishCourse.key(1, t)
        c.setDraft(key, "My name is Dinmukhamad. I am work in sales and I live in Almaty.", now: now)
        let answer = c.answer(1, t)
        let r = try await api.englishCheck(month: 1, taskId: t.id, answer: answer)
        XCTAssertEqual(r["task_id"]?.string, t.id)
        XCTAssertEqual(r["passed"]?.bool, true)
        XCTAssertEqual(r["xp"]?.number, Double(t.xp))
        let done = try XCTUnwrap(c.record(key, answer: answer, data: r, now: now))
        XCTAssertEqual(done.xp, t.xp)
        XCTAssertEqual(c.errors.count, 1)
        XCTAssertNil(c.rec(key)["result"]?["model"])
        // an empty answer: the server's own words
        do { _ = try await api.englishCheck(month: 1, taskId: t.id, answer: "...") ; XCTFail("пустой ответ принят") }
        catch let e as APIError { XCTAssertTrue("\(e)".contains("Ответ пустой"), "\(e)") }
        // a conversation
        let chat = months[0].days.flatMap(\.tasks).first { $0.chat != nil }!, ck = EnglishCourse.key(1, chat)
        let reply = try await api.englishTalk(c.talkBody(ck, chat, text: "Hi! I am Dinmukhamad."))
        XCTAssertFalse(JS.text(reply["reply"]).isEmpty)
        c.recordTalk(ck, mine: "Hi! I am Dinmukhamad.", reply: reply, now: now)
        XCTAssertEqual(c.log(ck).count, 2)
        // saved and read back
        let v = try await api.call("PUT", Course.english.path, json: .object(["state": c.state, "base_revision": .number(0)]))
        XCTAssertEqual(v["revision"]?.int, 1)
        let back = try await api.call("GET", Course.english.path)
        XCTAssertNil(firstDifference(back["state"], c.state))
        Fixture.dump("encourse-live", c.state)
    }

    /// The library through the server's own code: a book of three parts sent in parts and read back by its signed link
    /// with Range, the place of reading kept by its time, the title changed, the book removed.
    func testLibraryOnARealServer() async throws {
        let api = try await newAccount()
        let size = Library.chunk * 2 + 12345
        var bytes = Data(count: size)
        for i in 0..<size { bytes[i] = UInt8((i * 31 + 7) % 251) }
        let made = try await api.libraryCreate(kind: "book", title: "Тест", author: "", course: "english",
                                               files: [("test.txt", "text/plain", size, 0)])
        let file = try XCTUnwrap(made.item.files.first)
        XCTAssertEqual(file.chunks, 3)
        let missing0 = try await api.libraryMissing(file.id)
        XCTAssertEqual(missing0, [0, 1, 2])
        for n in [2, 0] { _ = try await api.libraryPutChunk(file.id, n, bytes.subdata(in: Library.chunkRange(size, n, chunk: made.chunk))) }
        let missing1 = try await api.libraryMissing(file.id)
        XCTAssertEqual(missing1, [1])
        let last = try await api.libraryPutChunk(file.id, 1, bytes.subdata(in: Library.chunkRange(size, 1, chunk: made.chunk)))
        XCTAssertTrue(last.complete)
        let link = try await api.libraryLink(file.id)
        let part = try await api.send("GET", link.url.absoluteString, headers: ["Range": "bytes=\(Library.chunk - 10)-\(Library.chunk + 9)"])
        XCTAssertEqual(part.status, 206)
        XCTAssertEqual(part.body, bytes.subdata(in: (Library.chunk - 10)..<(Library.chunk + 10)))
        // the place of reading: a newer place wins, an older one gets the newer back
        let now = Date().timeIntervalSince1970 * 1000
        let s1 = Library.patched(.emptyObject, ["ch": .number(2), "f": .number(0.25), "chs": .number(5), "pct": .number(0.45)], at: now)
        let r1 = try await api.librarySaveState(made.item.id, s1)
        XCTAssertTrue(r1.saved)
        let r2 = try await api.librarySaveState(made.item.id, Library.patched(.emptyObject, ["ch": .number(0)], at: now - 1000))
        XCTAssertFalse(r2.saved)
        XCTAssertEqual(r2.state["ch"]?.number, 2)
        let list = try await api.library()
        let it = try XCTUnwrap(list.items.first { $0.id == made.item.id })
        XCTAssertEqual(Library.whereText(it), "глава 3 из 5")
        XCTAssertEqual(Library.progress(it), 0.45, accuracy: 1e-9)
        XCTAssertEqual(it.course, "english")
        let edited = try await api.libraryEdit(it.id, title: "Тест 2", course: "")
        XCTAssertEqual(edited.title, "Тест 2")
        XCTAssertNil(edited.course)
        _ = try await api.libraryDelete(it.id)
        let after = try await api.library()
        XCTAssertFalse(after.items.contains { $0.id == it.id })
    }
}
