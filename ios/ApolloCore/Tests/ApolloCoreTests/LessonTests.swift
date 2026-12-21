import Foundation
import XCTest
@testable import ApolloCore

/// The lesson rules of the app against the site's own answers (ios/tools/make_lessons.mjs) for the same records and
/// the same material, and every change the app writes judged by the site's validate() (ios/tools/check_dump.mjs).
final class LessonTests: XCTestCase {
    /// the repository's protected/ folder: the material of the weeks and the course lessons
    static func repoFile(_ path: String) throws -> Data {
        let here = URL(fileURLWithPath: #filePath)
        let root = here.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let url = root.appendingPathComponent("protected").appendingPathComponent(path)
        guard FileManager.default.fileExists(atPath: url.path) else { throw XCTSkip("нет \(path): тесты запускаются из репозитория") }
        return try Data(contentsOf: url)
    }

    static var cache: (file: JSONValue, content: [Int: JSONValue], index: LessonsIndex)?

    static func load() throws -> (file: JSONValue, content: [Int: JSONValue], index: LessonsIndex) {
        if let c = cache { return c }
        let file = try Fixture.json("lessons_python.json")
        var content: [Int: JSONValue] = [:]
        for w in file["weeks"]?.array ?? [] {
            let n = w.int!
            content[n] = try JSONValue(parsing: repoFile(String(format: "content/w%02d.json", n)))
        }
        let index = LessonsIndex(json: try JSONValue(parsing: repoFile("lessons/index.json")))
        cache = (file, content, index)
        return cache!
    }

    func course(_ state: JSONValue) throws -> PythonCourse {
        let (file, content, index) = try Self.load()
        return PythonCourse(state: state, today: file["today"]!.string!, content: content, index: index)
    }

    func testDaysMatchSite() throws {
        let (file, _, _) = try Self.load()
        let cases = try XCTUnwrap(file["cases"]?.array)
        XCTAssertGreaterThan(cases.count, 10)
        var checked = 0
        for (c, kase) in cases.enumerated() {
            let pc = try course(kase["state"]!)
            for d in kase["days"]!.array! {
                let n = d["n"]!.int!, i = d["i"]!.int!, name = "case \(c) w\(n)d\(i + 1)"
                let steps = pc.steps(n, i)
                let got = JSONValue.array(steps.map { .array([.string($0.key), .string($0.name), .string($0.kind.rawValue)]) })
                if let diff = firstDifference(got, d["steps"]) { XCTFail("\(name) steps: \(diff)"); continue }
                let states = JSONValue.array(steps.map { .string(pc.stepState(n, i, $0.key).rawValue) })
                if let diff = firstDifference(states, d["states"]) { XCTFail("\(name) states: \(diff)") }
                let p = pc.progress(n, i)
                let progress = JSONValue.object(["done": .number(Double(p.done)), "total": .number(Double(p.total)), "state": .string(p.state.rawValue)])
                if let diff = firstDifference(progress, d["progress"]) { XCTFail("\(name) progress: \(diff)") }
                let pt = pc.points(n, i)
                if let diff = firstDifference(.object(["got": .number(Double(pt.got)), "max": .number(Double(pt.max))]), d["points"]) { XCTFail("\(name) points: \(diff)") }
                XCTAssertEqual(pc.resume(n, i), d["resume"]!.int!, "\(name) resume")
                XCTAssertEqual(pc.gate(n, i), d["gate"]!.string!, "\(name) gate")
                let r = pc.results(n, i), e = d["results"]!
                var courseJSON: JSONValue = .null
                if let c = r.course {
                    courseJSON = .object(["solved": .number(Double(c.solved)), "total": .number(Double(c.total)), "t": .number(Double(c.t)),
                                      "q": .number(Double(c.q)), "tt": .number(Double(c.tt)), "qt": .number(Double(c.qt)), "hint": .string(c.hint)])
                }
                let results = JSONValue.object([
                    "q": r.quiz ?? .null, "core": .number(Double(r.core)), "coreTotal": r.coreTotal.map { .number(Double($0)) } ?? .null,
                    "extra": .number(Double(r.extra)), "extraTotal": r.extraTotal.map { .number(Double($0)) } ?? .null,
                    "lv": .array(r.lv.map { .array($0.map { .number(Double($0)) }) }), "project": r.project.map(JSONValue.bool) ?? .null,
                    "hint": .string(r.hint), "any": .bool(r.any), "course": courseJSON,
                ])
                if let diff = firstDifference(results, e) { XCTFail("\(name) results: \(diff)") }
                XCTAssertEqual(PythonCourse.tasksLine(r), d["tasksLine"]!.string!, "\(name) tasksLine")
                XCTAssertEqual(PythonCourse.allLevels(r), d["allLv"]!.bool!, "\(name) allLv")
                checked += 1
            }
        }
        XCTAssertGreaterThan(checked, 400)
    }

    func testAutoCompleteMatchesSite() throws {
        let (file, _, _) = try Self.load()
        var recorded = 0
        for (c, kase) in file["cases"]!.array!.enumerated() {
            var pc = try course(kase["state"]!)
            let r = pc.autoComplete()
            let want = kase["auto"]!["done"]!.array!.map { $0.string! }
            XCTAssertEqual(r.done.sorted(), want.sorted(), "case \(c): days recorded")
            for (id, rec) in kase["auto"]!["days"]!.object! {
                if let diff = firstDifference(pc.state["days"]?[id], rec) { XCTFail("case \(c) \(id): \(diff)") }
            }
            recorded += r.done.count
            if !r.done.isEmpty { Fixture.dump("lesson-auto-\(c)", pc.state) }
        }
        XCTAssertGreaterThan(recorded, 20)
    }

    // MARK: changes

    func testQuizAnswersAndRecord() throws {
        let (file, content, _) = try Self.load()
        var pc = try course(file["cases"]!.array![0]["state"]!)
        let L = try XCTUnwrap(pc.lessonData(7, 0)), quiz = L["quiz"]!.array!
        // a wrong answer first, then the right one: mark 2, and 1 for questions right at once
        for (k, x) in quiz.enumerated() {
            let t = x["t"]!.string!
            if k == 0 {
                XCTAssertEqual(pc.answerQuestion(7, 0, k, text: "явно не то", picked: [99]), .wrong)
            }
            let r: CheckResult
            switch t {
            case "out": r = pc.answerQuestion(7, 0, k, text: "  " + PythonCourse.plain(x["a"]!.array![0]) + "\n\n")
            case "one": r = pc.answerQuestion(7, 0, k, picked: [x["a"]!.int!])
            default: r = pc.answerQuestion(7, 0, k, picked: x["a"]!.array!.map { $0.int! }.reversed())
            }
            XCTAssertEqual(r, .right, "question \(k + 1) (\(t))")
        }
        let rec = try XCTUnwrap(pc.state["quiz"]?["w7d1"])
        XCTAssertEqual(rec["ver"], content[7]!["version"])
        XCTAssertEqual(rec["best"], .number(100))
        XCTAssertEqual(rec["qs"]?.array?.first, .number(2))
        XCTAssertEqual(rec["attempts"], .number(Double(quiz.count + 1)))
        XCTAssertEqual(pc.stepState(7, 0, "q1"), .done)
        if case .refused = pc.answerQuestion(7, 0, 1, text: "", picked: []) {} else { XCTFail("an empty answer is refused") }
        pc.settle()
        Fixture.dump("lesson-quiz", pc.state)
    }

    func testTasksHintsCodeProjectJournal() throws {
        let (file, _, _) = try Self.load()
        var pc = try course(file["cases"]!.array![0]["state"]!)
        let L = try XCTUnwrap(pc.lessonData(7, 1))
        let t = PythonCourse.orderedTasks(L)[0]
        // hints only after an own attempt, in order
        XCTAssertEqual(pc.openHint(7, 1, t, level: 1, code: "x"), .refused("Сначала своя попытка, затем следующий уровень подсказки."))
        pc.recordTaskRun(7, 1, t, code: "def f(): pass", allPassed: false)
        XCTAssertEqual(pc.stepState(7, 1, "t" + t["id"]!.string!), .part)
        XCTAssertEqual(pc.openHint(7, 1, t, level: 2, code: "x"), .refused("Сначала своя попытка, затем следующий уровень подсказки."))
        XCTAssertEqual(pc.openHint(7, 1, t, level: 1, code: "def f(): return 1"), .right)
        pc.recordTaskRun(7, 1, t, code: "def f(): return 2", allPassed: nil)
        pc.recordTaskRun(7, 1, t, code: "def f(): return 3", allPassed: true)
        let rec = try XCTUnwrap(pc.taskRecord(7, 1, t))
        XCTAssertEqual(rec["passed"], .bool(true))
        XCTAssertEqual(rec["attempts"], .number(3))
        XCTAssertEqual(rec["hint"], .string("H1"))
        XCTAssertEqual(rec["sd"], .string("2026-12-21"))
        XCTAssertEqual(rec["lvl"], t["level"])
        XCTAssertEqual(pc.stepState(7, 1, "t" + t["id"]!.string!), .done)
        // code typed in the editor, the warm-up, the interview, the project steps, opened steps
        pc.setCode(PythonCourse.taskId(7, 1, t), String(repeating: "й", count: 6000))
        XCTAssertEqual(pc.code(7, 1, t).utf16.count, 5000)
        pc.setRecall(7, 1, "ответ по памяти")
        XCTAssertEqual(pc.stepState(7, 1, "warm"), .done)
        pc.setRecall(7, 1, "")
        XCTAssertNil(pc.state["notes"]?["recall"]?["w7d2"])
        pc.setInterview(7, 1, "1. ответ")
        pc.setProjectStep(7, 1, 3, true)
        XCTAssertEqual(pc.state["notes"]?["steps"]?["w7d2"]?.array?.count ?? 0 >= 4, true)
        pc.markSeen(7, 1, "theory")
        pc.markSeen(7, 1, "nonsense")
        XCTAssertEqual(pc.stepState(7, 1, "theory"), .done)
        XCTAssertNil(pc.state["notes"]?["seen"]?["w7d2:nonsense"])
        XCTAssertEqual(pc.setPlan(2), .refused("Часы — целое число от \(Site.rules.plan.min) до \(Site.rules.plan.max)."))
        XCTAssertEqual(pc.setPlan(Site.rules.plan.min), .right)
        // the journal: a draft, then a record that is refused until it has evidence
        var form = pc.journal(7, 1).form
        XCTAssertEqual(form["date"], "2026-12-21")
        form["outcome"] = "Сделал половину задач"
        pc.saveJournalDraft(7, 1, form)
        XCTAssertEqual(pc.stepState(7, 1, "log"), .part)
        XCTAssertTrue(pc.journal(7, 1).draft)
        form.completed = true
        if case .refused = pc.saveJournal(7, 1, form) {} else { XCTFail("a completed day without evidence must be refused") }
        form["minutes"] = "2000"
        XCTAssertEqual(pc.saveJournal(7, 1, form), .refused("Минуты — целое число от 0 до 1440."))
        form["minutes"] = "180"; form["independence"] = "3"; form["hint"] = "H1"; form["evidence"] = "day72.py"; form["tests"] = "5 проверок"
        let gate = pc.gate(7, 1)
        if gate.isEmpty { XCTAssertEqual(pc.saveJournal(7, 1, form), .right) } else { XCTAssertEqual(pc.saveJournal(7, 1, form), .refused(gate)) }
        form.completed = false
        XCTAssertEqual(pc.saveJournal(7, 1, form), .right)
        XCTAssertNil(pc.state["notes"]?["journal"]?["w7d2"])
        XCTAssertEqual(pc.state["days"]?["w7d2"]?["outcome"], .string("Сделал половину задач"))
        pc.settle()
        Fixture.dump("lesson-tasks", pc.state)
    }

    func testCompletedDayWhenEverythingIsDone() throws {
        let (file, _, _) = try Self.load()
        // case 1 has every day done as the site asks: the site recorded them by itself; a fresh journal also counts
        let kase = file["cases"]!.array![1]
        var pc = try course(kase["state"]!)
        guard let open = (0..<5).first(where: { !JS.truthy(pc.state["days"]?["w8d\($0 + 1)"]?["completed"]) && pc.gate(8, $0).isEmpty }) else {
            throw XCTSkip("no open day with nothing left")
        }
        var form = pc.journal(8, open).form
        form["minutes"] = "200"; form["independence"] = "4"; form["hint"] = "H0"; form["outcome"] = "Все задачи решены и проверены."
        form["evidence"] = "tasks.py"; form["tests"] = "все тесты"; form.completed = true
        XCTAssertEqual(pc.saveJournal(8, open, form), .right)
        XCTAssertEqual(pc.stepState(8, open, "log"), .done)
        pc.settle()
        Fixture.dump("lesson-journal", pc.state)
    }

    func testCourseLessonAnswers() throws {
        let (file, _, _) = try Self.load()
        var pc = try course(file["cases"]!.array![0]["state"]!)
        var answered = 0
        for id in ["2-2", "4-1", "7-3", "9-2", "11-6", "13-2"] {
            let L = try JSONValue(parsing: Self.repoFile("lessons/\(id).json"))
            for s in L["steps"]!.array! {
                let type = s["type"]!.string!
                let answer: PythonCourse.CourseAnswer?
                switch type {
                case "choice": answer = .options(s["right"]!.array?.map { $0.int! } ?? [s["right"]!.int!])
                case "sorting": answer = .order(s["order"]!.array!.map { $0.int! })
                case "matching": answer = .pairs(s["match"]!.array!.map { $0.int })
                case "fill-blanks": answer = .blanks(s["blanks"]!.array!.map { PythonCourse.plain($0.array![0]) })
                case "table": answer = .table(s["cells"]!.array!.map { $0.array!.map { $0.int! } })
                case "input", "predict": answer = .text(PythonCourse.plain(s["answer"]!))
                case "html", "playground": pc.markCourseRead(id, s); answer = nil
                default: answer = nil
                }
                guard let answer else { continue }
                XCTAssertEqual(pc.answerCourse(id, s, answer), .right, "\(id) \(s["id"]!.string!) \(type)")
                answered += 1
            }
            let pts = pc.coursePoints(id, L["steps"]!.array!)
            let tasks = L["steps"]!.array!.filter { $0["type"] == .string("task") }.count
            XCTAssertEqual(pts.got + tasks, pts.max, "\(id): every question answered")
        }
        XCTAssertGreaterThan(answered, 40)
        // a wrong answer counts the try and keeps «not solved»
        let L = try JSONValue(parsing: Self.repoFile("lessons/2-3.json"))
        let q = try XCTUnwrap(L["steps"]!.array!.first { $0["type"] == .string("choice") })
        let wrong = (0..<q["options"]!.array!.count).first { !q["right"]!.array!.contains(.number(Double($0))) } ?? 0
        XCTAssertEqual(pc.answerCourse("2-3", q, .options([wrong])), .wrong)
        XCTAssertEqual(pc.courseRecord("2-3", q["id"]!.string!)["ok"], .bool(false))
        XCTAssertEqual(pc.courseRecord("2-3", q["id"]!.string!)["n"], .number(1))
        XCTAssertEqual(pc.answerCourse("2-3", q, .options([])), .refused("Выбери вариант."))
        // a task: the hint after a try, then the tests
        let task = try XCTUnwrap(L["steps"]!.array!.first { $0["type"] == .string("task") })
        let sid = task["id"]!.string!
        XCTAssertEqual(pc.courseHint("2-3", task), .refused("Сначала своя попытка."))
        pc.recordCourseRun("2-3", sid, code: "print(1)", allPassed: false)
        XCTAssertEqual(pc.courseHint("2-3", task), .right)
        pc.recordCourseRun("2-3", sid, code: "print(2)", allPassed: true)
        XCTAssertEqual(pc.courseRecord("2-3", sid)["d"], .string("2026-12-21"))
        // as lsHint: the next prepared hint, or straight to 4 when the task has none
        XCTAssertEqual(pc.courseRecord("2-3", sid)["h"], .number((task["hints"]?.array ?? []).isEmpty ? 4 : 1))
        pc.settle()
        Fixture.dump("lesson-course", pc.state)
    }

    func testAnswerTasks() {
        let exact: JSONValue = .object(["mode": .string("exact"), "answer": .string("1\n2\n")])
        XCTAssertTrue(PythonCourse.answerOk(" 1 \n\n2", exact))
        XCTAssertFalse(PythonCourse.answerOk("1", exact))
        let numbers: JSONValue = .object(["mode": .string("numbers"), "answer": .string("0.5 2\n10")])
        XCTAssertTrue(PythonCourse.answerOk("0,5  2.0000001\n10", numbers))
        XCTAssertFalse(PythonCourse.answerOk("0.6 2\n10", numbers))
        let keys: JSONValue = .object(["mode": .string("keywords"), "answer": .array([.array([.string("TypeError")]), .array([.string("ZeroDivision"), .string("деление")])])])
        XCTAssertTrue(PythonCourse.answerOk("typeerror: bad\nZeroDivisionError", keys))
        XCTAssertFalse(PythonCourse.answerOk("ValueError\nZeroDivisionError", keys))
        XCTAssertEqual(PythonCourse.normOut(" a \r\n b \n\n"), "a\nb")
    }

    // MARK: text of the lessons

    func testCourseHTMLKeepsTheText() throws {
        let index = try JSONValue(parsing: Self.repoFile("lessons/index.json"))
        var steps = 0, images = 0
        func letters(_ s: String) -> String { String(s.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }.map(Character.init)) }
        for sec in index["sections"]!.array! {
            for l in sec["lessons"]!.array! {
                guard let id = l["ready"]?.string else { continue }
                let L = try JSONValue(parsing: Self.repoFile("lessons/\(id).json"))
                for s in L["steps"]!.array! {
                    guard let html = s["html"]?.string else { continue }
                    let blocks = RichText.html(html)
                    // every letter and digit of the step is in the parts the app draws, in the same order
                    // tags only: "x < 45" in the text stays text, as in a browser
                    let stripped = RichText.entities(html.replacingOccurrences(of: #"<[a-zA-Z/!][^>]*>"#, with: " ", options: .regularExpression))
                    let alts = html.matches(#"alt=\"[^\"]*\""#)
                    var want = letters(stripped)
                    for a in alts { want += letters(RichText.entities(String(a.dropFirst(5).dropLast()))) }
                    let got = letters(RichText.plain(blocks))
                    XCTAssertEqual(got.count, want.count, "\(id) \(s["id"]!.string!): text lost")
                    images += Self.count(blocks) { if case .image = $0 { return true }; return false }
                    steps += 1
                }
            }
        }
        XCTAssertGreaterThan(steps, 600)
        XCTAssertGreaterThan(images, 200)
    }

    static func count(_ blocks: [RichBlock], _ match: (RichBlock) -> Bool) -> Int {
        blocks.reduce(0) { n, b in
            var inner = 0
            switch b {
            case .list(_, let items): inner = items.reduce(0) { $0 + count($1, match) }
            case .table(_, let rows): inner = rows.reduce(0) { $0 + $1.reduce(0) { $0 + count($1, match) } }
            case .details(_, let b), .quote(let b): inner = count(b, match)
            default: break
            }
            return n + inner + (match(b) ? 1 : 0)
        }
    }

    func testHTMLShapes() {
        let b = RichText.html("<h3>Заголовок</h3>\n<p>Текст <strong>жирный</strong> и <code>x = 1</code>.<br>\nВторая строка</p><pre><code>for i in range(3):\n    print(i)\n</code></pre><ul><li>один</li><li>два &lt;3&gt;</li></ul><details><summary>Тесты</summary><table><tr><th>Вход</th><th>Выход</th></tr><tr><td><pre><code>1\n2</code></pre></td><td>3</td></tr></table></details><p><img src=\"https://x/y.png\" alt=\"схема\"></p>")
        XCTAssertEqual(b.count, 6)
        XCTAssertEqual(b[0], .heading(3, [Inline("Заголовок")]))
        XCTAssertEqual(b[1], .paragraph([Inline("Текст "), Inline("жирный", bold: true), Inline(" и "), Inline("x = 1", code: true), Inline(".\nВторая строка")]))
        XCTAssertEqual(b[2], .code("for i in range(3):\n    print(i)"))
        XCTAssertEqual(b[3], .list(ordered: false, items: [[.paragraph([Inline("один")])], [.paragraph([Inline("два <3>")])]]))
        guard case .details(let s, let inner) = b[4], case .table(true, let rows) = inner.first else { return XCTFail("details with a table") }
        XCTAssertEqual(s, [Inline("Тесты")])
        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(rows[1][0], [.code("1\n2")])
        XCTAssertEqual(b[5], .image("https://x/y.png", alt: "схема"))
        XCTAssertEqual(RichText.markdown("Пиши `print(\"**\")` и **важно**"), [Inline("Пиши "), Inline("print(\"**\")", code: true), Inline(" и "), Inline("важно", bold: true)])
    }

    func testHighlight() {
        let src = "def f(x):  # комментарий\n    return len('a') + 10"
        let kinds = Highlight.tokens(src).map { ((src as NSString).substring(with: $0.range), $0.kind) }
        XCTAssertEqual(kinds.map(\.0), ["def", "# комментарий", "return", "len", "'a'", "10"])
        XCTAssertEqual(kinds.map(\.1), [.keyword, .comment, .keyword, .builtin, .string, .number])
    }

    // MARK: material from the server

    func testContentKeepsCopyAndAsksWithETag() async throws {
        let server = ContentServer()
        let api = APIClient(baseURL: URL(string: "http://local.test")!, transport: server, token: "t")
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("apollo-content-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = ContentStore(api: api, folder: folder)
        let a = try await store.json("content/w07.json")
        XCTAssertEqual(a["week"], .number(7))
        _ = try await store.json("content/w07.json")
        XCTAssertEqual(server.asked, 1, "asked once in a session")
        // a new session asks with the ETag and keeps the copy on 304
        let again = ContentStore(api: api, folder: folder)
        let b = try await again.json("content/w07.json")
        XCTAssertEqual(a, b)
        XCTAssertEqual(server.lastTag, "\"v1\"")
        XCTAssertEqual(server.notModified, 1)
        // without the network the copy on the phone still opens
        server.offline = true
        let offline = ContentStore(api: api, folder: folder)
        let c = try await offline.json("content/w07.json")
        XCTAssertEqual(a, c)
        do { _ = try await offline.json("content/w08.json"); XCTFail("nothing to show without the network") } catch APIError.offline {}
    }
}

final class ContentServer: Transport, @unchecked Sendable {
    private let lock = NSLock()
    var asked = 0, notModified = 0
    var lastTag: String?
    var offline = false

    func send(_ request: HTTPExchange) async throws -> HTTPReply { try handle(request) }

    func handle(_ request: HTTPExchange) throws -> HTTPReply {
        lock.lock(); defer { lock.unlock() }
        if offline { throw URLError(.notConnectedToInternet) }
        asked += 1
        lastTag = request.headers["If-None-Match"]
        if lastTag == "\"v1\"" { notModified += 1; return HTTPReply(status: 304, headers: ["etag": "\"v1\""]) }
        let n = Int(request.url.lastPathComponent.dropFirst().prefix(2)) ?? 0
        return HTTPReply(status: 200, headers: ["etag": "\"v1\""], body: JSONValue.object(["week": .number(Double(n)), "days": .array([])]).data())
    }
}

extension String {
    func matches(_ pattern: String) -> [String] {
        guard let r = try? NSRegularExpression(pattern: pattern) else { return [] }
        let ns = self as NSString
        return r.matches(in: self, range: NSRange(location: 0, length: ns.length)).map { ns.substring(with: $0.range) }
    }
}
