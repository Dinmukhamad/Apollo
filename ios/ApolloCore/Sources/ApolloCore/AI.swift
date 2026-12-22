import Foundation

// The AI mentor of the site (server/ai_check.py, server/tutor.py): what the app sends and what it records.
// Every text sent is built by the site's own functions, ported one to one (weekContext, dayFacts, weekFacts, lessonFacts,
// examCovered, journalTask, aiPayload, the HC_SRC bodies of the hints), and every answer is recorded the way the site
// records it (notes.ai, notes.hints, the course hints, the auto journal, the exam and its grade), so the site reads it as its own.

/// How many AI requests are left today (the server's shared daily limit).
public struct AIToday: Equatable, Sendable {
    public let used: Int
    public let limit: Int
    public var left: Int { max(0, limit - used) }

    public init?(_ v: JSONValue?) {
        guard let v, let u = v["used"]?.number, let l = v["limit"]?.number else { return nil }
        used = Int(u); limit = Int(l)
    }

    /// the site's toast when ten or fewer are left
    public var note: String? { limit - used <= 10 ? "ИИ-запросов на сегодня осталось: \(left)." : nil }
}

/// One reply of the tutor chat.
public struct TutorMessage: Identifiable, Equatable, Sendable {
    public let id: Int
    public let role: String
    public let text: String
    public let place: String
    public let at: String?
    public var mine: Bool { role == "user" }

    public init?(_ v: JSONValue) {
        guard let id = v["id"]?.number, let role = v["role"]?.string, let text = v["text"]?.string else { return nil }
        self.id = Int(id); self.role = role; self.text = text
        place = v["place"]?.string ?? ""
        at = v["at"]?.string
    }
}

/// Where the learner is, for the tutor (StepFocus context of the site): course, place, kind, page text, own work.
public struct TutorContext: Equatable, Sendable {
    public var course: String
    public var place: String
    public var kind: String
    public var page: String
    public var work: String
    public var lang: String
    public init(course: String = "py", place: String = "", kind: String = "page", page: String = "", work: String = "", lang: String = "ru") {
        self.course = course; self.place = place; self.kind = kind; self.page = page; self.work = work; self.lang = lang
    }

    /// the quick questions of an empty chat (CHIPS of public/tutor.js)
    public var chips: [(label: String, ask: String)] {
        switch (course == "en", kind == "step") {
        case (false, true): return [("Объясни этот шаг", "Объясни, о чём этот шаг и что здесь нужно понять."),
                                    ("Где у меня ошибка?", "Посмотри мой ответ: где ошибка и почему?"),
                                    ("Пример попроще", "Покажи пример попроще на эту тему.")]
        case (false, false): return [("С чего начать?", "С чего мне начать сегодня?"),
                                     ("Объясни тему", "Объясни тему, которую я сейчас прохожу, простыми словами."),
                                     ("Как не застревать?", "Что делать, когда застрял на задаче?")]
        case (true, true): return [("Объясни правило", "Объясни правило из этой части урока."),
                                   ("Ещё примеры", "Дай ещё примеры на эту тему с переводом."),
                                   ("Где у меня ошибка?", "Посмотри мой ответ: где ошибка и почему?")]
        case (true, false): return [("С чего начать?", "С чего мне начать сегодня?"),
                                    ("Объясни тему недели", "Объясни тему этой недели простыми словами."),
                                    ("Как запоминать слова?", "Как лучше запоминать новые слова?")]
        }
    }
}

extension APIClient {
    /// aiPost(): the site waits two minutes for the AI
    public static let aiTimeout: TimeInterval = 120

    /// One request to the AI part of the API. Errors keep the server's own words.
    public func ai(_ path: String, _ body: [String: JSONValue]) async throws -> JSONValue {
        try await call("POST", path, json: .object(body), timeout: Self.aiTimeout)
    }

    /// GET /api/ai/prompt: the mentor's prompt, shown on «Правила»
    public func mentorPrompt() async throws -> String { try await call("GET", "/api/ai/prompt")["prompt"]?.string ?? "" }

    public func tutorMessages() async throws -> [TutorMessage] {
        (try await call("GET", "/api/tutor")["messages"]?.array ?? []).compactMap(TutorMessage.init)
    }

    /// POST /api/tutor: the question with where the learner is; the answer comes with the question as saved
    public func askTutor(_ text: String, _ c: TutorContext) async throws -> (messages: [TutorMessage], today: AIToday?) {
        let body: [String: JSONValue] = [
            "text": .string(text), "course": .string(c.course == "en" ? "en" : "py"), "place": .string(c.place.jsPrefix(400)),
            "page": .string(c.page.jsPrefix(8000)), "work": .string(c.work.jsPrefix(8000)), "lang": .string(c.lang == "en" ? "en" : "ru"),
        ]
        let v = try await call("POST", "/api/tutor", json: .object(body), timeout: Self.aiTimeout)
        guard let list = v["messages"]?.array else { throw APIError.badAnswer("нет переписки") }
        return (list.compactMap(TutorMessage.init), AIToday(v["today"]))
    }

    public func clearTutor() async throws { _ = try await call("DELETE", "/api/tutor") }
}

/// A verdict of the AI on one piece of work (notes.ai of the records).
public struct AIReview: Equatable, Sendable {
    public let verdict: String
    public let feedback: String
    public let next: String
    public let date: String
    public let hash: String
    public init?(_ v: JSONValue?) {
        guard let v, let verdict = v["v"]?.string else { return nil }
        self.verdict = verdict
        feedback = JS.text(v["f"]); next = JS.text(v["s"]); date = JS.text(v["d"]); hash = JS.text(v["a"])
    }
    public var right: Bool { verdict == "верно" }
}

/// What to send: a body, or why not yet (the site's own words).
public enum AIBody: Sendable {
    case send([String: JSONValue])
    case refused(String)

    public var body: [String: JSONValue]? { if case .send(let b) = self { return b }; return nil }
    public var refusal: String? { if case .refused(let m) = self { return m }; return nil }
}

extension String {
    /// cut(v, max) of the site: trimmed, and «…» after max UTF-16 units
    func cut(_ max: Int) -> String {
        let v = trimmingCharacters(in: .whitespacesAndNewlines)
        return v.utf16.count > max ? v.jsPrefix(max) + "…" : v
    }

    /// s.slice(-n) of JavaScript
    func jsSuffix(_ n: Int) -> String {
        let u = Array(utf16)
        return u.count <= n ? self : String(decoding: u[(u.count - n)...], as: UTF16.self)
    }
}

extension PythonCourse {
    public static let aiVerdicts = ["верно", "частично", "неверно"]

    // MARK: what the site knows, in words

    func plannedWeek(_ n: Int) -> JSONValue? { plan.weekJSON(n) }
    static func strings(_ v: JSONValue?) -> [String] { (v?.array ?? []).map(plain) }

    /// sorted keys of the records with this prefix (Object.entries of the site, in the order the records keep)
    func entries(_ v: JSONValue?, prefix: String) -> [(String, JSONValue)] {
        (v?.sortedPairs ?? []).filter { $0.0.hasPrefix(prefix) }
    }

    /// weekContext(n, withJournal, uptoDay): the week's goal, what to show, every lesson and its state
    public func weekContext(_ n: Int, journal: Bool = false, upto: Int = 5) -> String {
        guard let w = plannedWeek(n) else { return "" }
        let days = Self.list(w["days"]).enumerated().map { i, d -> String in
            let l = day(Self.dkey(n, i)).flatMap { JS.truthy($0) ? $0 : nil }
            let st = JS.truthy(l?["completed"]) ? "выполнено" : l != nil ? "в работе" : "не начато"
            var s = "\(i + 1)) \(JS.text(d["title"])) — \(Self.strings(d["learn"]).joined(separator: "; ")) [\(st)]"
            if journal && i < upto, let l, JS.truthy(l["outcome"]) {
                s += "\n   Журнал: \(Self.plain(l["outcome"]!).cut(300))"
                if JS.truthy(l["error"]) { s += " | Ошибка: \(Self.plain(l["error"]!).cut(200))" }
            }
            return s
        }
        return (["Неделя \(n) из 44: \(JS.text(w["title"]))", "Цель недели: \(JS.text(w["goal"]))",
                 "Показать к концу недели: \(JS.text(w["artifact"]))", "Проект недели: \(JS.text(w["project"]))", "Занятия недели:"] + days)
            .joined(separator: "\n")
    }

    static func num(_ v: JSONValue?) -> String {
        guard let v else { return "undefined" }
        return v.isNull ? "null" : plain(v)
    }

    /// dayFacts(n, i): the lesson's tasks, test and state, for the journal check
    public func dayFacts(_ n: Int, _ i: Int) -> String {
        let id = Self.dkey(n, i), tasks = entries(state["tasks"], prefix: id + "t")
        let q = state["quiz"]?[id].flatMap { JS.truthy($0) ? $0 : nil }, l = day(id)
        let help = tasks.isEmpty ? "" : " (помощь: \(tasks.map { Self.num($0.1["hint"]) }.joined(separator: ", ")))"
        return ["Задач с автопроверкой решено: \(tasks.filter { JS.truthy($0.1["passed"]) }.count) из \(tasks.count) начатых\(help).",
                q.map { "Тест занятия: лучший результат \(Self.num($0["best"]))%, с первой попытки \(Self.num($0["first"]))%." } ?? "Тест занятия не пройден.",
                JS.truthy(l?["completed"]) ? "Занятие уже отмечено выполненным." : "Занятие ещё не отмечено выполненным."].joined(separator: "\n")
    }

    /// weekFacts(n): what the week shows, for the week check and the exam grade
    public func weekFacts(_ n: Int) -> String {
        let done = rules.completeCount(n)
        let logs = (0..<5).compactMap { day(Self.dkey(n, $0)) }.filter { JS.truthy($0["completed"]) }
        let ind = logs.filter { $0["independence"] != .string("") }.map { JS.number($0["independence"]) }
        let tasks = (state["tasks"]?.sortedPairs ?? []).filter {
            $0.0.range(of: "^w\(n)d[1-5]t", options: .regularExpression) != nil
        }
        var out = ["Выполнено занятий: \(done) из 5."]
        if ind.isEmpty { out.append("Самостоятельность в журнале не записана.") } else {
            let avg = ind.reduce(0, +) / Double(ind.count)
            out.append("Самостоятельность по журналу: \(ind.map(JSONValue.format).joined(separator: ", ")) (средняя \(Self.toFixed1(avg))).")
        }
        let passed = tasks.filter { JS.truthy($0.1["passed"]) }
        out.append("Задач с автопроверкой решено: \(passed.count) из \(tasks.count) начатых, без подсказок — \(passed.filter { $0.1["hint"] == .string("H0") }.count).")
        for i in 0..<5 {
            if let q = state["quiz"]?[Self.dkey(n, i)], JS.truthy(q) { out.append("Тест дня \(i + 1): лучший \(Self.num(q["best"]))%.") }
        }
        return out.joined(separator: "\n")
    }

    static func toFixed1(_ x: Double) -> String {
        guard x.isFinite else { return x.isNaN ? "NaN" : x > 0 ? "Infinity" : "-Infinity" }
        let r = (x * 10).rounded(.toNearestOrAwayFromZero) / 10
        return String(format: "%.1f", r)
    }

    /// examCovered(n): what the course has covered by this week (the last 6000 characters)
    public func examCovered(_ n: Int) -> String {
        (1...max(1, min(n, 44))).compactMap { k -> String? in
            guard let w = plannedWeek(k) else { return nil }
            if k >= n - 6 {
                let days = Self.list(w["days"]).map { Self.strings($0["learn"]).joined(separator: ", ") }.joined(separator: "; ")
                return "Неделя \(k): \(JS.text(w["title"])) — \(days)"
            }
            return "Неделя \(k): \(JS.text(w["title"]))"
        }.joined(separator: "\n").jsSuffix(6000)
    }

    /// lessonFacts(n, i, L): everything the site knows about one lesson — tasks with their code, the test, project steps,
    /// the warm-up and interview answers, the AI reviews; `lessons` are the course lessons loaded (RL.lessons)
    public func lessonFacts(_ n: Int, _ i: Int, lessons: [String: JSONValue]) -> String {
        let id = Self.dkey(n, i)
        guard let L = lessonData(n, i) else { return "Материал занятия не загружен." }
        var out: [String] = []
        for numV in Self.list(L["stepik"]) {
            let num = Self.plain(numV), lid = LessonsIndex.id(num), c = courseStats([lid]), X = index?.meta[lid], Lx = lessons[lid]
            out.append("Урок курса \(num)\(X.map { " «\($0.title)»" } ?? ""): задачи \(c.t) из \(X.map { String($0.tasks) } ?? "?"), вопросы \(c.q) из \(X.map { String($0.questions) } ?? "?"), без подсказок \(c.h0), максимальная подсказка \(c.hint).")
            let hard = entries(notes["st"], prefix: lid + ":t")
                .filter { JS.number($0.1["n"]) > 1 || JS.truthy($0.1["h"]) }
                .stableSorted { a, b in Self.zero(b.1["n"]) - Self.zero(a.1["n"]) < 0 }
                .prefix(4)
            for (k, v) in hard {
                let sid = k.split(separator: ":", omittingEmptySubsequences: false).dropFirst().first.map(String.init) ?? ""
                let st = Self.list(Lx?["steps"]).first { JS.text($0["id"]) == sid }
                let title = JS.text(st?["title"]).isEmpty ? k : JS.text(st?["title"])
                var s = "  Задача «\(title)»: \(JS.truthy(v["ok"]) ? "решена" : "не решена"), попыток \(Self.num(v["n"]))"
                if JS.truthy(v["h"]) { s += ", подсказка H\(Self.num(v["h"]))" }
                s += "."
                if JS.truthy(v["code"]) { s += "\n  Код:\n\(JS.text(v["code"]).cut(600))" }
                out.append(s)
            }
        }
        for (k, t) in Self.lessonTasks(L).enumerated() {
            let tid = Self.taskId(n, i, t), r = task(tid)
            let code = note("code", tid).map(Self.plainOrEmpty) ?? r?["code"].map(Self.plainOrEmpty) ?? ""
            var name = "\(t["id"] == .string("p") ? "Задача проекта" : "Задача \(k + 1)") «\(JS.text(t["title"]))»"
            if JS.truthy(t["level"]) { name += " (уровень \(Self.num(t["level"])))" }
            guard JS.truthy(r?["attempts"]), let r else { out.append("\(name): не начата."); continue }
            let a = JS.number(r["attempts"])
            let how = JS.truthy(r["passed"]) ? "решена" + (a > 1 ? " с \(Self.num(r["attempts"]))-й попытки" : " с первой попытки")
                : "не решена, попыток \(Self.num(r["attempts"]))"
            var s = "\(name): \(how), максимальная помощь \(JS.truthy(r["hint"]) ? Self.num(r["hint"]) : "H0")."
            if !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                s += "\nИтоговый \(t["kind"] == .string("answer") ? "ответ" : "код"):\n\(code.cut(1200))"
            }
            out.append(s)
            if let ai = note("ai", tid), JS.truthy(ai) { out.append("  Отзыв ИИ: \(JS.text(ai["v"])) — \(JS.text(ai["f"]).cut(250))") }
        }
        if let q = state["quiz"]?[id], JS.truthy(q) {
            out.append("Тест занятия: лучший \(Self.num(q["best"]))%, с первой попытки \(Self.num(q["first"]))%, попыток \(Self.num(q["attempts"])).")
        } else { out.append("Тест занятия не пройден.") }
        if let steps = L["project"]?["steps"], JS.truthy(steps) {
            let ticks = Self.list(note("steps", id)), list = Self.strings(steps)
            let on = list.indices.filter { $0 < ticks.count && JS.truthy(ticks[$0]) }
            out.append("Шаги проекта: отмечено \(on.count) из \(list.count)." + on.map { "\n  ✓ \(list[$0].cut(160))" }.joined())
        }
        if let r = note("recall", id), JS.truthy(r) { out.append("Ответы разминки (по памяти): \(JS.text(r).cut(600))") }
        if let r = note("iv", id), JS.truthy(r) { out.append("Ответы на вопросы собеседования: \(JS.text(r).cut(600))") }
        let time = note("time", id).flatMap { JS.truthy($0) ? Self.num($0) : nil } ?? "0"
        let plan = state["plan"]?[today].flatMap { JS.truthy($0) ? Self.num($0) : nil } ?? "не выбран"
        out.append("Время на сайте за это занятие: \(time) мин; план на день: \(plan) ч.")
        for (k, name) in [(":warm", "разминка"), (":iv", "собеседование")] {
            if let a = note("ai", id + k), JS.truthy(a) { out.append("Отзыв ИИ (\(name)): \(JS.text(a["v"])) — \(JS.text(a["f"]).cut(200))") }
        }
        return out.joined(separator: "\n").cut(19000)
    }

    static func zero(_ v: JSONValue?) -> Double { JS.truthy(v) ? JS.number(v) : 0 }
    static func plainOrEmpty(_ v: JSONValue) -> String { v.isNull ? "" : plain(v) }

    /// journalTask(n, i): the lesson and its tasks, for the journal's AI hint (the day's material is loaded)
    public func journalTask(_ n: Int, _ i: Int) -> String {
        guard let w = plannedWeek(n), let d = Self.list(w["days"]).dropFirst(i).first else { return "" }
        let tasks = lessonData(n, i).map(Self.lessonTasks) ?? []
        var parts = [weekContext(n), "Занятие \(i + 1): \(JS.text(d["title"]))", "Что изучить: \(Self.strings(d["learn"]).joined(separator: "; "))"]
        if !tasks.isEmpty {
            parts.append("Задачи занятия:\n" + tasks.enumerated().map { k, t in
                let r = task(Self.taskId(n, i, t))
                let st = JS.truthy(r?["passed"]) ? " — решена" : JS.truthy(r?["attempts"]) ? " — не решена, попыток: \(Self.num(r?["attempts"]))" : " — не начата"
                return "\(k + 1)) \(JS.text(t["title"]))\(st)\n\(JS.text(t["text"]).jsPrefix(400))"
            }.joined(separator: "\n"))
        }
        return parts.filter { !$0.isEmpty }.joined(separator: "\n\n")
    }

    /// journalCode(n, i): the code of the day's tasks not solved yet
    public func journalCode(_ n: Int, _ i: Int) -> String {
        entries(state["tasks"], prefix: Self.dkey(n, i) + "t")
            .filter { !JS.truthy($0.1["passed"]) && JS.truthy($0.1["code"]) }
            .map { "# задача \($0.0)\n\(JS.text($0.1["code"]))" }.joined(separator: "\n\n")
    }

    // MARK: «Проверить ИИ» (aiPayload)

    func dayInfo(_ n: Int, _ i: Int) -> JSONValue? { plannedWeek(n).flatMap { Self.list($0["days"]).dropFirst(i).first } }

    static func numbered(_ list: [JSONValue]) -> String {
        list.enumerated().map { k, x in "\(k + 1). \(x.string ?? JS.text(x["q"]))" }.joined(separator: "\n")
    }

    /// a task of a lesson day: its code or answer as it is in the editor now
    public func aiTaskBody(_ n: Int, _ i: Int, _ t: JSONValue, current: String) -> AIBody {
        let key = Self.taskId(n, i, t)
        guard let L = lessonData(n, i) else { return .refused("Открой занятие с материалом.") }
        let rec = task(key)
        guard JS.number(rec?["attempts"]) > 0 else { return .refused("Сначала своя попытка: нажми «Отправить на проверку», затем проси отзыв ИИ.") }
        let title = JS.text(dayInfo(n, i)?["title"])
        let text = [JS.text(t["title"]), JS.text(t["text"]), JS.truthy(t["input"]) ? "Вход: \(JS.text(t["input"]))" : "",
                    JS.truthy(t["output"]) ? "Выход: \(JS.text(t["output"]))" : ""].filter { !$0.isEmpty }.joined(separator: "\n\n")
        let answer = current.trimmingCharacters(in: .whitespacesAndNewlines)
        var b: [String: JSONValue] = ["topic": .string(title), "task": .string(text), "week": .string(weekContext(n))]
        if t["kind"] == .string("answer") {
            guard !answer.isEmpty else { return .refused("Сначала впиши ответ.") }
            let want: String
            if let a = t["answer"]?.array {
                want = a.map { x in x.array.map { $0.map(Self.plain).joined(separator: " / ") } ?? Self.plain(x) }.joined(separator: "\n")
            } else { want = t["answer"].map(Self.plainOrEmpty) ?? "" }
            b["kind"] = .string("answer"); b["answer"] = .string(answer); b["reference"] = .string(want)
            b["tests"] = .string(JS.truthy(rec?["passed"]) ? "Автопроверка: ответ совпал с ожидаемым." : "Автопроверка: ответ пока не совпал (попыток: \(Self.num(rec?["attempts"]))).")
            return .send(b)
        }
        guard !answer.isEmpty else { return .refused("Сначала напиши код.") }
        let tests = JS.truthy(rec?["passed"])
            ? "Автотесты пройдены (попыток: \(Self.num(rec?["attempts"])), максимальная подсказка \(JS.truthy(rec?["hint"]) ? Self.num(rec?["hint"]) : "H0"))."
            : "Автотесты не пройдены (попыток: \(Self.num(rec?["attempts"])))."
        b["answer"] = .string(answer); b["reference"] = .string(JS.text(t["solution"]?["code"])); b["tests"] = .string(tests)
        if t["id"] == .string("p"), let p = L["project"], JS.truthy(p) {
            b["kind"] = .string("project")
            b["topic"] = .string("Pulse Lite · \(JS.text(p["title"]))")
            b["task"] = .string(["Карточка шага: \(JS.text(p["title"]))", JS.text(p["brief"]),
                                 "Порядок работы: \(Self.strings(p["steps"]).joined(separator: "; "))", "Задача с автотестами: \(text)"].joined(separator: "\n\n"))
        } else { b["kind"] = .string("code") }
        return .send(b)
    }

    /// the warm-up answers (w1d2:warm)
    public func aiWarmBody(_ n: Int, _ i: Int) -> AIBody {
        guard let L = lessonData(n, i) else { return .refused("Открой занятие с материалом.") }
        let answer = JS.text(note("recall", Self.dkey(n, i))).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !answer.isEmpty else { return .refused("Сначала запиши ответы на вопросы разминки.") }
        return .send(["kind": .string("warm"), "topic": .string(JS.text(dayInfo(n, i)?["title"])), "task": .string(Self.numbered(Self.list(L["recall"]))),
                      "answer": .string(answer), "week": .string(weekContext(n))])
    }

    /// the interview answers (w1d2:iv)
    public func aiInterviewBody(_ n: Int, _ i: Int) -> AIBody {
        guard let L = lessonData(n, i) else { return .refused("Открой занятие с материалом.") }
        let answer = JS.text(note("iv", Self.dkey(n, i))).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !answer.isEmpty else { return .refused("Сначала запиши свои ответы на вопросы.") }
        let iv = Self.list(L["interview"])
        return .send(["kind": .string("interview"), "topic": .string(JS.text(dayInfo(n, i)?["title"])), "task": .string(Self.numbered(iv)),
                      "reference": .string(iv.enumerated().map { "\($0 + 1). \(JS.text($1["a"]))" }.joined(separator: "\n")),
                      "answer": .string(answer), "week": .string(weekContext(n))])
    }

    /// the journal form as it is filled now (w1d2:log)
    public func aiJournalBody(_ n: Int, _ i: Int, _ f: Journal) -> AIBody {
        let field = { (k: String) in f[k].trimmingCharacters(in: .whitespacesAndNewlines) }
        let outcome = field("outcome")
        guard !outcome.isEmpty else { return .refused("Сначала запиши, что сделал и какой результат получил.") }
        let d = dayInfo(n, i), ind = field("independence")
        let task = ["Темы: \(Self.strings(d?["learn"]).joined(separator: "; "))", "Практика: \(JS.text(d?["task"]))",
                    "Что проверить: \(Self.strings(d?["checks"]).joined(separator: "; "))"].joined(separator: "\n")
        let or = { (k: String, none: String) in field(k).isEmpty ? none : field(k) }
        let answer = ["Дата: \(field("date")), минут: \(or("minutes", "не указано"))", "Самостоятельность: \(ind.isEmpty ? "не оценена" : ind + "/4")",
                      "Максимальная помощь: \(or("hint", "не записана"))", "Результат: \(outcome)", "Доказательство: \(or("evidence", "нет"))",
                      "Проверки: \(or("tests", "нет"))", "Ошибка и причина: \(or("error", "нет"))", "Commit: \(or("commit", "нет"))",
                      "Документация: \(or("docs", "нет"))", "Следующее действие: \(field("decision"))"].joined(separator: "\n")
        return .send(["kind": .string("journal"), "week": .string(weekContext(n, journal: true, upto: i)), "topic": .string(JS.text(d?["title"])),
                      "task": .string(task), "answer": .string(answer), "tests": .string(dayFacts(n, i))])
    }

    /// the week check form as it is filled now (w3d5:week)
    public func aiWeekBody(_ n: Int, _ form: [String: String]) -> AIBody {
        guard let w = plannedWeek(n) else { return .refused("Открой форму проверки недели.") }
        let field = { (k: String) in (form[k] ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        let scores = Site.rules.weights.map { "\($0.title): \(field($0.key).isEmpty ? "нет оценки" : field($0.key)) из \(JSONValue.format($0.max))" }
            .joined(separator: "\n")
        let ev = field("evidence")
        guard !ev.isEmpty else { return .refused("Сначала впиши доказательства по критериям.") }
        let task = ["Цель недели: \(JS.text(w["goal"]))", "Что показать: \(JS.text(w["artifact"]))", "Самостоятельная задача: \(JS.text(w["exam"]))",
                    "Поиск ошибки: \(JS.text(w["debug"]))", "Объяснить: \(Self.strings(w["questions"]).joined(separator: "; "))"].joined(separator: "\n")
        let answer = [scores, "Доказательства: \(ev)", "Решение: \(field("decision"))", "Повторяющаяся ошибка и план: \(field("next").isEmpty ? "не записано" : field("next"))",
                      "Кто проверял: \(field("reviewer").isEmpty ? "не указано" : field("reviewer"))"].joined(separator: "\n")
        return .send(["kind": .string("week"), "week": .string(weekContext(n, journal: true)), "topic": .string("Неделя \(n): \(JS.text(w["title"]))"),
                      "task": .string(task), "answer": .string(answer), "tests": .string(weekFacts(n))])
    }

    /// a task of a course lesson (u9-2:t1)
    public func aiCourseBody(_ L: JSONValue, _ s: JSONValue, current: String) -> AIBody {
        let lid = JS.text(L["id"]), sid = JS.text(s["id"]), rec = courseRecord(lid, sid)
        guard JS.number(rec["n"]) > 0 else { return .refused("Сначала своя попытка: нажми «Отправить на проверку», затем проси отзыв ИИ.") }
        let answer = current.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !answer.isEmpty else { return .refused("Сначала напиши код.") }
        return .send(["kind": .string("code"), "topic": .string("Урок \(JS.text(L["num"])) «\(JS.text(L["title"]))»"),
                      "week": .string("Урок \(JS.text(L["num"])) курса: \(JS.text(L["title"])). Цель: \(JS.text(L["goal"]))"),
                      "task": .string(Self.courseTaskText(s)), "answer": .string(answer), "reference": .string(JS.text(s["solution"])),
                      "tests": .string(JS.truthy(rec["ok"]) ? "Автотесты пройдены." : "Автотесты не пройдены (попыток: \(Self.num(rec["n"]))).")])
    }

    public static func courseAIKey(_ lesson: String, _ step: String) -> String { "u\(lesson):\(step)" }

    /// lsTaskText(s): the statement of a course task as plain text, with up to three shown examples
    public static func courseTaskText(_ s: JSONValue) -> String {
        let tests = list(s["tests"])
        guard let html = s["html"]?.string, !html.isEmpty else {
            return [JS.text(s["title"]), JS.text(s["text"]), "Вход: \(JS.text(s["input"]))", "Выход: \(JS.text(s["output"]))"].joined(separator: "\n\n")
        }
        let shown = tests.filter { JS.truthy($0["shown"]) }.prefix(3).enumerated().map { k, t in
            "Пример \(k + 1). Ввод:\n\(JS.text(t["in"]).isEmpty ? "(пусто)" : JS.text(t["in"]))\nВывод:\n\(JS.text(t["out"]))"
        }.joined(separator: "\n\n")
        let text = RichText.textContent(html).replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return (text + (shown.isEmpty ? "" : "\n\n" + shown)).jsPrefix(11000)
    }

    /// the verdict, as aiCheck() keeps it: verdict, feedback, next step, date, hash of the answer checked
    public mutating func recordAI(_ key: String, verdict: String, feedback: String, next: String, answer: String) {
        guard Self.aiVerdicts.contains(verdict) else { return }
        setNote("ai", key, .object(["v": .string(verdict), "f": .string(feedback.jsPrefix(3000)), "s": .string(next.jsPrefix(1000)),
                                    "d": .string(today), "a": .string(Self.h53(answer))]))
    }

    public func aiReview(_ key: String) -> AIReview? { AIReview(note("ai", key)) }

    /// the project step is checked by the AI by itself once its tests pass, unless this code was checked already
    public func projectNeedsAI(_ id: String, code: String) -> Bool {
        AIReview(note("ai", id))?.hash != Self.h53(code.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// rvAi(c): an interview card of «Повторение дня» checked by the mentor
    public func reviewAIBody(_ c: ReviewCard, week n: Int, title: String, answer: String) -> [String: JSONValue] {
        ["kind": .string("interview"), "topic": .string(title), "week": .string(weekContext(n).jsPrefix(6000)),
         "task": .string("1. \(JS.text(c.item["q"]))"), "reference": .string("1. \(JS.text(c.item["a"]))"), "answer": .string("1. \(answer)")]
    }

    public mutating func reviewAI(_ c: ReviewCard, verdict: String, feedback: String, next: String) {
        reviewSet(c, .object(["ok": .bool(verdict == "верно"), "v": .string(verdict), "f": .string(feedback.jsPrefix(3000)), "s": .string(next.jsPrefix(1000))]))
    }

    // MARK: AI hints H1–H4 (HC_SRC of the site)

    /// the next level of an AI hint for a task of the weeks
    public func taskHintLevel(_ id: String) -> Int { Self.hintIndex(task(id)?["hint"]) + 1 }

    /// the AI hints of a lesson-day task or of the journal (notes.hints)
    public func aiHints(_ key: String) -> [String] { Self.strings(note("hints", key)) }

    /// what the hint of a task of the weeks sends (without ask and dialog)
    public func taskHintBody(_ n: Int, _ i: Int, _ t: JSONValue, level: Int, code: String, output: String) -> [String: JSONValue] {
        let id = Self.taskId(n, i, t), r = task(id), ah = aiHints(id), own = Self.strings(t["hints"])
        let text = [JS.text(t["title"]), JS.text(t["text"]), JS.truthy(t["input"]) ? "Вход: \(JS.text(t["input"]))" : "",
                    JS.truthy(t["output"]) ? "Выход: \(JS.text(t["output"]))" : ""].filter { !$0.isEmpty }.joined(separator: "\n\n")
        let reference = JS.text(t["solution"]?["code"]).isEmpty ? Self.strings(t["solution"]?["steps"]).joined(separator: "\n") : JS.text(t["solution"]?["code"])
        let src = code.isEmpty ? JS.text(r?["code"]) : code
        let last = output.trimmingCharacters(in: .whitespacesAndNewlines)
        return ["level": .number(Double(level)), "place": .string("task"), "lesson": .string("Неделя \(n), занятие \(i + 1) «\(JS.text(dayInfo(n, i)?["title"]))»"),
                "task": .string(text.jsPrefix(12000)), "code": .string(src.jsPrefix(12000)),
                "tests": .string((last.isEmpty ? "Попыток: \(JS.truthy(r?["attempts"]) ? Self.num(r?["attempts"]) : "0"); задача пока не решена." : last).jsPrefix(3000)),
                "reference": .string(reference.jsPrefix(12000)),
                "previous": .array((0..<max(0, level - 1)).map { k in
                    .string(k < ah.count && !ah[k].isEmpty ? ah[k] : k < own.count && !own[k].isEmpty ? own[k] : "—")
                })]
    }

    /// the hint came: it is kept, and the task's help rises to its level
    public mutating func recordTaskHint(_ n: Int, _ i: Int, _ t: JSONValue, level: Int, text: String, code: String) {
        let id = Self.taskId(n, i, t)
        setNote("hints", id, .array(aiHints(id).prefix(level - 1).map { .string($0) } + [.string(text.jsPrefix(3000))]))
        let prev = task(id).flatMap { JS.truthy($0) ? $0 : nil } ?? Self.blankTask()
        var rec = prev
        rec["hint"] = .string(Self.maxHint(JS.truthy(prev["hint"]) ? JS.text(prev["hint"]) : "H0", "H\(level)"))
        let c = code.jsPrefix(5000)
        rec["code"] = c.isEmpty ? prev["code"] : .string(c)
        setTask(id, rec)
    }

    /// what the journal's hint sends: the mentor works out the task itself
    public func journalHintBody(_ n: Int, _ i: Int, level: Int) -> [String: JSONValue] {
        let id = Self.dkey(n, i)
        return ["level": .number(Double(level)), "place": .string("journal"), "lesson": .string("Неделя \(n), занятие \(i + 1) «\(JS.text(dayInfo(n, i)?["title"]))»"),
                "task": .string(journalTask(n, i).jsPrefix(12000)), "code": .string(journalCode(n, i).jsPrefix(12000)),
                "previous": .array(aiHints(id).prefix(level - 1).map { .string($0) })]
    }

    /// the journal's hint came: kept with the day; the journal's «Максимальная помощь» rises to it (the draft of the form,
    /// or — without a draft — the form the app shows, which the caller updates)
    public mutating func recordJournalHint(_ n: Int, _ i: Int, level: Int, text: String) {
        let id = Self.dkey(n, i)
        setNote("hints", id, .array(aiHints(id).prefix(level - 1).map { .string($0) } + [.string(text.jsPrefix(3000))]))
        if let j = note("journal", id), JS.truthy(j) {
            let h = JS.truthy(j["hint"]) ? JS.text(j["hint"]) : "H0"
            state["notes"]?["journal"]?[id]?["hint"] = .string(Self.maxHint(h, "H\(level)"))
        }
    }

    /// what the hint of a course task sends
    public func courseHintBody(_ L: JSONValue, _ s: JSONValue, level: Int, code: String, output: String) -> [String: JSONValue] {
        let r = courseRecord(JS.text(L["id"]), JS.text(s["id"])), last = output.trimmingCharacters(in: .whitespacesAndNewlines)
        return ["level": .number(Double(level)), "place": .string("lesson"), "lesson": .string("Урок \(JS.text(L["num"])) «\(JS.text(L["title"]))» курса «Поколение Python»"),
                "task": .string(Self.courseTaskText(s)), "code": .string(code.jsPrefix(12000)),
                "tests": .string((last.isEmpty ? "Попыток: \(JS.truthy(r["n"]) ? Self.num(r["n"]) : "0"); задача пока не решена." : last).jsPrefix(3000)),
                "reference": .string(JS.text(s["solution"]).jsPrefix(12000)),
                "previous": .array(Self.strings(r["ah"]).prefix(level - 1).map { .string($0) })]
    }

    /// the AI hints of a course task kept with its record (ah) and its level (h)
    public func courseAIHints(_ lesson: String, _ step: String) -> [String] { Self.strings(courseRecord(lesson, step)["ah"]) }

    public mutating func recordCourseHint(_ lesson: String, _ step: String, level: Int, text: String) {
        let now = courseRecord(lesson, step), h = Int(Self.zero(now["h"]))
        setCourse(lesson, step, ["h": .number(Double(max(h, level))),
                                 "ah": .array(Self.strings(now["ah"]).prefix(level - 1).map { .string($0) } + [.string(text.jsPrefix(3000))])])
    }

    // MARK: the journal by the AI

    /// aiJournals(): the next day recorded by itself whose journal the AI has not written yet (its material is loaded)
    public func nextAutoJournal(failed: Set<String>) -> String? {
        (state["days"]?.sortedPairs ?? []).first { k, l in
            JS.truthy(l["completed"]) && JS.truthy(l["auto"]) && !JS.truthy(l["aj"]) && l["docs"] != .string("Stepik") && !failed.contains(k)
                && Self.week(of: k).map { content[$0] != nil } == true
        }?.0
    }

    static func week(of key: String) -> Int? {
        guard key.hasPrefix("w"), let d = key.firstIndex(of: "d") else { return nil }
        return Int(key[key.index(after: key.startIndex)..<d])
    }

    static func dayIndex(of key: String) -> Int? {
        guard let d = key.firstIndex(of: "d") else { return nil }
        return Int(key[key.index(after: d)...]).map { $0 - 1 }
    }

    /// what /api/ai/journal and /api/ai/draft get for a lesson (notes: what the learner wrote in the form)
    public func journalDraftBody(_ n: Int, _ i: Int, lessons: [String: JSONValue], notes: String = "", checks: Bool = false) -> [String: JSONValue] {
        let d = dayInfo(n, i)
        var lesson = ["Темы: \(Self.strings(d?["learn"]).joined(separator: "; "))", "Практика: \(JS.text(d?["task"]))"]
        if checks { lesson.append("Что проверить: \(Self.strings(d?["checks"]).joined(separator: "; "))") }
        return ["topic": .string(JS.text(d?["title"])), "week": .string(weekContext(n, journal: true, upto: i)),
                "lesson": .string(lesson.joined(separator: "\n")), "facts": .string(lessonFacts(n, i, lessons: lessons)), "notes": .string(notes)]
    }

    /// the AI wrote the journal of a day recorded by itself: the record keeps it at once (aj)
    public mutating func applyAutoJournal(_ key: String, _ data: JSONValue) {
        guard var prev = day(key), JS.truthy(prev["completed"]) else { return }
        prev["outcome"] = .string(JS.text(data["outcome"]))
        prev["evidence"] = .string(JS.text(data["evidence"]))
        prev["tests"] = .string(JS.text(data["tests"]))
        prev["error"] = .string(JS.text(data["error"]).isEmpty ? "Серьёзных ошибок не было." : JS.text(data["error"]))
        prev["docs"] = .string(JS.text(data["docs"]).isEmpty ? "Теория уроков курса на сайте" : JS.text(data["docs"]))
        prev["independence"] = .string(data["independence"].map(Self.plainOrEmpty) ?? "undefined")
        prev["decision"] = data["decision"] ?? .null
        let m = minutesFor(key)
        if !m.isEmpty { prev["minutes"] = .string(m) }
        prev["aj"] = .bool(true)
        if state["days"] == nil { state["days"] = .emptyObject }
        state["days"]?[key] = prev
    }

    /// «Черновик журнала с ИИ»: only the empty fields of the form are filled; the decision follows the draft until the
    /// entry is saved; the help is the highest used on the day's tasks when empty. Returns what was filled.
    public func applyDraft(_ n: Int, _ i: Int, _ form: inout Journal, _ data: JSONValue) -> [String] {
        var filled: [String] = []
        for (k, name) in [("outcome", "результат"), ("evidence", "доказательство"), ("tests", "проверки"), ("error", "ошибка"), ("docs", "документация")] {
            let v = JS.text(data[k])
            if form[k].trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !v.isEmpty { form[k] = v; filled.append(name) }
        }
        if !JS.truthy(day(Self.dkey(n, i))?["decision"]), let dec = data["decision"]?.string, Self.decisions.contains(dec) {
            form["decision"] = dec; filled.append("следующее действие")
        }
        if let L = lessonData(n, i), form["hint"].isEmpty {
            let ranks = Self.lessonTasks(L).compactMap { task(Self.taskId(n, i, $0)) }.filter { JS.truthy($0["attempts"]) }.map { Self.hintIndex($0["hint"]) }
            if let top = ranks.max(), top >= 0 { form["hint"] = Self.hintOrder[top]; filled.append("максимальная помощь") }
        }
        return filled
    }

    // MARK: the week exam

    public func exam(_ n: Int) -> JSONValue? { note("exam", String(n)).flatMap { JS.truthy($0) ? $0 : nil } }

    /// examClean(v): the exam as the site keeps it
    public static func examClean(_ v: JSONValue) -> JSONValue {
        func str(_ x: JSONValue?, _ m: Int = 20000) -> JSONValue { .string(x?.string?.jsPrefix(m) ?? "") }
        func tl(_ a: JSONValue?) -> JSONValue {
            .array((a?.array ?? []).prefix(10).filter { t in JS.truthy(t) && t["in"]?.string != nil && t["out"]?.string != nil }
                .map { .object(["in": .string($0["in"]!.string!.jsPrefix(4000)), "out": .string($0["out"]!.string!.jsPrefix(4000))]) })
        }
        func sa(_ a: JSONValue?) -> JSONValue { .array((a?.array ?? []).prefix(3).map { str($0, 4000) }) }
        let ans = v["ans"]?.object.map(JSONValue.object) ?? .emptyObject, res = v["res"]?.object.map(JSONValue.object) ?? .emptyObject
        let int = { (x: JSONValue?) -> JSONValue in
            if let d = x?.number, d == d.rounded(), d.isFinite { return .number(d) }
            return .number(-1)
        }
        return .object([
            "made": .string(StudyDate.isValid(JS.text(v["made"])) ? JS.text(v["made"]) : ""),
            "task": .object(["title": str(v["task"]?["title"], 300), "text": str(v["task"]?["text"], 8000), "solution": str(v["task"]?["solution"], 8000),
                             "tests": tl(v["task"]?["tests"])]),
            "bug": .object(["text": str(v["bug"]?["text"], 4000), "code": str(v["bug"]?["code"], 8000), "solution": str(v["bug"]?["solution"], 8000),
                            "note": str(v["bug"]?["note"], 2000), "tests": tl(v["bug"]?["tests"])]),
            "questions": sa(v["questions"]), "answers": sa(v["answers"]),
            "ans": .object(["code": str(ans["code"], 12000), "fix": str(ans["fix"], 12000), "why": str(ans["why"], 4000), "q": sa(ans["q"])]),
            "res": .object(["task": int(res["task"]), "bug": int(res["bug"]), "feedback": str(res["feedback"], 4000),
                            "graded": .string(StudyDate.isValid(JS.text(res["graded"])) ? JS.text(res["graded"]) : "")]),
        ])
    }

    /// what /api/ai/exam gets
    public func examBody(_ n: Int) -> [String: JSONValue] {
        ["topic": .string("Неделя \(n): \(JS.text(plannedWeek(n)?["title"]))"), "week": .string(weekContext(n, journal: true)), "covered": .string(examCovered(n))]
    }

    /// examMake(): the exam the AI made, with the inputs whose reference outputs Python gave
    public mutating func startExam(_ n: Int, _ d: JSONValue, taskTests: [JSONValue], bugTests: [JSONValue]) {
        var task = d["task"]?.object ?? [:], bug = d["bug"]?.object ?? [:]
        task["tests"] = .array(taskTests); bug["tests"] = .array(bugTests)
        let raw: JSONValue = .object([
            "made": .string(today), "task": .object(task), "bug": .object(bug), "questions": d["questions"] ?? .array([]), "answers": d["answers"] ?? .array([]),
            "ans": .object(["code": .string(""), "fix": d["bug"]?["code"] ?? .string(""), "why": .string(""), "q": .array([.string(""), .string(""), .string("")])]),
            "res": .object(["task": .number(-1), "bug": .number(-1), "feedback": .string(""), "graded": .string("")]),
        ])
        setNote("exam", String(n), Self.examClean(raw))
    }

    /// what the learner typed in the exam: code, fix, why, q0…q2
    public mutating func examAnswer(_ n: Int, _ field: String, _ text: String) {
        guard exam(n) != nil else { return }
        let k = String(n)
        if field.hasPrefix("q"), let j = Int(field.dropFirst()), (0..<3).contains(j) {
            var q = state["notes"]?["exam"]?[k]?["ans"]?["q"]?.array ?? []
            while q.count <= j { q.append(.string("")) }
            q[j] = .string(text.jsPrefix(4000))
            state["notes"]?["exam"]?[k]?["ans"]?["q"] = .array(q)
        } else if ["code", "fix", "why"].contains(field) {
            state["notes"]?["exam"]?[k]?["ans"]?[field] = .string(text.jsPrefix(field == "why" ? 4000 : 12000))
        }
    }

    /// examRun(): how many tests a part passed
    public mutating func examResult(_ n: Int, _ part: String, passed: Int) {
        guard exam(n) != nil, part == "task" || part == "bug" else { return }
        state["notes"]?["exam"]?[String(n)]?["res"]?[part] = .number(Double(passed))
    }

    /// examGrade(): what is missing before the exam goes to the AI
    public func examMissing(_ n: Int) -> String? {
        guard let ex = exam(n) else { return "Экзамена нет." }
        let a = ex["ans"]
        if JS.text(a?["code"]).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Сначала реши задачу (часть 1)." }
        if JS.text(a?["why"]).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Опиши, в чём была ошибка (часть 2)." }
        let q = a?["q"]?.array ?? []
        for k in Self.list(ex["questions"]).indices where (k >= q.count || JS.text(q[k]).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
            return "Ответь на все три вопроса (часть 3)."
        }
        return nil
    }

    /// what /api/ai/grade gets (tp, bp: tests passed by the task and by the fix)
    public func gradeBody(_ n: Int, tp: Int, bp: Int) -> [String: JSONValue] {
        guard let ex = exam(n) else { return [:] }
        let qs = Self.strings(ex["questions"]), ans = Self.strings(ex["answers"]), a = ex["ans"], aq = Self.list(a?["q"])
        let tl = Self.count(ex["task"]?["tests"]), bl = Self.count(ex["bug"]?["tests"])
        let exam = (["Задача «\(JS.text(ex["task"]?["title"]))»:\n\(JS.text(ex["task"]?["text"]))", "Эталон задачи:\n\(JS.text(ex["task"]?["solution"]))",
                     "Код с ошибкой (дан ученику):\n\(JS.text(ex["bug"]?["code"]))", "Исправленная версия (эталон):\n\(JS.text(ex["bug"]?["solution"]))",
                     "В чём ошибки: \(JS.text(ex["bug"]?["note"]))"]
                    + qs.enumerated().map { k, q in "Вопрос \(k + 1): \(q)\nЭталон ответа: \(k < ans.count ? ans[k] : "")" }).joined(separator: "\n\n").jsPrefix(24000)
        let answer = (["Код задачи (тесты: \(tp) из \(tl)):\n\(JS.text(a?["code"]))", "Исправленный код (тесты: \(bp) из \(bl)):\n\(JS.text(a?["fix"]))",
                       "Объяснение ошибки: \(JS.text(a?["why"]))"]
                      + qs.indices.map { k in "Ответ \(k + 1): \(k < aq.count ? Self.num(aq[k]) : "undefined")" }).joined(separator: "\n\n").jsPrefix(24000)
        return ["week": .string(weekContext(n, journal: true)), "facts": .string(weekFacts(n)), "exam": .string(exam), "answer": .string(answer)]
    }

    /// examGrade(): the AI's grade becomes the week check; below 80 the world check is taken back
    public mutating func applyGrade(_ n: Int, _ g: JSONValue, tp: Int, bp: Int) {
        guard let ex = exam(n), let w = plan.week(n) else { return }
        var s: [String: JSONValue] = ["date": .string(today), "reviewer": .string("ИИ-наставник · экзамен недели")]
        for x in Site.rules.weights { s[x.key] = .string(g[x.key].map(Self.plain) ?? "undefined") }
        s["evidence"] = .string("\(JS.text(g["evidence"])) Задача: \(tp) из \(Self.count(ex["task"]?["tests"])) тестов; исправление: \(bp) из \(Self.count(ex["bug"]?["tests"])).")
        s["decision"] = g["decision"] ?? .null
        s["next"] = g["next_step"] ?? .null
        if state["scores"] == nil { state["scores"] = .emptyObject }
        state["scores"]?[String(n)] = .object(s)
        state["notes"]?["exam"]?[String(n)]?["res"] = .object(["task": .number(Double(tp)), "bug": .number(Double(bp)),
                                                                "feedback": .string(JS.text(g["feedback"])), "graded": .string(today)])
        if JS.number(g["total"]) < 80 {
            if state["passed"] == nil { state["passed"] = .emptyObject }
            state["passed"]?[String(w.phase)] = .bool(false)
        }
    }
}

extension PyJobs {
    /// examOutputs(): the AI's reference on one input
    public static func examRun(code: String, stdin: String) -> JSONValue { courseRun(code: code, stdin: stdin) }
    public static let examRunLimit = 6000

    /// the tests of an exam part (the buggy code must fail one)
    public static func examTest(code: String, tests: [JSONValue]) -> JSONValue {
        .object(["mode": .string("test"), "kind": .string("io"), "code": .string(code), "tests": .array(tests)])
    }
    public static func examLimit(_ tests: Int) -> Int { max(8000, tests * 800) }

    /// what a reference printed on an input; nil — the input is dropped (error, time out, nothing printed)
    public static func examOutput(_ r: PyResult) -> String? {
        if r.timeout || r.fatal != nil || r.err.map({ !$0.isEmpty }) == true { return nil }
        let o = (r.out ?? "").replacingOccurrences(of: #"\s+$"#, with: "", options: .regularExpression)
        return o.isEmpty ? nil : o
    }
}
