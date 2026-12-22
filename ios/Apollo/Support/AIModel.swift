import ApolloCore
import Foundation
import Observation

/// The AI mentor in the app: «Проверить ИИ», the hints H1–H4, the journal by the AI, the week exam and the tutor chat.
/// Requests go to the site's own API (/api/ai/*, /api/tutor); what comes back is recorded as the site records it
/// (ApolloCore/AI.swift). The AI needs the network: without it the buttons say so and nothing is recorded.
extension AppModel {
    struct AIFailure: Error, CustomStringConvertible { let description: String }

    /// the AI is on for a signed-in account (the demo shows saved answers only)
    var aiOn: Bool { phase == .signedIn && !demo }

    /// aiPost(): one request; a sleeping server is shown as waking, the server's own words are kept
    func aiPost(_ path: String, _ body: [String: JSONValue]) async throws -> JSONValue {
        guard aiOn else { throw AIFailure(description: demo ? "В демо нет связи с ИИ-наставником." : "Нужно войти.") }
        do {
            let v = try await withWaking { try await self.api.ai(path, body) }
            if let note = AIToday(v["today"])?.note { showToast(note) }
            return v
        } catch APIError.unauthorized {
            sessionEnded()
            throw AIFailure(description: "Нужно войти.")
        } catch APIError.offline {
            throw AIFailure(description: "Нет связи с сервером или он не ответил за 2 минуты. Бесплатный сервер просыпается до минуты — попробуй ещё раз.")
        } catch {
            throw AIFailure(description: String(describing: error))
        }
    }

    /// aiCheck(key): the work goes to the mentor; its verdict is kept with the records. nil — done, else why not.
    @discardableResult
    func aiCheck(_ key: String, _ body: AIBody, project: Bool = false) async -> String? {
        guard var b = body.body else { return body.refusal }
        if b["week"] == nil, let n = PythonCourse.week(ofKey: key) { b["week"] = .string(pythonCourse.weekContext(n)) }
        aiBusy.insert(key)
        defer { aiBusy.remove(key) }
        do {
            let d = try await aiPost("/api/ai/check", b)
            let verdict = JS.text(d["verdict"]), f = JS.text(d["feedback"]), s = JS.text(d["next_step"]), answer = b["answer"]?.string ?? ""
            editPython { $0.recordAI(key, verdict: verdict, feedback: f, next: s, answer: answer) }
            if project { showToast(verdict == "верно" ? "ИИ принял шаг проекта." : "ИИ вернул шаг проекта на доработку — смотри отзыв.") }
            return nil
        } catch {
            return String(describing: error)
        }
    }

    /// the project step goes to the AI by itself once its tests pass (unless this very code was checked)
    func projectPassed(_ n: Int, _ i: Int, _ t: JSONValue, code: String) {
        let id = PythonCourse.taskId(n, i, t)
        guard aiOn, t["id"] == .string("p"), pythonCourse.projectNeedsAI(id, code: code) else { return }
        let body = pythonCourse.aiTaskBody(n, i, t, current: code)
        Task { if let why = await aiCheck(id, body, project: true) { aiMessages[id] = why } }
    }

    // MARK: the journal by the AI

    /// aiJournals(): the AI writes the journal of every day recorded by itself, one at a time
    func aiJournals() {
        guard aiOn, !journalBusy else { return }
        let c = pythonCourse
        guard let key = c.nextAutoJournal(failed: journalFailed), let n = PythonCourse.week(ofKey: key),
              let i = PythonCourse.dayIndex(ofKey: key) else { return }
        journalBusy = true
        let body = c.journalDraftBody(n, i, lessons: courseLessons)
        Task {
            defer { journalBusy = false }
            do {
                let d = try await aiPost("/api/ai/journal", body)
                editPython { $0.applyAutoJournal(key, d) }
                showToast("ИИ записал журнал занятия \(n).\(i + 1).")
                aiJournals()
            } catch {
                journalFailed.insert(key)
                aiJournals()
            }
        }
    }

    // MARK: the week exam

    /// examMake(n): the AI makes the exam; its references run here in Python for the expected outputs; inputs where a
    /// reference fails are dropped, and an exam whose buggy code passes every test is made again (twice at most)
    func examMake(_ n: Int) async {
        guard !examBusy else { return }
        examBusy = true
        defer { examBusy = false }
        do {
            for k in 0..<2 {
                examSay[n] = k > 0 ? "Экзамен вышел неудачным — ИИ составляет новый…" : "ИИ-наставник составляет экзамен… до минуты."
                let d = try await aiPost("/api/ai/exam", pythonCourse.examBody(n))
                examSay[n] = "Проверяю эталоны: запускаю их на всех входах…"
                let task = try await examOutputs(JS.text(d["task"]?["solution"]), d["task"]?["tests"]?.array ?? [])
                let bug = try await examOutputs(JS.text(d["bug"]?["solution"]), d["bug"]?["tests"]?.array ?? [])
                if task.count < 4 || bug.count < 2 { continue }
                if let r = try? await runner.run(PyJobs.examTest(code: JS.text(d["bug"]?["code"]), tests: bug), limit: 8000),
                   !r.timeout, r.fatal == nil, r.results.allSatisfy(\.ok) { continue }
                editPython { $0.startExam(n, d, taskTests: task, bugTests: bug) }
                examSay[n] = nil
                return
            }
            examSay[n] = "Не получилось составить экзамен с рабочими тестами. Попробуй ещё раз."
        } catch {
            examSay[n] = String(describing: error)
        }
    }

    private func examOutputs(_ code: String, _ inputs: [JSONValue]) async throws -> [JSONValue] {
        var out: [JSONValue] = []
        for inp in inputs {
            guard let s = inp.string else { continue }
            let r: PyResult
            do { r = try await runner.run(PyJobs.examRun(code: code, stdin: s), limit: PyJobs.examRunLimit) }
            catch { throw AIFailure(description: "Python не загрузился: \(error.localizedDescription)") }
            if let o = PyJobs.examOutput(r) { out.append(.object(["in": .string(s), "out": .string(o)])) }
        }
        return out
    }

    /// examRun(n, part): the part's tests; the number passed is kept with the exam
    @discardableResult
    func examRun(_ n: Int, _ part: String) async -> (passed: Int, note: String)? {
        guard let ex = pythonCourse.exam(n) else { return nil }
        let code = JS.text(ex["ans"]?[part == "task" ? "code" : "fix"]), tests = ex[part]?["tests"]?.array ?? []
        guard !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return (0, "Сначала напиши код.") }
        let r: PyResult
        do { r = try await runner.run(PyJobs.examTest(code: code, tests: tests), limit: PyJobs.examLimit(tests.count)) }
        catch { return nil }
        let passed = r.timeout || r.fatal != nil ? 0 : r.passed
        editPython { $0.examResult(n, part, passed: passed) }
        return (passed, "тесты: \(passed) из \(tests.count)\(r.timeout ? " — время вышло" : r.fatal.map { " — " + $0 } ?? "")")
    }

    /// examGrade(n): the tests run, the AI grades the exam, the grade becomes the week check
    func examGrade(_ n: Int) async {
        guard !examBusy else { return }
        if let why = pythonCourse.examMissing(n) { examSay[n] = why; return }
        examBusy = true
        defer { examBusy = false }
        examSay[n] = "Прогоняю тесты…"
        let tp = await examRun(n, "task")?.passed ?? 0, bp = await examRun(n, "bug")?.passed ?? 0
        examSay[n] = "ИИ-наставник проверяет экзамен… до минуты."
        do {
            let g = try await aiPost("/api/ai/grade", pythonCourse.gradeBody(n, tp: tp, bp: bp))
            editPython { $0.applyGrade(n, g, tp: tp, bp: bp) }
            examSay[n] = nil
            showToast("Экзамен недели \(n): \(JSONValue.format(JS.number(g["total"])))/100 — \(JS.text(g["decision"])).")
        } catch {
            examSay[n] = String(describing: error)
        }
    }
}

extension PythonCourse {
    static func week(ofKey key: String) -> Int? {
        guard let m = key.range(of: #"^w(\d+)d"#, options: .regularExpression) else { return nil }
        return Int(key[m].dropFirst().dropLast())
    }
    static func dayIndex(ofKey key: String) -> Int? {
        guard let m = key.range(of: #"^w\d+d[1-5]"#, options: .regularExpression), let d = Int(String(key[m].last!)) else { return nil }
        return d - 1
    }
}

/// The tutor chat in the circle's window (public/tutor.js): one conversation per account, for both courses, kept by the
/// server. It sees where the learner is (AppModel.tutorContext); it explains and does not give a task's solution.
@MainActor
@Observable
final class TutorModel {
    enum Phase { case idle, loading, ready, error }
    private(set) var messages: [TutorMessage] = []
    private(set) var phase: Phase = .idle
    private(set) var sending: (text: String, place: String)?
    private(set) var failed: (text: String, context: TutorContext, error: String)?
    var info: String?
    private(set) var loadError = ""
    @ObservationIgnored private var loadedAt = Date.distantPast
    @ObservationIgnored private var run = 0
    @ObservationIgnored weak var model: AppModel?

    /// another account (or none): the chat starts empty
    func reset() { run += 1; messages = []; phase = .idle; sending = nil; failed = nil; info = nil; loadedAt = .distantPast }

    /// the window opens: the conversation is read again after a minute (it may have changed on another device)
    func open() {
        guard let model, model.aiOn, sending == nil else { return }
        if phase == .idle || phase == .error || Date().timeIntervalSince(loadedAt) > 60 { Task { await load() } }
    }

    func load() async {
        guard let model, phase != .loading else { return }
        let mine = run
        phase = .loading
        do {
            let list = try await model.withWaking { try await model.api.tutorMessages() }
            guard mine == run else { return }
            messages = list; phase = .ready; loadedAt = Date()
        } catch {
            guard mine == run else { return }
            phase = messages.isEmpty ? .error : .ready
            loadError = Self.text(error)
        }
    }

    func send(_ raw: String, again: TutorContext? = nil) async {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let model, !text.isEmpty, sending == nil, model.aiOn else { return }
        let c = again ?? model.tutorContext()
        let mine = run
        sending = (text, c.place); failed = nil; info = nil
        do {
            let r = try await model.withWaking { try await model.api.askTutor(text, c) }
            guard mine == run else { return }
            sending = nil
            messages += r.messages; loadedAt = Date()
            if let t = r.today, t.limit - t.used <= 10 {
                info = t.used >= t.limit ? "Лимит запросов к ИИ на сегодня исчерпан (\(t.limit)). Он обновится в 00:00 UTC."
                    : "Сегодня осталось \(t.limit - t.used) из \(t.limit) запросов к ИИ."
            }
        } catch APIError.unauthorized {
            sending = nil
            model.sessionEnded()
        } catch {
            guard mine == run else { return }
            sending = nil
            failed = (text, c, Self.text(error))
        }
    }

    func retry() async { guard let f = failed else { return }; failed = nil; await send(f.text, again: f.context) }
    func edit() -> String? { let t = failed?.text; failed = nil; return t }

    func clear() async {
        guard let model else { return }
        let mine = run
        do {
            try await model.withWaking { try await model.api.clearTutor() }
            guard mine == run else { return }
            messages = []; failed = nil; info = nil
        } catch { info = "Не получилось очистить: \(Self.text(error))." }
    }

    static func text(_ e: Error) -> String {
        if let a = e as? APIError, a == .offline { return "нет связи с сервером" }
        return String(describing: e).replacingOccurrences(of: #"\.$"#, with: "", options: .regularExpression)
    }

    #if DEBUG
    /// simulator screenshots: a short conversation
    func demo() {
        let at = "2026-12-22T09:00:00+00:00"
        messages = [
            TutorMessage(.object(["id": .number(1), "role": .string("user"), "text": .string("Почему a[::-1] разворачивает список?"),
                                  "place": .string("Занятие 7.2 «Срезы и копии» · Задача 2"), "at": .string(at)]))!,
            TutorMessage(.object(["id": .number(2), "role": .string("assistant"), "place": .string("Занятие 7.2 «Срезы и копии» · Задача 2"), "at": .string(at),
                                  "text": .string("У среза три части: **начало**, **конец** и **шаг**. Шаг `-1` значит «идти с конца к началу», а пустые начало и конец — «весь список».\n\n```python\na = [1, 2, 3]\nprint(a[::-1])  # [3, 2, 1]\n```\n\nПопробуй сам: что выведет `a[::2]`?")]))!,
        ]
        phase = .ready
    }
    #endif
}
