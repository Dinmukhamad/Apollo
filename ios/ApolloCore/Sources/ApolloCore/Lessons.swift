import Foundation

// The lesson days of the Python course, by the rules of the site (index.html): the steps of a day and their states,
// the test, the tasks and hints, the project, the interview, the journal, the course lessons of weeks 1–6 and the days
// the site records by itself (autoComplete). Every change writes the records the way the site writes them, so the site
// and the app read each other's work; ApolloCoreTests compares this file with what the site computes.

/// lessons/index.json: the course lessons of weeks 1–6 (sections of the Stepik course).
public struct LessonsIndex: Sendable {
    public struct Lesson: Sendable, Equatable {
        public let num: String
        public let title: String
        /// the lesson's file (lessons/<ready>.json); nil — not on the site yet
        public let ready: String?
        public let week: Int?
        public let tasks: Int
        public let questions: Int
        public let days: [String]
    }
    public struct Section: Sendable {
        public let n: Int
        public let title: String
        public let passed: Bool
        public let lessons: [Lesson]
    }

    public let sections: [Section]
    /// lsMeta(): ready lessons by id
    public let meta: [String: Lesson]

    public init(json: JSONValue) {
        sections = (json["sections"]?.array ?? []).map { s in
            Section(n: s["n"]?.int ?? 0, title: s["title"]?.string ?? "", passed: s["passed"] == .bool(true),
                    lessons: (s["lessons"]?.array ?? []).map { l in
                        Lesson(num: l["num"]?.string ?? "", title: l["title"]?.string ?? "", ready: l["ready"]?.string,
                               week: l["week"]?.int, tasks: l["tasks"]?.int ?? 0, questions: l["questions"]?.int ?? 0,
                               days: (l["days"]?.array ?? []).compactMap(\.string))
                    })
        }
        var m: [String: Lesson] = [:]
        for s in sections { for l in s.lessons { if let r = l.ready, !r.isEmpty { m[r] = l } } }
        meta = m
    }

    /// "2.1" → "2-1"
    public static func id(_ num: String) -> String {
        guard let r = num.firstIndex(of: ".") else { return num }
        var s = num; s.replaceSubrange(r...r, with: "-"); return s
    }
}

public struct CourseCount: Equatable, Sendable {
    public var t = 0, q = 0, tt = 0, qt = 0, h0 = 0
    public var hint = "H0"
    public var known = false
    public var solved: Int { t + q }
    public var total: Int { known ? tt + qt : 0 }
}

public enum StepKind: String, Sendable { case text, quiz, code, log }

public struct LessonStep: Sendable {
    public let key: String
    public let name: String
    public let kind: StepKind
    /// the question number of a test step
    public let question: Int?
    /// the task of a task step
    public let task: JSONValue?
}

public enum StepState: String, Sendable { case none = "", part, done }

/// What the journal shows from the site's checks (siteResults of the open lesson).
public struct DayResults: Equatable, Sendable {
    public var quiz: JSONValue?
    public var core = 0, extra = 0
    public var coreTotal: Int?, extraTotal: Int?
    public var lv: [[Int]] = [[0, 0], [0, 0], [0, 0]]
    public var project: Bool?
    public var hint = "H0"
    public var any = false
    public var nums: [String]?
    public var course: CourseCount?
}

public struct PythonCourse {
    public var state: JSONValue
    public let today: String
    /// the material of the weeks loaded so far (content/wNN.json), by week
    public let content: [Int: JSONValue]
    public let index: LessonsIndex?
    let plan = Site.curriculum

    public init(state: JSONValue, today: String = StudyDate.today(), content: [Int: JSONValue], index: LessonsIndex?) {
        self.state = state
        self.today = today
        self.content = content
        self.index = index
    }

    public static let hintOrder = ["H0", "H1", "H2", "H3", "H4"]
    public static let hintNames = ["Направление", "Уточнение", "План"]
    public static let levelNames = [1: "Лёгкая", 2: "Средняя", 3: "Сложная"]
    public static let journalHints = [("H0", "Без помощи"), ("H1", "Наводящий вопрос"), ("H2", "Конкретная подсказка без кода"),
                                      ("H3", "Псевдокод или небольшой фрагмент"), ("H4", "Подробное объяснение решения")]
    public static let independenceNames = ["Скопировано / не понято", "Готовые фрагменты", "Несколько подсказок", "Самостоятельно",
                                           "Самостоятельно + ошибки и альтернативы"]
    public static let decisions = ["двигаться дальше", "частично повторить", "повторить тему", "провести диагностику",
                                   "уменьшить сложность", "увеличить сложность"]
    public static let journalFields = ["date", "minutes", "independence", "hint", "outcome", "evidence", "tests", "error", "commit", "docs", "decision"]
    public static let recoverySteps = ["После H3/H4 объяснил решение своими словами.", "Закрыл разбор и написал заново без копирования.",
                                       "Решил похожий вариант на других данных.", "Назвал свою ошибку и проверку, которая её находит.",
                                       "Подтвердил локальную практику файлами и фактическим выводом."]
    /// the course lesson steps that are scored, and those answered by choosing (LS_QUIZ, LS_COURSE_QUIZ)
    public static let courseScored: Set<String> = ["predict", "choice", "input", "task", "matching", "sorting", "fill-blanks", "table"]
    public static let courseQuiz: Set<String> = ["choice", "survey", "sorting", "matching", "fill-blanks", "table"]

    public static func dkey(_ n: Int, _ i: Int) -> String { "w\(n)d\(i + 1)" }

    public static func maxHint(_ a: String, _ b: String) -> String {
        (hintOrder.firstIndex(of: a) ?? -1) >= (hintOrder.firstIndex(of: b) ?? -1) ? a : b
    }

    static func hintIndex(_ h: JSONValue?) -> Int {
        let s = JS.truthy(h) ? (h?.string ?? "") : "H0"
        return hintOrder.firstIndex(of: s) ?? -1
    }

    // MARK: reading the records and the material

    var notes: JSONValue { state["notes"] ?? .emptyObject }
    func note(_ section: String, _ key: String) -> JSONValue? { notes[section]?[key] }
    func day(_ id: String) -> JSONValue? { state["days"]?[id] }
    func task(_ id: String) -> JSONValue? { state["tasks"]?[id] }

    public func week(_ n: Int) -> JSONValue? { content[n] }
    public func lessonData(_ n: Int, _ i: Int) -> JSONValue? { content[n]?["days"]?.array.flatMap { i < $0.count ? $0[i] : nil } }
    public func version(_ n: Int) -> String { JS.text(content[n]?["version"]) }

    static func list(_ v: JSONValue?) -> [JSONValue] { v?.array ?? [] }
    static func count(_ v: JSONValue?) -> Int { v?.array?.count ?? 0 }

    /// the day's tasks from easy to hard (orderedTasks)
    public static func orderedTasks(_ L: JSONValue) -> [JSONValue] {
        list(L["tasks"]).enumerated().sorted { a, b in
            let la = JS.number(a.element["level"]), lb = JS.number(b.element["level"])
            let x = la.isNaN || la == 0 ? 0 : la, y = lb.isNaN || lb == 0 ? 0 : lb
            return x != y ? x < y : a.offset < b.offset
        }.map(\.element)
    }

    /// the day's tasks and the project's task (lessonTasks)
    public static func lessonTasks(_ L: JSONValue) -> [JSONValue] {
        var t = list(L["tasks"])
        if let p = L["project"]?["task"], JS.truthy(p) { t.append(p) }
        return t
    }

    public static func taskId(_ n: Int, _ i: Int, _ t: JSONValue) -> String { dkey(n, i) + "t" + JS.text(t["id"]) }

    public static func taskName(_ t: JSONValue, _ k: Int) -> String {
        var s = (JS.truthy(t["exam"]) ? "Контрольная" : "Задача") + " \(k + 1)"
        if let l = t["level"]?.int, let name = levelNames[l] { s += " · " + name.lowercased() }
        return s
    }

    // MARK: the course lessons of weeks 1–6

    public static func courseKey(_ lesson: String, _ step: String) -> String { lesson + ":" + step }

    public func courseRecord(_ lesson: String, _ step: String) -> JSONValue { note("st", Self.courseKey(lesson, step)) ?? .emptyObject }

    /// stStats(): solved tasks and questions of these lessons, their totals, tasks without hints, the highest hint
    public func courseStats(_ ids: [String]) -> CourseCount {
        let set = Set(ids)
        var r = CourseCount()
        for (k, v) in notes["st"]?.object ?? [:] {
            guard let c = k.firstIndex(of: ":") else { continue }
            let id = String(k[..<c]), sid = String(k[k.index(after: c)...])
            guard set.contains(id) else { continue }
            if sid.first == "t" && JS.truthy(v["n"]) {
                r.hint = Self.maxHint(r.hint, "H" + JSONValue.format(JS.truthy(v["h"]) ? JS.number(v["h"]) : 0))
                if JS.truthy(v["ok"]) { r.t += 1; if !JS.truthy(v["h"]) { r.h0 += 1 } }
            } else if sid.first == "q" && JS.truthy(v["ok"]) { r.q += 1 }
        }
        if let m = index?.meta {
            r.known = true
            for id in ids { r.tt += m[id]?.tasks ?? 0; r.qt += m[id]?.questions ?? 0 }
        }
        return r
    }

    /// stepikCount(): by lesson numbers ("2.1")
    public func courseCount(_ nums: [String]) -> CourseCount { courseStats(nums.map(LessonsIndex.id)) }

    // MARK: steps of a day

    /// STEPS(n, i)
    public func steps(_ n: Int, _ i: Int) -> [LessonStep] {
        let L = lessonData(n, i)
        func s(_ k: String, _ name: String, _ kind: StepKind, q: Int? = nil, t: JSONValue? = nil) -> LessonStep {
            LessonStep(key: k, name: name, kind: kind, question: q, task: t)
        }
        if let L, Self.count(L["stepik"]) > 0 {
            var out = [s("stepik", "Курс Stepik", .code)]
            if let p = L["project"], JS.truthy(p) {
                out.append(s(i == 4 ? "boss" : "project", i == 4 ? "Итоговый проект" : "Проект", JS.truthy(p["task"]) ? .code : .text))
            }
            out.append(s("log", "Журнал дня", .log))
            return out
        }
        var st = [s("warm", "Разминка", .text)]
        guard let L else {
            // no material for this week: the plan's steps (the curriculum has no interview list)
            st.append(s("theory", "Конспект", .text))
            st.append(s("practice", "Практика", .text))
            st.append(i == 4 ? s("boss", "Босс", .text) : s("project", "Проект", .text))
            st.append(s("log", "Журнал", .log))
            return st
        }
        st.append(s("theory", "Конспект", .text))
        for k in 0..<Self.count(L["quiz"]) { st.append(s("q\(k + 1)", "Вопрос \(k + 1)", .quiz, q: k)) }
        for (k, t) in Self.orderedTasks(L).enumerated() {
            st.append(s("t" + JS.text(t["id"]), Self.taskName(t, k), t["kind"] == .string("answer") ? .quiz : .code, t: t))
        }
        if let p = L["project"], JS.truthy(p) {
            st.append(s(i == 4 ? "boss" : "project", i == 4 ? "Итоговый проект" : "Проект", JS.truthy(p["task"]) ? .code : .text))
        }
        if Self.count(L["interview"]) > 0 { st.append(s("iv", "Собеседование", .text)) }
        st.append(s("log", "Журнал", .log))
        return st
    }

    /// quizMarks(): per question 0 — not answered, 1 — right at once, 2 — right after a wrong try, 3 — wrong so far
    public func quizMarks(_ n: Int, _ id: String) -> [Int] {
        guard let r = state["quiz"]?[id], JS.truthy(r), content[n] != nil, JS.text(r["ver"]) == version(n),
              let qs = r["qs"]?.array else { return [] }
        return qs.map { Int(JS.number($0)) }
    }

    /// quizRec() of the open lesson: the test record of this material version
    public func quizRecord(_ n: Int, _ i: Int) -> JSONValue? {
        guard let r = state["quiz"]?[Self.dkey(n, i)], JS.truthy(r), JS.text(r["ver"]) == version(n) else { return nil }
        return r
    }

    /// stepState(n, i, k)
    public func stepState(_ n: Int, _ i: Int, _ k: String) -> StepState {
        let id = Self.dkey(n, i), d = day(id), seen = JS.truthy(note("seen", id + ":" + k))
        if k == "warm" { return seen || JS.truthy(note("recall", id)) ? .done : .none }
        if k == "theory" || k == "iv" { return seen ? .done : .none }
        if k == "stepik" {
            if JS.truthy(d?["completed"]) && d?["docs"] == .string("Stepik") { return .done }
            let L = lessonData(n, i)
            let c = courseCount(Self.list(L?["stepik"]).compactMap(\.string))
            let ans = JS.text(note("iv", id)).trimmingCharacters(in: .whitespacesAndNewlines)
            let iv = JS.truthy(d?["completed"]) || !(n <= 6 && Self.count(L?["interview"]) > 0) || (!ans.isEmpty && JS.truthy(note("ai", id + ":iv")))
            return c.total > 0 && c.solved >= c.total && iv ? .done : c.solved > 0 || !ans.isEmpty ? .part : .none
        }
        if k == "log" { return JS.truthy(d?["completed"]) ? .done : JS.truthy(d) || JS.truthy(note("journal", id)) ? .part : .none }
        if k.range(of: #"^q\d+$"#, options: .regularExpression) != nil, let q = Int(k.dropFirst()) {
            let m = quizMarks(n, id), s = q - 1 < m.count && q >= 1 ? m[q - 1] : 0
            return s == 1 || s == 2 ? .done : s == 3 ? .part : .none
        }
        if Self.isTaskKey(k) {
            let t = task(id + k)
            return JS.truthy(t?["passed"]) ? .done : JS.truthy(t) ? .part : .none
        }
        let ticks = Self.list(note("steps", id))
        let anyTick = ticks.contains { JS.truthy($0) }
        guard let L = lessonData(n, i) else { return JS.truthy(d?["completed"]) ? .done : seen ? .part : .none }
        let project = L["project"]
        if !JS.truthy(project?["task"]) {
            let steps = Self.list(project?["steps"])
            let all = JS.truthy(project) && steps.indices.allSatisfy { $0 < ticks.count && JS.truthy(ticks[$0]) }
            return all ? .done : anyTick ? .part : .none
        }
        let p = task(id + "tp")
        return JS.truthy(p?["passed"]) ? .done : JS.truthy(p) || anyTick ? .part : .none
    }

    /// t01…t19 and tb1…tb9
    static func isTaskKey(_ k: String) -> Bool {
        k.range(of: #"^t(0[1-9]|1[0-9]|b[1-9])$"#, options: .regularExpression) != nil
    }

    public struct Progress: Equatable, Sendable {
        public let done: Int
        public let total: Int
        public let state: StepState
    }

    public func progress(_ n: Int, _ i: Int) -> Progress {
        let st = steps(n, i).map { stepState(n, i, $0.key) }
        let completed = JS.truthy(day(Self.dkey(n, i))?["completed"])
        return Progress(done: st.filter { $0 == .done }.count, total: st.count,
                        state: completed ? .done : st.contains { $0 != .none } ? .part : .none)
    }

    /// lessonPoints(): one point for each question and task solved, and the course lessons' tasks and questions
    public func points(_ n: Int, _ i: Int) -> (got: Int, max: Int) {
        let st = steps(n, i).filter { ($0.kind == .quiz || $0.kind == .code) && $0.key != "stepik" }
        var got = st.filter { stepState(n, i, $0.key) == .done }.count, max = st.count
        if let L = lessonData(n, i), let nums = L["stepik"]?.array {
            let c = courseCount(nums.compactMap(\.string))
            got += c.solved
            max += c.known ? c.total : c.solved
        }
        return (got, max)
    }

    /// resumeStep(): the first step that is not done yet
    public func resume(_ n: Int, _ i: Int) -> Int {
        steps(n, i).firstIndex { stepState(n, i, $0.key) != .done } ?? 0
    }

    // MARK: what is left before the day counts

    /// lessonGate(id) of the site served on the web (Python and the AI available): "" — the day can be recorded
    public func gate(_ n: Int, _ i: Int) -> String {
        let id = Self.dkey(n, i)
        guard let L = lessonData(n, i) else { return "" }
        var miss = steps(n, i).filter { s in
            s.key.range(of: #"^t(0\d|1\d|b\d)$"#, options: .regularExpression) != nil
                && !JS.truthy(task(Self.taskId(n, i, s.task ?? .emptyObject))?["passed"])
        }.map(\.name)
        if let nums = L["stepik"]?.array, !nums.isEmpty {
            let names = nums.compactMap(\.string)
            let c = courseCount(names)
            if !c.known { miss.append("уроки курса \(names.joined(separator: ", "))") }
            else if c.t + c.q < c.tt + c.qt { miss.append("уроки курса \(names.joined(separator: ", ")) (решено \(c.solved) из \(c.total))") }
        }
        if let pt = L["project"]?["task"], JS.truthy(pt) {
            let pid = Self.taskId(n, i, pt)
            if !JS.truthy(task(pid)?["passed"]) { miss.append("шаг проекта Pulse Lite") }
            else if note("ai", pid)?["v"] != .string("верно") { miss.append("проверка шага проекта ИИ (нужно «верно»)") }
        }
        if n <= 6 && Self.count(L["interview"]) > 0 {
            if JS.text(note("iv", id)).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { miss.append("ответы на вопросы собеседования") }
            else if !JS.truthy(note("ai", id + ":iv")) { miss.append("проверка ответов собеседования ИИ") }
        }
        let ticks = Self.list(note("steps", id))
        func ticked(_ k: Int) -> Bool { k < ticks.count && JS.truthy(ticks[k]) }
        let projectSteps = Self.count(L["project"]?["steps"])
        if miss.isEmpty && n >= 7 && !(0..<projectSteps).allSatisfy(ticked) {
            return "Подтверди шаги локального проекта: файлы, проверки и объяснение. Браузерная модель не проверяет настоящий сервер, БД или контейнер."
        }
        if miss.isEmpty && Self.lessonTasks(L).contains(where: { Self.hintIndex(task(Self.taskId(n, i, $0))?["hint"]) >= 3 }) {
            if !(0..<Self.recoverySteps.count).allSatisfy({ ticked(projectSteps + $0) }) {
                return "После H3/H4 выполни пять шагов самостоятельной проверки в проекте."
            }
        }
        return miss.isEmpty ? "" : "Занятие засчитается, когда будет сделано всё. Осталось: \(miss.joined(separator: ", "))."
    }

    /// siteResults(n, i) of the open lesson
    public func results(_ n: Int, _ i: Int) -> DayResults {
        var r = DayResults()
        guard let L = lessonData(n, i) else { return r }
        if let nums = L["stepik"]?.array {
            let names = nums.compactMap(\.string)
            r.nums = names
            r.course = courseCount(names)
        }
        let list = Self.lessonTasks(L).map { t -> (id: String, kind: String) in
            let kind = t["id"] == .string("p") ? "p" : JS.truthy(t["level"]) ? "l" + JS.text(t["level"]) : JS.truthy(t["bonus"]) ? "b" : "c"
            return (Self.taskId(n, i, t), kind)
        }
        func of(_ k: String) -> [String] { list.filter { $0.kind == k }.map(\.id) }
        func solved(_ xs: [String]) -> Int { xs.filter { JS.truthy(task($0)?["passed"]) }.count }
        let core = of("c"), extra = of("b"), proj = of("p")
        r.quiz = quizRecord(n, i)
        r.core = solved(core); r.coreTotal = core.count
        r.extra = solved(extra); r.extraTotal = extra.count
        r.lv = (1...3).map { [solved(of("l\($0)")), of("l\($0)").count] }
        r.project = proj.isEmpty ? nil : solved(proj) > 0
        let taskHint = list.reduce("H0") { Self.maxHint($0, JS.truthy(task($1.id)?["hint"]) ? JS.text(task($1.id)?["hint"]) : "H0") }
        r.hint = Self.maxHint(taskHint, r.course?.hint ?? "H0")
        r.any = r.quiz != nil || list.contains { JS.truthy(task($0.id)) } || (r.course?.solved ?? 0) > 0
        return r
    }

    static func ofTotal(_ a: Int, _ b: Int?) -> String { b.map { "\(a) из \($0)" } ?? String(a) }

    public static func courseLine(_ r: DayResults) -> String {
        guard let c = r.course, let nums = r.nums else { return "" }
        return "уроки курса \(nums.joined(separator: ", ")) — задачи \(c.known ? "\(c.t) из \(c.tt)" : String(c.t)), вопросы \(c.known ? "\(c.q) из \(c.qt)" : String(c.q))"
    }

    public static func tasksLine(_ r: DayResults) -> String {
        let anyLevel = r.lv.contains { $0[1] > 0 }
        if r.course != nil && !anyLevel && r.core == 0 { return courseLine(r) }
        if anyLevel {
            return r.lv.enumerated().compactMap { k, x -> String? in
                guard x[1] > 0 else { return nil }
                let name = ["лёгкие", "средние", x[1] == 1 ? "сложная" : "сложные"][k]
                return "\(name) \(x[0]) из \(x[1])"
            }.joined(separator: ", ")
        }
        return "обязательные — \(ofTotal(r.core, r.coreTotal))"
    }

    public static func allLevels(_ r: DayResults) -> Bool {
        r.lv.contains { $0[1] > 0 } && r.lv.allSatisfy { $0[0] == $0[1] } && r.core == (r.coreTotal ?? r.core) && r.extra == (r.extraTotal ?? r.extra)
    }

    /// the line «Подставить в журнал» adds to the checks (fillEvidence)
    public static func evidenceLine(_ r: DayResults) -> String {
        var s = "Автопроверка на сайте: "
        if let q = r.quiz { s += "тест \(JSONValue.format(JS.number(q["best"])))% (с первой попытки \(JSONValue.format(JS.number(q["first"]))))%)" }
        else { s += "тест не пройден" }
        s += "; "
        if r.course != nil { s += courseLine(r) + "; " }
        if r.lv.contains(where: { $0[1] > 0 }) { s += "задачи — \(tasksLine(r))\(allLevels(r) ? " (все тесты пройдены)" : "")" }
        else { s += "обязательные задачи — решено \(ofTotal(r.core, r.coreTotal))\((r.coreTotal ?? 0) > 0 && r.core == r.coreTotal ? " (все тесты пройдены)" : "")" }
        if (r.extraTotal ?? 0) > 0 || r.extra > 0 { s += "; дополнительные — \(ofTotal(r.extra, r.extraTotal))" }
        if let p = r.project { s += "; проект Pulse Lite — \(p ? "тесты пройдены" : "не пройден")" }
        s += r.hint == "H0" ? "; без подсказок" : "; подсказки до " + r.hint
        return s + "."
    }

    // MARK: the days the site records by itself

    func minutesFor(_ id: String) -> String {
        let t = JS.number(note("time", id)), p = JS.number(state["plan"]?[today]) * 60
        if t > 0 { return JSONValue.format(min(1440, t)) }
        return p > 0 ? JSONValue.format(p) : ""
    }

    /// autoComplete(): days whose tasks, project and course lessons are all done are recorded at once, as on the site.
    /// Returns the recorded days, and the weeks whose material is needed to decide about more days.
    @discardableResult
    public mutating func autoComplete() -> (done: [String], needWeeks: [Int]) {
        var by: [String: [String]] = [:]
        if let index { for s in index.sections { for l in s.lessons { for d in l.days { by[d, default: []].append(l.ready ?? "") } } } }
        var done: [String] = [], need: [Int] = []
        for w in plan.weeks {
            for i in 0..<5 {
                let id = Self.dkey(w.n, i), ids = by[id]
                if JS.truthy(day(id)?["completed"]) { continue }
                if content[w.n] == nil {
                    if let ids {
                        let c = courseStats(ids)
                        if c.tt + c.qt > 0 && c.t + c.q >= c.tt + c.qt && !need.contains(w.n) { need.append(w.n) }
                    }
                    continue
                }
                guard let L = lessonData(w.n, i), gate(w.n, i).isEmpty else { continue }
                if Self.count(L["stepik"]) > 0 && ids == nil { continue }
                let prev = day(id) ?? .emptyObject
                let c = ids.map(courseStats)
                let nums = (ids ?? []).compactMap { index?.meta[$0]?.num }.joined(separator: ", ")
                let pt = L["project"]?["task"]
                let pid = JS.truthy(pt) ? Self.taskId(w.n, i, pt!) : nil
                let pr = pid.flatMap { task($0) }.flatMap { JS.truthy($0) ? $0 : nil }
                let tasks = Self.lessonTasks(L).compactMap { t -> JSONValue? in
                    let r = task(Self.taskId(w.n, i, t)); return JS.truthy(r) ? r : nil
                }
                let hint = tasks.reduce(c?.hint ?? "H0") { Self.maxHint($0, JS.truthy($1["hint"]) ? JS.text($1["hint"]) : "H0") }
                let set = Set(ids ?? [])
                let fromStepik = ids != nil && pr == nil && (notes["st"]?.object ?? [:]).filter { k, v in
                    guard JS.truthy(v["ok"]), let c = k.firstIndex(of: ":") else { return false }
                    return set.contains(String(k[..<c]))
                }.allSatisfy { JS.truthy($0.value["sp"]) }
                var proj = ""
                if let pr {
                    let a = JS.number(pr["attempts"])
                    proj = " Шаг проекта «\(JS.text(L["project"]?["title"]))» — тесты пройдены\(a > 1 ? " с \(JSONValue.format(a))-й попытки" : " с первой попытки"), проверка ИИ: верно."
                }
                var rec = prev
                func keep(_ k: String, _ fallback: @autoclosure () -> String) {
                    rec[k] = JS.truthy(prev[k]) ? prev[k]! : .string(fallback())
                }
                let pd = JS.text(prev["date"])
                rec["date"] = .string(!pd.isEmpty && !JS.less(today, pd) ? pd : today)
                keep("minutes", minutesFor(id))
                rec["independence"] = prev["independence"].flatMap { $0.isNull ? nil : $0 } ?? .string("")
                keep("hint", hint)
                if let o = prev["outcome"]?.string, JS.trimmedLength(o) >= 10 { rec["outcome"] = .string(o) }
                else if let c {
                    rec["outcome"] = .string(fromStepik
                        ? "Уроки курса \(nums) пройдены на Stepik: задач \(c.tt), вопросов \(c.qt)."
                        : "Решены все задачи и вопросы уроков курса \(nums): задач \(c.tt), вопросов \(c.qt).\(proj) Засчитано автоматически.")
                } else { rec["outcome"] = .string("Решены все задачи занятия.\(proj) Засчитано автоматически.") }
                keep("evidence", fromStepik ? "Решения приняты на Stepik: уроки курса \(nums)"
                     : ids != nil ? "Решения на сайте: уроки курса \(nums)\(pr != nil ? ", шаг проекта Pulse Lite" : "")"
                     : "Решения задач и проекта на сайте (\(id))")
                keep("tests", c.map { "Автопроверка на сайте: задачи \($0.t) из \($0.tt), вопросы \($0.q) из \($0.qt); без подсказок \($0.h0)." }
                     ?? "Автопроверка на сайте: решено задач \(tasks.filter { JS.truthy($0["passed"]) }.count).")
                keep("error", "")
                keep("commit", "")
                keep("docs", fromStepik ? "Stepik" : "")
                keep("decision", "двигаться дальше")
                rec["completed"] = .bool(true)
                rec["auto"] = .bool(true)
                state["days"]?[id] = rec
                done.append(id)
            }
        }
        return (done, need)
    }

    /// What persist() of the site does after every change: the days that now count, and the worlds whose
    /// conditions no longer hold lose the «passed» mark (reconcilePassed).
    @discardableResult
    public mutating func settle() -> (done: [String], needWeeks: [Int]) {
        let r = autoComplete()
        let rules = PythonRules(state: state, today: today)
        for p in plan.phases where JS.truthy(state["passed"]?[String(p.id)]) && !rules.passedWorlds.contains(p.id) {
            state["passed"]?[String(p.id)] = .bool(false)
        }
        return r
    }
}

// MARK: - changes, written as the site writes them

extension String {
    /// s.slice(0, n) of JavaScript: at most n UTF-16 units
    public func jsPrefix(_ n: Int) -> String {
        let u = Array(utf16)
        return u.count <= n ? self : String(decoding: u[0..<n], as: UTF16.self)
    }
}

public enum CheckResult: Equatable, Sendable {
    /// nothing was written: the reason, in the site's words
    case refused(String)
    case right
    case wrong
}

extension PythonCourse {
    /// normOut(): lines without spaces at their ends, without empty lines at the ends
    public static func normOut(_ s: String) -> String {
        s.replacingOccurrences(of: "\r", with: "").components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }

    mutating func setNote(_ section: String, _ key: String, _ value: JSONValue?) {
        if state["notes"] == nil { state["notes"] = .emptyObject }
        if state["notes"]?[section] == nil { state["notes"]?[section] = .emptyObject }
        state["notes"]?[section]?[key] = value
    }

    mutating func setTask(_ id: String, _ value: JSONValue) {
        if state["tasks"] == nil { state["tasks"] = .emptyObject }
        state["tasks"]?[id] = value
    }

    /// setPlan(h): study hours for today, needed before the quest starts
    public mutating func setPlan(_ hours: Int) -> CheckResult {
        let p = Site.rules.plan
        guard hours >= p.min && hours <= p.max else { return .refused("Часы — целое число от \(p.min) до \(p.max).") }
        if state["plan"] == nil { state["plan"] = .emptyObject }
        state["plan"]?[today] = .number(Double(hours))
        return .right
    }

    /// «Сделать текущей»: the week chosen by hand (the date never moves it)
    public mutating func setActiveWeek(_ n: Int) {
        guard (1...44).contains(n) else { return }
        state["activeWeek"] = .number(Double(n))
    }

    public func planHours() -> Int { Int(JS.number(state["plan"]?[today]).isNaN ? 0 : JS.number(state["plan"]?[today])) }

    /// markSeen(n, i, k): an opened step
    public mutating func markSeen(_ n: Int, _ i: Int, _ k: String) {
        let key = Self.dkey(n, i) + ":" + k
        guard !JS.truthy(note("seen", key)) else { return }
        guard key.range(of: #"^w([1-9]|[1-3][0-9]|4[0-4])d[1-5]:(warm|theory|quiz|practice|stepik|project|boss|iv|log|q\d{1,2}|t(0[1-9]|1[0-9]|b[1-9]))$"#,
                        options: .regularExpression) != nil else { return }
        setNote("seen", key, .bool(true))
    }

    /// the warm-up answers (recallInput)
    public mutating func setRecall(_ n: Int, _ i: Int, _ text: String) {
        let v = text.jsPrefix(5000)
        setNote("recall", Self.dkey(n, i), v.isEmpty ? nil : .string(v))
    }

    /// written interview answers
    public mutating func setInterview(_ n: Int, _ i: Int, _ text: String) {
        let v = text.jsPrefix(5000)
        setNote("iv", Self.dkey(n, i), v.isEmpty ? nil : .string(v))
    }

    /// a project step tick (projectStep)
    public mutating func setProjectStep(_ n: Int, _ i: Int, _ k: Int, _ on: Bool) {
        let id = Self.dkey(n, i)
        var list = Self.list(note("steps", id))
        while list.count <= k { list.append(.null) }
        list[k] = .bool(on)
        setNote("steps", id, .array(list.map { .bool($0 == .bool(true)) }))
    }

    /// the code in a task's editor (editorInput)
    public mutating func setCode(_ taskId: String, _ code: String) {
        setNote("code", taskId, .string(code.jsPrefix(5000)))
    }

    public func code(_ n: Int, _ i: Int, _ t: JSONValue) -> String {
        let id = Self.taskId(n, i, t)
        if let c = note("code", id)?.string { return c }
        if let c = task(id)?["code"]?.string { return c }
        return JS.text(t["starter"])
    }

    /// checkQuestion(k): the answer to a test question — the text of the output, or the numbers of the chosen options
    public mutating func answerQuestion(_ n: Int, _ i: Int, _ k: Int, text: String = "", picked: [Int] = []) -> CheckResult {
        guard let L = lessonData(n, i), let quiz = L["quiz"]?.array, k < quiz.count else { return .refused("Нет вопроса.") }
        let x = quiz[k], id = Self.dkey(n, i), kind = x["t"]?.string ?? "one"
        let ok: Bool
        if kind == "out" {
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .refused("Сначала напиши ответ.") }
            ok = Self.list(x["a"]).contains { Self.normOut(Self.plain($0)) == Self.normOut(text) }
        } else {
            guard !picked.isEmpty else { return .refused("Сначала выбери ответ.") }
            if kind == "one" { ok = picked.count == 1 && Double(picked[0]) == JS.number(x["a"]) }
            else {
                let a = Self.list(x["a"]).map { JS.number($0) }
                ok = picked.count == a.count && a.allSatisfy { v in picked.contains { Double($0) == v } }
            }
        }
        let prev = quizRecord(n, i)
        var qs = (0..<quiz.count).map { j -> Int in
            let v = prev?["qs"]?.array.flatMap { j < $0.count ? $0[j] : nil }
            return JS.truthy(v) ? Int(JS.number(v)) : 0
        }
        let was = qs[k]
        qs[k] = ok ? (was == 0 ? 1 : was == 3 ? 2 : was) : (was == 1 || was == 2 ? was : 3)
        let len = Double(qs.count)
        let right = Double(qs.filter { $0 == 1 || $0 == 2 }.count), pct = Self.jsRound(right / len * 100)
        let prevBest = prev?["best"].map { $0.isNull ? 0 : JS.number($0) } ?? 0
        let rec: JSONValue = .object([
            "first": .number(Self.jsRound(Double(qs.filter { $0 == 1 }.count) / len * 100)),
            "best": .number(max(prevBest, pct)),
            "last": .number(pct),
            "attempts": .number((JS.truthy(prev?["attempts"]) ? JS.number(prev?["attempts"]) : 0) + 1),
            "date": .string(today),
            "ver": .string(version(n)),
            "qs": .array(qs.map { .number(Double($0)) }),
        ])
        if state["quiz"] == nil { state["quiz"] = .emptyObject }
        state["quiz"]?[id] = rec
        return ok ? .right : .wrong
    }

    /// String(a) of JavaScript for an answer from the material
    public static func plain(_ v: JSONValue) -> String {
        switch v {
        case .string(let s): return s
        case .number(let d): return JSONValue.format(d)
        case .bool(let b): return b ? "true" : "false"
        case .null: return "null"
        default: return v.serialized()
        }
    }

    /// answerOk(text, t): predicted output, numbers computed on paper, error names — checked without running code
    public static func answerOk(_ text: String, _ t: JSONValue) -> Bool {
        let lines = text.replacingOccurrences(of: "\r", with: "").components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        let mode = t["mode"]?.string
        if mode == "exact" {
            let want = normOut(plain(t["answer"] ?? .string(""))).components(separatedBy: "\n")
            return lines.count == want.count && zip(lines, want).allSatisfy { $0 == $1 }
        }
        if mode == "numbers" {
            let want = normOut(plain(t["answer"] ?? .string(""))).components(separatedBy: "\n").map(Self.words)
            guard lines.count == want.count else { return false }
            return zip(lines, want).allSatisfy { l, w in
                let got = Self.words(l.replacingOccurrences(of: ",", with: "."))
                return got.count == w.count && zip(got, w).allSatisfy { x, y in
                    let a = JS.number(.string(x)), b = JS.number(.string(y))
                    return a.isFinite && abs(a - b) <= 1e-6 * Swift.max(1, abs(b))
                }
            }
        }
        if mode == "keywords" {
            let keys = list(t["answer"])
            return lines.count >= keys.count && keys.enumerated().allSatisfy { k, ws in
                list(ws).contains { lines[k].lowercased().contains(plain($0).lowercased()) }
            }
        }
        return false
    }

    /// split(/\s+/) of JavaScript on a trimmed line
    static func words(_ s: String) -> [String] {
        s.isEmpty ? [""] : s.split(whereSeparator: { $0.isWhitespace }).map(String.init)
    }

    static func blankTask() -> JSONValue {
        .object(["passed": .bool(false), "attempts": .number(0), "hint": .string("H0"), "code": .string(""), "date": .string("")])
    }

    /// lvlOf(prev, t, ok): the task level goes into the record when the task is solved for the first time
    static func level(_ prev: JSONValue, _ t: JSONValue, _ ok: Bool) -> JSONValue? {
        if JS.truthy(prev["lvl"]) { return prev["lvl"] }
        if ok && !JS.truthy(prev["passed"]) && JS.truthy(t["level"]) && t["id"] != .string("p") { return t["level"] }
        return nil
    }

    /// checkAnswer(id): a task answered in words or numbers
    public mutating func answerTask(_ n: Int, _ i: Int, _ t: JSONValue, _ text: String) -> CheckResult {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .refused("Сначала впиши ответ.") }
        let id = Self.taskId(n, i, t), ok = Self.answerOk(text, t)
        let prev = task(id).flatMap { JS.truthy($0) ? $0 : nil } ?? Self.blankTask()
        var rec: [String: JSONValue] = [
            "passed": .bool(JS.truthy(prev["passed"]) || ok),
            "attempts": .number(JS.number(prev["attempts"]) + 1),
            "hint": JS.truthy(prev["hint"]) ? prev["hint"]! : .string("H0"),
            "code": .string(text.jsPrefix(5000)),
            "date": .string(today),
        ]
        if let l = Self.level(prev, t, ok) { rec["lvl"] = l }
        setTask(id, .object(rec))
        return ok ? .right : .wrong
    }

    /// what checkTask(id) writes after the tests ran: all — every test passed; nil — the run stopped (time out, error)
    public mutating func recordTaskRun(_ n: Int, _ i: Int, _ t: JSONValue, code: String, allPassed: Bool?) {
        let id = Self.taskId(n, i, t)
        let prev = task(id).flatMap { JS.truthy($0) ? $0 : nil } ?? Self.blankTask()
        guard let all = allPassed else {
            var rec = prev
            rec["attempts"] = .number(JS.number(prev["attempts"]) + 1)
            rec["code"] = .string(code.jsPrefix(5000))
            rec["date"] = .string(today)
            setTask(id, rec)
            return
        }
        var rec: [String: JSONValue] = [
            "passed": .bool(JS.truthy(prev["passed"]) || all),
            "attempts": .number(JS.number(prev["attempts"]) + 1),
            "hint": JS.truthy(prev["hint"]) ? prev["hint"]! : .string("H0"),
            "code": .string(code.jsPrefix(5000)),
            "date": .string(today),
        ]
        if let l = Self.level(prev, t, all) { rec["lvl"] = l }
        if JS.truthy(prev["sd"]) { rec["sd"] = prev["sd"] } else if all && !JS.truthy(prev["passed"]) { rec["sd"] = .string(today) }
        setTask(id, .object(rec))
    }

    public func taskRecord(_ n: Int, _ i: Int, _ t: JSONValue) -> JSONValue? {
        task(Self.taskId(n, i, t)).flatMap { JS.truthy($0) ? $0 : nil }
    }

    /// showHint(id, level): the next hint, only after an own attempt and in order; H4 opens the solution
    public mutating func openHint(_ n: Int, _ i: Int, _ t: JSONValue, level: Int, code: String) -> CheckResult {
        let id = Self.taskId(n, i, t)
        let prev = task(id).flatMap { JS.truthy($0) ? $0 : nil } ?? Self.blankTask()
        guard JS.truthy(prev["attempts"]), level == Self.hintIndex(prev["hint"]) + 1, (1...4).contains(level) else {
            return .refused("Сначала своя попытка, затем следующий уровень подсказки.")
        }
        var rec = prev
        rec["hint"] = .string(Self.maxHint(JS.truthy(prev["hint"]) ? JS.text(prev["hint"]) : "H0", "H\(level)"))
        let c = code.jsPrefix(5000)
        rec["code"] = c.isEmpty ? prev["code"] : .string(c)
        setTask(id, rec)
        return .right
    }

    // MARK: the journal of a day

    public struct Journal: Equatable, Sendable {
        /// the text fields of the form, by name (journalFields)
        public var values: [String: String] = [:]
        public var completed = false
        public init() { values["decision"] = "двигаться дальше" }

        public init(_ v: JSONValue?) {
            for f in PythonCourse.journalFields { values[f] = v?[f].map(PythonCourse.plain) ?? "" }
            completed = v?["completed"] == .bool(true)
        }

        public subscript(_ f: String) -> String {
            get { values[f] ?? "" }
            set { values[f] = newValue }
        }

        var json: JSONValue {
            var o: [String: JSONValue] = [:]
            for f in PythonCourse.journalFields { o[f] = .string(self[f]) }
            o["completed"] = .bool(completed)
            return .object(o)
        }
    }

    /// the journal form as logHtml() fills it: the saved record with the draft over it, today's date by default
    public func journal(_ n: Int, _ i: Int) -> (form: Journal, draft: Bool, saved: JSONValue?) {
        let id = Self.dkey(n, i), saved = day(id), draft = note("journal", id)
        var merged = saved?.object ?? [:]
        for (k, v) in draft?.object ?? [:] { merged[k] = v }
        var f = Journal(.object(merged))
        if f["date"].isEmpty { f["date"] = today }
        if !Self.decisions.contains(f["decision"]) { f["decision"] = Self.decisions[0] }
        if !["", "0", "1", "2", "3", "4"].contains(f["independence"]) { f["independence"] = "" }
        if !["", "H0", "H1", "H2", "H3", "H4"].contains(f["hint"]) { f["hint"] = "" }
        return (f, JS.truthy(draft), saved)
    }

    /// a draft of the form, kept with the records while it is typed
    public mutating func saveJournalDraft(_ n: Int, _ i: Int, _ f: Journal) {
        setNote("journal", Self.dkey(n, i), f.json)
    }

    /// the «Сохранить запись» button: the same checks as the site, then the record replaces the old one
    public mutating func saveJournal(_ n: Int, _ i: Int, _ form: Journal) -> CheckResult {
        let id = Self.dkey(n, i)
        var f = form
        f["minutes"] = f["minutes"].trimmingCharacters(in: .whitespaces)
        let minutes = JS.number(.string(f["minutes"]))
        // the site's form allows only such minutes; the records with others are refused by the site
        if !f["minutes"].isEmpty && (minutes.isNaN || minutes != minutes.rounded() || minutes < 0 || minutes > 1440) {
            return .refused("Минуты — целое число от 0 до 1440.")
        }
        if f.completed {
            let date = f["date"]
            let fieldsOk = StudyDate.isValid(date) && !JS.less(today, date) && minutes > 0 && minutes <= 1440
                && JS.trimmedLength(f["outcome"]) >= 10 && JS.trimmedLength(f["evidence"]) >= 2 && JS.trimmedLength(f["tests"]) >= 5
                && !f["hint"].isEmpty && !f["independence"].isEmpty
            if !fieldsOk {
                return .refused("Для выполненного занятия укажи прошедшую/сегодняшнюю дату, минуты, результат, код/файл, проверки, помощь и самостоятельность.")
            }
            if JS.number(.string(f["independence"])) < 2 {
                return .refused("Скопированный или непонятый код не подтверждает освоение. Сохрани черновик, повтори без примера и подтверди самостоятельность минимум 2.")
            }
            if !JS.truthy(day(id)?["completed"]) {
                let g = gate(n, i)
                if !g.isEmpty { return .refused(g) }
            }
        }
        if !f["date"].isEmpty && !StudyDate.isValid(f["date"]) { return .refused("Проверь дату.") }
        setNote("journal", id, nil)
        if state["days"] == nil { state["days"] = .emptyObject }
        state["days"]?[id] = f.json
        return .right
    }

    // MARK: course lessons (weeks 1–6)

    /// lsSet(): the patch over the step's record; a new record starts as the site's validate() completes it
    mutating func setCourse(_ lesson: String, _ step: String, _ patch: [String: JSONValue]) {
        var rec = note("st", Self.courseKey(lesson, step))?.object ?? ["ok": .bool(false), "n": .number(0), "h": .number(0)]
        for (k, v) in patch { rec[k] = v }
        setNote("st", Self.courseKey(lesson, step), .object(rec))
    }

    /// lsMarkRead(): theory and playground count as read when opened
    public mutating func markCourseRead(_ lesson: String, _ step: JSONValue) {
        let type = step["type"]?.string ?? "", sid = JS.text(step["id"])
        guard ["theory", "html", "playground"].contains(type), !JS.truthy(courseRecord(lesson, sid)["ok"]) else { return }
        setCourse(lesson, sid, ["ok": .bool(true)])
    }

    /// what the learner chose in a course question (lsCollect), as one value
    public enum CourseAnswer: Sendable {
        case options([Int])
        case order([Int])
        case pairs([Int?])
        case blanks([String])
        case table([[Int]])
        case text(String)
    }

    /// lsAnswer(sid): every course step but a program
    public mutating func answerCourse(_ lesson: String, _ s: JSONValue, _ answer: CourseAnswer) -> CheckResult {
        let type = s["type"]?.string ?? "", sid = JS.text(s["id"]), rec = courseRecord(lesson, sid)
        var ok = false, given = ""
        // as lsAnswer(); a question of the course without its text (html "") is answered the same way here,
        // where the site cannot show it
        if Self.courseQuiz.contains(type) && (JS.truthy(s["html"]) || type != "choice") {
            switch (type, answer) {
            case ("choice", .options(let v)), ("survey", .options(let v)):
                guard !v.isEmpty else { return .refused("Выбери вариант.") }
                let right = Self.list(s["right"]).map { JS.number($0) }
                ok = type == "survey" || v.count == right.count && v.allSatisfy { right.contains(Double($0)) }
                given = JSONValue.array(v.map { .number(Double($0)) }).serialized()
            case ("sorting", .order(let v)):
                let order = Self.list(s["order"]).map { JS.number($0) }
                ok = v.enumerated().allSatisfy { $0 < order.count && Double($1) == order[$0] }
                given = JSONValue.array(v.map { .number(Double($0)) }).serialized()
            case ("matching", .pairs(let v)):
                guard !v.contains(where: { $0 == nil }) else { return .refused("Выбери пару для каждого элемента.") }
                let m = Self.list(s["match"]).map { JS.number($0) }
                ok = v.enumerated().allSatisfy { $0 < m.count && Double($1!) == m[$0] }
                given = JSONValue.array(v.map { .number(Double($0!)) }).serialized()
            case ("fill-blanks", .blanks(let raw)):
                let v = raw.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                guard !v.contains(where: \.isEmpty) else { return .refused("Заполни все пропуски.") }
                let blanks = Self.list(s["blanks"])
                func eq(_ a: String, _ b: String) -> Bool {
                    let bt = b.trimmingCharacters(in: .whitespacesAndNewlines)
                    if a == bt || a.lowercased() == bt.lowercased() { return true }
                    let na = JS.number(.string(Self.firstComma(a)))
                    return na.isFinite && na == JS.number(.string(b))
                }
                ok = v.enumerated().allSatisfy { k, x in k < blanks.count && Self.list(blanks[k]).contains { eq(x, Self.plain($0)) } }
                given = JSONValue.array(v.map { .string($0) }).serialized()
            case ("table", .table(let v)):
                if !JS.truthy(s["checkbox"]) && v.contains(where: \.isEmpty) { return .refused("Отметь ответ в каждой строке.") }
                let cells = Self.list(s["cells"])
                ok = v.enumerated().allSatisfy { i, r in
                    let c = i < cells.count ? Self.list(cells[i]).map { JS.number($0) } : []
                    return r.count == c.count && r.allSatisfy { c.contains(Double($0)) }
                }
                given = JSONValue.array(v.map { .array($0.map { .number(Double($0)) }) }).serialized()
            default:
                return .refused("Неизвестный вид вопроса.")
            }
        } else if type == "choice" {
            guard case .options(let v) = answer, let first = v.first else { return .refused("Выбери вариант.") }
            given = String(first)
            ok = Double(first) == JS.number(s["right"])
        } else {
            guard case .text(let text) = answer, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                return .refused("Сначала впиши ответ.")
            }
            given = text
            let want = Self.plain(s["answer"] ?? .string(""))
            let num = JS.number(.string(Self.firstComma(text.trimmingCharacters(in: .whitespacesAndNewlines))))
            ok = Self.normOut(text) == Self.normOut(want) || (JS.truthy(s["numeric"]) && num.isFinite && abs(num - JS.number(.string(want))) < 1e-9)
        }
        setCourse(lesson, sid, ["code": .string(given.jsPrefix(5000)), "n": .number(JS.number(rec["n"]).isNaN ? 1 : JS.number(rec["n"]) + 1),
                                "ok": .bool(JS.truthy(rec["ok"]) || ok)])
        return ok ? .right : .wrong
    }

    /// .replace(',', '.') of JavaScript: the first comma only
    static func firstComma(_ s: String) -> String {
        guard let r = s.firstIndex(of: ",") else { return s }
        var t = s; t.replaceSubrange(r...r, with: "."); return t
    }

    /// what the learner answered before (lsSaved)
    public func courseSaved(_ lesson: String, _ step: String) -> JSONValue? {
        guard let c = courseRecord(lesson, step)["code"]?.string else { return nil }
        return try? JSONValue(parsing: Data(c.utf8))
    }

    /// lsHint(sid): the next hint of a course task, after an own attempt
    public mutating func courseHint(_ lesson: String, _ s: JSONValue) -> CheckResult {
        let sid = JS.text(s["id"]), rec = courseRecord(lesson, sid)
        guard JS.truthy(rec["n"]) else { return .refused("Сначала своя попытка.") }
        let h = JS.truthy(rec["h"]) ? JS.number(rec["h"]) : 0
        setCourse(lesson, sid, ["h": .number(h >= Double(Self.count(s["hints"])) ? 4 : h + 1)])
        return .right
    }

    /// the code of a course task (lsSaveCode)
    public mutating func setCourseCode(_ lesson: String, _ sid: String, _ code: String) {
        setCourse(lesson, sid, ["code": .string(code.jsPrefix(5000))])
    }

    /// what lsCheck(sid) writes after the tests: nil — the run stopped
    public mutating func recordCourseRun(_ lesson: String, _ sid: String, code: String, allPassed: Bool?) {
        let rec = courseRecord(lesson, sid)
        let n = (JS.truthy(rec["n"]) ? JS.number(rec["n"]) : 0) + 1
        var patch: [String: JSONValue] = ["code": .string(code.jsPrefix(5000)), "n": .number(n)]
        if let all = allPassed {
            patch["ok"] = .bool(JS.truthy(rec["ok"]) || all)
            if all && !JS.truthy(rec["ok"]) { patch["d"] = .string(today) }
        }
        setCourse(lesson, sid, patch)
    }

    /// lsPoints(L): solved scored steps of a course lesson
    public func coursePoints(_ lesson: String, _ steps: [JSONValue]) -> (got: Int, max: Int) {
        let all = steps.filter { Self.courseScored.contains($0["type"]?.string ?? "") }
        return (all.filter { JS.truthy(courseRecord(lesson, JS.text($0["id"]))["ok"]) }.count, all.count)
    }
}
