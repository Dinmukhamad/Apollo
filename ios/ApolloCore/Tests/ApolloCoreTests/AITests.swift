import Foundation
import XCTest
@testable import ApolloCore

/// What the app sends to the AI mentor against what the site sends for the same records and material
/// (ios/tools/make_ai.mjs), and the records the app keeps from its answers, judged by the site's validate()
/// (ios/tools/check_dump.mjs, files lesson-*).
final class AITests: XCTestCase {
    static var file: JSONValue?

    static func data() throws -> (file: JSONValue, content: [Int: JSONValue], index: LessonsIndex, lessons: [String: JSONValue]) {
        let p = try ProgressTests.fixtures()
        if file == nil { file = try Fixture.json("ai_python.json") }
        return (file!, p.content, p.index, p.lessons)
    }

    func course(_ state: JSONValue) throws -> PythonCourse {
        let d = try Self.data()
        return PythonCourse(state: state, today: d.file["today"]!.string!, content: d.content, index: d.index)
    }

    func same(_ got: String, _ want: JSONValue?, _ name: String) {
        guard let want = want?.string else { return XCTFail("\(name): нет ожидаемого текста") }
        if got == want { return }
        let a = Array(got), b = Array(want)
        let k = zip(a, b).prefix { $0 == $1 }.count
        XCTFail("\(name) отличается с символа \(k): приложение «\(String(a[max(0, k - 40)..<min(a.count, k + 60)]))», сайт «\(String(b[max(0, k - 40)..<min(b.count, k + 60)]))»")
    }

    func testTextsForTheAIAreTheSite() throws {
        let d = try Self.data()
        let cases = try XCTUnwrap(d.file["cases"]?.array)
        var weeks = 0, days = 0
        for (c, k) in cases.enumerated() {
            let course = try course(k["state"]!)
            for (n, w) in k["weeks"]?.object ?? [:] {
                let n = Int(n)!, name = "case \(c) week \(n)"
                same(course.weekContext(n), w["plain"], "\(name) weekContext")
                same(course.weekContext(n, journal: true), w["journal"], "\(name) weekContext(journal)")
                same(course.weekContext(n, journal: true, upto: 2), w["upto2"], "\(name) weekContext(upto 2)")
                same(course.weekFacts(n), w["facts"], "\(name) weekFacts")
                same(course.examCovered(n), w["covered"], "\(name) examCovered")
                weeks += 1
            }
            for (id, x) in k["days"]?.object ?? [:] {
                let n = x["n"]!.int!, i = x["i"]!.int!, name = "case \(c) \(id)"
                same(course.dayFacts(n, i), x["facts"], "\(name) dayFacts")
                same(course.lessonFacts(n, i, lessons: d.lessons), x["lesson"], "\(name) lessonFacts")
                same(course.journalTask(n, i), x["task"], "\(name) journalTask")
                same(course.journalCode(n, i), x["code"], "\(name) journalCode")
                days += 1
            }
        }
        XCTAssertGreaterThan(weeks, 20)
        XCTAssertGreaterThan(days, 60)
    }

    func testExamIsKeptAsTheSiteKeepsIt() throws {
        let d = try Self.data()
        for (k, e) in (d.file["exams"]?.array ?? []).enumerated() {
            if let diff = firstDifference(PythonCourse.examClean(e["raw"]!), e["clean"]) { XCTFail("exam \(k): \(diff)") }
            // the site cleans its own result to the same thing
            if let diff = firstDifference(PythonCourse.examClean(e["clean"]!), e["clean"]) { XCTFail("exam \(k) twice: \(diff)") }
        }
    }

    func testBodiesRefuseAsTheSite() throws {
        let d = try Self.data()
        var c = try course(d.file["cases"]!.array![1]["state"]!)
        // weeks 1–6 are course lessons; the tasks of a day start in week 7
        let L = try XCTUnwrap(c.lessonData(7, 0))
        let t = try XCTUnwrap(PythonCourse.lessonTasks(L).first)
        c.state["tasks"]?[PythonCourse.taskId(7, 0, t)] = nil
        XCTAssertEqual(c.aiTaskBody(7, 0, t, current: "print(1)").refusal, "Сначала своя попытка: нажми «Отправить на проверку», затем проси отзыв ИИ.")
        c.setRecall(1, 0, "")
        XCTAssertEqual(c.aiWarmBody(1, 0).refusal, "Сначала запиши ответы на вопросы разминки.")
        XCTAssertEqual(c.aiJournalBody(1, 0, PythonCourse.Journal()).refusal, "Сначала запиши, что сделал и какой результат получил.")
        XCTAssertEqual(c.aiWeekBody(1, ["theory": "10"]).refusal, "Сначала впиши доказательства по критериям.")
        // a task tried once: the body names the attempts, the reference and the week
        _ = c.recordTaskRun(7, 0, t, code: "print(2)", allPassed: false)
        let b = try XCTUnwrap(c.aiTaskBody(7, 0, t, current: "  print(2)\n").body)
        XCTAssertEqual(b["answer"]?.string, "print(2)")
        XCTAssertEqual(b["week"]?.string, c.weekContext(7))
        XCTAssertTrue(["code", "answer", "project"].contains(b["kind"]!.string!))
        let w = try XCTUnwrap(c.aiWeekBody(1, ["theory": "18", "evidence": "задачи недели", "decision": "двигаться дальше"]).body)
        XCTAssertTrue(w["answer"]!.string!.hasPrefix("Теория/понимание: 18 из 20\n") || w["answer"]!.string!.contains(": 18 из 20"))
        XCTAssertEqual(w["tests"]?.string, c.weekFacts(1))
    }

    /// Everything the app keeps from the AI's answers, in one set of records the site must accept as it is.
    func testRecordsFromTheAIAreAcceptedBySite() throws {
        let d = try Self.data()
        var c = try course(d.file["cases"]!.array![1]["state"]!)
        let L = try XCTUnwrap(c.lessonData(7, 0)), tasks = PythonCourse.lessonTasks(L)
        let t = try XCTUnwrap(tasks.first { $0["id"] != .string("p") })
        // a verdict on a task, the warm-up, the interview, the journal, the week check and a course task
        c.recordAI(PythonCourse.taskId(7, 0, t), verdict: "частично", feedback: "Пустой ввод не учтён.", next: "Добавь тест.", answer: "print(1)")
        c.recordAI("w4d1:warm", verdict: "верно", feedback: "Да.", next: "", answer: "ответ")
        c.recordAI("w4d1:iv", verdict: "неверно", feedback: String(repeating: "очень длинно ", count: 400), next: "", answer: "ответ")
        c.recordAI("w4d1:log", verdict: "верно", feedback: "Журнал полный.", next: "Дальше.", answer: "x")
        c.recordAI("w4d5:week", verdict: "частично", feedback: "Мало доказательств.", next: "", answer: "x")
        c.recordAI(PythonCourse.courseAIKey("9-2", "t1"), verdict: "верно", feedback: "Хорошо.", next: "", answer: "x")
        c.recordAI("w4d1:warm", verdict: "отлично", feedback: "не тот вердикт", next: "", answer: "x")  // ignored
        XCTAssertEqual(c.aiReview("w4d1:warm")?.verdict, "верно")
        XCTAssertFalse(c.projectNeedsAI("w4d1:warm", code: " ответ\n"))
        XCTAssertTrue(c.projectNeedsAI("w4d1:warm", code: "другое"))
        // AI hints of a task, of the journal and of a course task
        c.recordTaskHint(7, 0, t, level: 1, text: "Подумай о границах.", code: "x = 1")
        c.recordTaskHint(7, 0, t, level: 2, text: "Цикл не доходит до конца.", code: "")
        XCTAssertEqual(c.aiHints(PythonCourse.taskId(7, 0, t)).count, 2)
        XCTAssertGreaterThanOrEqual(c.taskHintLevel(PythonCourse.taskId(7, 0, t)), 3)
        let hb = c.taskHintBody(7, 0, t, level: 3, code: "x = 1", output: "")
        XCTAssertEqual(hb["previous"]?.array?.count, 2)
        XCTAssertEqual(hb["place"]?.string, "task")
        c.saveJournalDraft(4, 0, PythonCourse.Journal())
        c.recordJournalHint(4, 0, level: 1, text: "С какой задачей трудно?")
        XCTAssertEqual(c.state["notes"]?["journal"]?["w4d1"]?["hint"]?.string, "H1")
        XCTAssertEqual(c.journalHintBody(4, 0, level: 2)["previous"]?.array?.count, 1)
        c.recordCourseHint("9-2", "t1", level: 1, text: "Посмотри на срез.")
        c.recordCourseHint("9-2", "t1", level: 2, text: "Шаг среза отрицательный.")
        XCTAssertEqual(c.courseAIHints("9-2", "t1"), ["Посмотри на срез.", "Шаг среза отрицательный."])
        // the journal of a day recorded by itself
        let auto = "w4d2"
        c.state["days"]?[auto] = .object(["date": .string(c.today), "minutes": .string("120"), "independence": .string(""), "hint": .string("H0"),
                                          "outcome": .string("Засчитано автоматически"), "evidence": .string(""), "tests": .string(""), "error": .string(""),
                                          "commit": .string(""), "docs": .string(""), "decision": .string("двигаться дальше"),
                                          "completed": .bool(true), "auto": .bool(true)])
        c.state["notes"]?["time"]?[auto] = .number(95)
        XCTAssertNotNil(c.nextAutoJournal(failed: []))
        XCTAssertNil(c.nextAutoJournal(failed: Set((c.state["days"]?.object ?? [:]).keys)))
        c.applyAutoJournal(auto, .object(["outcome": .string("Решил все задачи дня."), "evidence": .string("задачи сайта"), "tests": .string("все тесты"),
                                          "error": .string(""), "docs": .string(""), "independence": .number(3), "decision": .string("двигаться дальше")]))
        XCTAssertEqual(c.state["days"]?[auto]?["aj"], .bool(true))
        XCTAssertEqual(c.state["days"]?[auto]?["minutes"]?.string, "95")
        XCTAssertEqual(c.state["days"]?[auto]?["error"]?.string, "Серьёзных ошибок не было.")
        // the exam: made, answered, tests run, graded
        c.startExam(4, .object([
            "task": .object(["title": .string("Сумма чётных"), "text": .string("Выведи сумму чётных."), "solution": .string("print(1)")]),
            "bug": .object(["text": .string("Найди ошибку."), "code": .string("print(max(input().split()))"), "solution": .string("print(2)"), "note": .string("строки")]),
            "questions": .array([.string("Что такое map?"), .string("Почему '9' > '10'?"), .string("sum([])?")]),
            "answers": .array([.string("a"), .string("b"), .string("0")]),
        ]), taskTests: [.object(["in": .string("1 2"), "out": .string("2")]), .object(["in": .string("4"), "out": .string("4")])],
           bugTests: [.object(["in": .string("9 10"), "out": .string("10")])])
        XCTAssertEqual(c.examMissing(4), "Сначала реши задачу (часть 1).")
        c.examAnswer(4, "code", "print(sum(x for x in map(int, input().split()) if x % 2 == 0))")
        c.examAnswer(4, "why", "max сравнивал строки")
        XCTAssertEqual(c.examMissing(4), "Ответь на все три вопроса (часть 3).")
        for k in 0..<3 { c.examAnswer(4, "q\(k)", "ответ \(k)") }
        XCTAssertNil(c.examMissing(4))
        c.examResult(4, "task", passed: 2)
        c.examResult(4, "bug", passed: 1)
        let g = c.gradeBody(4, tp: 2, bp: 1)
        XCTAssertTrue(g["answer"]!.string!.hasPrefix("Код задачи (тесты: 2 из 2):\n"))
        XCTAssertTrue(g["exam"]!.string!.contains("Вопрос 3: sum([])?\nЭталон ответа: 0"))
        let world = String(Site.curriculum.week(4)!.phase)
        c.state["passed"]?[world] = .bool(true)
        c.applyGrade(4, .object(["theory": .number(15), "practice": .number(20), "independent": .number(18), "debug": .number(10), "explain": .number(9),
                                 "total": .number(72), "evidence": .string("Задача решена."), "decision": .string("частично повторить"),
                                 "next_step": .string("Повтори генераторы."), "feedback": .string("Неплохо.")]), tp: 2, bp: 1)
        XCTAssertEqual(c.state["scores"]?["4"]?["practice"]?.string, "20")
        XCTAssertEqual(c.state["passed"]?[world], .bool(false))
        XCTAssertEqual(c.exam(4)?["res"]?["graded"]?.string, c.today)
        XCTAssertEqual(c.rules.scoreTotal(c.state["scores"]?["4"]), 72)
        Fixture.dump("lesson-ai-records", c.state)
    }

    func testDraftFillsOnlyEmptyFields() throws {
        let d = try Self.data()
        let c = try course(d.file["cases"]!.array![1]["state"]!)
        var f = PythonCourse.Journal()
        f["outcome"] = "Своими словами."
        let data: JSONValue = .object(["outcome": .string("ИИ"), "evidence": .string("solution.py"), "tests": .string("тесты"), "error": .string(""),
                                       "docs": .string("docs"), "decision": .string("повторить тему"), "missing": .array([])])
        let filled = c.applyDraft(44, 0, &f, data)
        XCTAssertEqual(f["outcome"], "Своими словами.")
        XCTAssertEqual(f["evidence"], "solution.py")
        XCTAssertEqual(f["decision"], "повторить тему")
        XCTAssertEqual(filled, ["доказательство", "проверки", "документация", "следующее действие"])
    }

    func testCourseTaskTextIsPlain() {
        let s: JSONValue = .object(["html": .string("<p>Напишите программу, которая <b>читает</b> число&nbsp;n.</p><br><p>&laquo;Привет&raquo;</p>"),
                                    "tests": .array([.object(["in": .string("5"), "out": .string("10"), "shown": .bool(true)]),
                                                     .object(["in": .string(""), "out": .string("0"), "shown": .bool(true)])])])
        XCTAssertEqual(PythonCourse.courseTaskText(s),
                       "Напишите программу, которая читает число\u{a0}n.«Привет»\n\nПример 1. Ввод:\n5\nВывод:\n10\n\nПример 2. Ввод:\n(пусто)\nВывод:\n0")
    }

    func testTheAPIsOwnErrorsAreShownAndTheSleepingServerIsNot() {
        XCTAssertEqual(APIClient.error(status: 502, body: nil), .offline)
        XCTAssertEqual(APIClient.error(status: 503, body: .object(["detail": .object(["x": .number(1)])])), .offline)
        let e = APIClient.error(status: 502, body: .object(["detail": .string("Модель не успела закончить ответ. Попробуй ещё раз.")]))
        XCTAssertEqual(e.description, "Модель не успела закончить ответ. Попробуй ещё раз.")
        XCTAssertEqual(APIClient.error(status: 429, body: .object(["detail": .string("Лимит")])).status, 429)
    }
}
