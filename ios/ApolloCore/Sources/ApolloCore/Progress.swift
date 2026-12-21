import Foundation

/// XP, achievements, the world checks and the streak calendar of the Python course, counted as index.html counts them
/// (xpParts(), achievements(), canPass(), openGate(), solvedByDay(), streakDayTasks()). Read-only.
public struct XPParts: Equatable, Sendable {
    public var lessons = 0.0, ind = 0.0, reviews = 0.0, weeks = 0.0, worlds = 0.0, practice = 0.0
    public var total: Double { lessons + ind + reviews + weeks + worlds + practice }
}

public struct Achievement: Identifiable, Sendable {
    public let id: String
    public let name: String
    public let desc: String
    /// the site's icon name
    public let icon: String
    public let value: Double
    public let goal: Double
    public var got: Bool { value >= goal }
    public var pct: Double { min(1, value / goal) }
}

extension PythonRules {
    public func xpParts() -> XPParts {
        var x = XPParts()
        for l in completed() {
            x.lessons += l.index == 4 ? rules.xp("exam") : rules.xp("lesson")
            if let v = independence(l.log) { x.ind += v * rules.xp("ind") }
        }
        x.reviews = Double(reviewItems().filter(\.passed).count) * rules.xp("review")
        for w in plan.weeks {
            if let t = scoreTotal(state["scores"]?[String(w.n)]) {
                x.weeks += t >= 80 ? rules.xp("boss") : t >= 60 ? rules.xp("partial") : rules.xp("fail")
            }
        }
        x.worlds = Double(passedWorlds.count) * rules.xp("world")
        for q in (state["quiz"]?.object ?? [:]).values where JS.number(q["best"]) >= 80 { x.practice += rules.xp("quiz") }
        for (k, t) in state["tasks"]?.object ?? [:] where JS.truthy(t["passed"]) { x.practice += taskXp(k, t) }
        // course lessons: a task 15 XP without hints, 10 with H1–H3, 5 after H4; a question 3 XP
        for (k, v) in notes["st"]?.object ?? [:] where JS.truthy(v["ok"]) {
            guard let c = k.firstIndex(of: ":") else { continue }
            let sid = k[k.index(after: c)...]
            if sid.first == "t" {
                let h = JS.truthy(v["h"]) ? Int(JS.number(v["h"])) : 0
                x.practice += Double([15, 10, 10, 10, 5][max(0, min(4, h))])
            } else if sid.first == "q" {
                x.practice += 3
            }
        }
        return x
    }

    /// hours(): the minutes of every journal record, in hours
    public func hours() -> Double {
        allLogs().reduce(0.0) { a, x in let m = JS.number(x.log["minutes"]); return a + (JS.truthy(.number(m)) ? m : 0) } / 60
    }

    public func completeCount(_ n: Int) -> Int {
        (0..<5).filter { JS.truthy(days[Self.dkey(n, $0)]?["completed"]) }.count
    }

    /// the solved tasks of the course lessons: all, and without hints
    public func stTasks() -> (ok: Int, h0: Int) {
        var ok = 0, h0 = 0
        for (k, v) in notes["st"]?.object ?? [:] where JS.truthy(v["ok"]) {
            guard let c = k.firstIndex(of: ":"), k[k.index(after: c)...].first == "t" else { continue }
            ok += 1
            if !JS.truthy(v["h"]) { h0 += 1 }
        }
        return (ok, h0)
    }

    public func achievements() -> [Achievement] {
        let done = completed(), h = hours(), rv = Double(reviewItems().filter(\.passed).count), best = Double(streaks().best)
        let scores = plan.weeks.compactMap { scoreTotal(state["scores"]?[String($0.n)]) }
        func cnt(_ f: (Log) -> Bool) -> Double { Double(done.filter(f).count) }
        let tasks = (state["tasks"]?.object ?? [:]).values
        let st = stTasks()
        func len(_ l: Log, _ field: String) -> Int { JS.trimmedLength(JS.text(l.log[field])) }
        let list: [(String, String, String, String, Double, Double)] = [
            ("first", "Первый квест", "Выполнить первое занятие с доказательствами", "play", Double(done.count), 1),
            ("task1", "Зелёные тесты", "Решить первую задачу с автопроверкой", "code", Double(tasks.filter { JS.truthy($0["passed"]) }.count + st.ok), 1),
            ("week", "Неделя без пробелов", "Закрыть все пять занятий одной недели", "cal", Double(plan.weeks.map { completeCount($0.n) }.max() ?? 0), 5),
            ("boss", "Победа над боссом", "Получить 80+ на проверке недели", "swords", Double(scores.filter { $0 >= 80 }.count), 1),
            ("flawless", "Чистая победа", "Получить 95+ на проверке недели", "crown", Double(scores.filter { $0 >= 95 }.count), 1),
            ("h0", "Без подсказок", "5 выполненных занятий с помощью H0", "shield", cnt { $0.log["hint"] == .string("H0") }, 5),
            ("solo", "Самостоятельный", "10 занятий с самостоятельностью 3 или 4", "target",
             cnt { $0.log["independence"] != .string("") && JS.number($0.log["independence"]) >= 3 }, 10),
            ("recall10", "Память героя", "10 успешных повторений", "recall", rv, 10),
            ("streak5", "Серия 5", "5 учебных дней подряд", "flame", best, 5),
            ("h10", "Десять часов", "10 часов фактической работы в журнале", "clock", h, 10),
            ("bugs", "Охотник за багами", "Разобрать причину ошибки в 10 занятиях", "bug", cnt { len($0, "error") >= 10 }, 10),
            ("git", "Летописец Git", "Записать commit или ветку в 10 занятиях", "w2", cnt { len($0, "commit") >= 2 }, 10),
            ("docs", "Читатель документации", "Записать вывод из документации в 10 занятиях", "book", cnt { len($0, "docs") >= 5 }, 10),
            ("world1", "Первый мир", "Пройти испытание мира «Долина основ»", "w1", passed[1] == true ? 1 : 0, 1),
            ("streak20", "Серия 20", "20 учебных дней подряд", "flame", best, 20),
            ("recall100", "Мастер повторений", "100 успешных повторений", "recall", rv, 100),
            ("h100", "Сто часов", "100 часов фактической работы в журнале", "clock", h, 100),
            ("half", "Экватор", "110 выполненных занятий", "flag", Double(done.count), 110),
            ("all", "Все 220", "Выполнить все 220 занятий", "trophy", Double(done.count), 220),
            ("clean10", "Чистый код", "Решить 10 задач с автопроверкой без подсказок", "shield",
             Double(tasks.filter { JS.truthy($0["passed"]) && $0["hint"] == .string("H0") }.count + st.h0), 10),
            ("quiz5", "Отличник", "5 тестов с первой попытки на 80% и выше", "target",
             Double((state["quiz"]?.object ?? [:]).values.filter { JS.number($0["first"]) >= 80 }.count), 5),
            ("junior", "Junior Backend", "Пройти испытание финального мира", "w9", passed[9] == true ? 1 : 0, 1),
        ]
        return list.map { Achievement(id: $0.0, name: $0.1, desc: $0.2, icon: $0.3, value: $0.4, goal: $0.5) }
    }

    // MARK: worlds

    public var passedCount: Int { passedWorlds.count }
    public func isPassed(_ phase: Int) -> Bool { passed[phase] == true }

    public func canPass(phase id: Int) -> Bool {
        guard let p = plan.phases.first(where: { $0.id == id }) else { return false }
        return canPass(p)
    }

    public func gateTicks(_ phase: Int) -> [Bool] {
        let g = state["gates"]?[String(phase)]
        return (0..<4).map { JS.truthy(g?[String($0)]) }
    }

    /// the conditions of the world check, as the site's gate window lists them
    public func gateRequirements(_ id: Int) -> [(ok: Bool, text: String)] {
        guard let p = plan.phases.first(where: { $0.id == id }) else { return [] }
        let ticks = gateTicks(id).prefix(p.gate.count), ind = avgInd(id), last = scoreTotal(state["scores"]?[String(p.lastWeek)]), dates = passDates(id)
        return [
            (p.gate.indices.allSatisfy { gateTicks(id)[$0] }, "Чек-лист: \(ticks.filter { $0 }.count)/4"),
            ((last ?? -1) >= 80, "Итоговая проверка недели \(p.lastWeek): \(last.map { JSONValue.format($0) + "/100" } ?? "нет") (нужно ≥80)"),
            ((ind ?? -1) >= 2, "Средняя самостоятельность: \(ind.map { String(format: "%.1f", $0) + "/4" } ?? "нет данных") (нужно ≥2)"),
            (dates >= 2, "Выполненные задачи на разных датах: \(dates) (нужно ≥2)"),
            (p.id == 1 || passed[p.id - 1] == true, p.id == 1 ? "Предыдущий этап не требуется" : "Испытание мира \(p.id - 1) пройдено"),
        ]
    }

    public func nextRankLine() -> String {
        let n = passedCount
        return n < 9 ? "Следующее звание «\(rules.ranks[n + 1])» — за испытание мира \(n + 1)." : "Все девять миров пройдены."
    }

    // MARK: the streak calendar

    public func solvedDays() -> [String: Int] { solvedByDay() }

    /// days on which the goal of the streak was reached
    public func goalDays() -> Int { solvedByDay().values.filter { $0 >= rules.streakGoal }.count }

    public func pauseDates() -> Set<String> { pauseDays() }

    public func minutesOnSite(_ d: String) -> Int { Int(JS.number(notes["tday"]?[d]).isNaN ? 0 : JS.number(notes["tday"]?[d])) }

    public func planHours(_ d: String) -> Int { let v = JS.number(state["plan"]?[d]); return v.isNaN ? 0 : Int(v) }

    /// minutes recorded in the journal for a date (factMin)
    public func journalMinutes(_ d: String) -> Int {
        Int(days.values.filter { $0["date"] == .string(d) }.reduce(0.0) { a, l in let m = JS.number(l["minutes"]); return a + (JS.truthy(.number(m)) ? m : 0) })
    }

    /// streakDayTasks(d): what was solved on a day, grouped by course lesson and by lesson day
    public func streakDayTasks(_ d: String, content: [Int: JSONValue], index: LessonsIndex?, lessons: [String: JSONValue]) -> [String] {
        struct Group { var label: String; var names: [String] = []; var n = 0 }
        var order: [String] = [], by: [String: Group] = [:]
        func add(_ key: String, _ label: String, _ name: String?) {
            if by[key] == nil { by[key] = Group(label: label); order.append(key) }
            by[key]!.n += 1
            if let name, !name.isEmpty { by[key]!.names.append(name) }
        }
        var meta: [String: (num: String, title: String)] = [:]
        for s in index?.sections ?? [] { for l in s.lessons { if let r = l.ready { meta[r] = (l.num, l.title) } } }
        // the records keep no order of keys here: lessons and days come in the order of their keys
        for (k, v) in notes["st"]?.sortedPairs ?? [] {
            guard let c = k.firstIndex(of: ":"), JS.truthy(v["ok"]), v["d"] == .string(d), k[k.index(after: c)...].first == "t" else { continue }
            let lid = String(k[..<c]), sid = String(k[k.index(after: c)...]), X = meta[lid]
            let title = (lessons[lid]?["steps"]?.array ?? []).first { $0["id"] == .string(sid) }?["title"]?.string
            add("u" + lid, "Урок \(X?.num ?? lid.replacingOccurrences(of: "-", with: "."))" + (X.map { " «\($0.title)»" } ?? ""), title)
        }
        for (k, v) in state["tasks"]?.sortedPairs ?? [] {
            guard JS.truthy(v["passed"]), v["sd"] == .string(d), k.range(of: #"^w\d+d\dt.+$"#, options: .regularExpression) != nil,
                  let dPos = k.firstIndex(of: "d") else { continue }
            let tPos = k.index(dPos, offsetBy: 2)
            let ns = String(k[k.index(after: k.startIndex)..<dPos]), ds = String(k[k.index(after: dPos)..<tPos]), tid = String(k[k.index(after: tPos)...])
            let n = Int(ns) ?? 0, i = (Int(ds) ?? 1) - 1
            let t = (content[n]?["days"]?.array.flatMap { i < $0.count ? $0[i] : nil }?["tasks"]?.array ?? []).first { $0["id"] == .string(tid) }
            add("w\(ns)d\(ds)", "Занятие \(ns).\(ds)", tid == "p" ? "шаг Pulse Lite" : t?["title"]?.string ?? "задача \(tid)")
        }
        return order.compactMap { by[$0] }.map { g in
            let word = Plural.ru(g.n, "задача", "задачи", "задач")
            let names = g.names.isEmpty ? "" : ": " + g.names.prefix(6).joined(separator: ", ") + (g.names.count > 6 ? "…" : "")
            return "\(g.label) — \(g.n) \(word)\(names)"
        }
    }

    // MARK: Pulse Lite

    public enum PulseState: String, Sendable { case done, review, work, todo }
    public struct PulseStep: Sendable {
        public let k: Int, n: Int, i: Int
        public let title: String
        public let state: PulseState
        public let ai: String
    }
    public static let pulseWeeks = [4, 5, 6]

    /// pulseSteps(): the 15 project steps of weeks 4–6 and how far each is (the app has the AI, as the site online)
    public func pulseSteps(content: [Int: JSONValue]) -> [PulseStep] {
        var out: [PulseStep] = [], k = 0
        for n in Self.pulseWeeks {
            for i in 0..<5 {
                k += 1
                let p = content[n]?["days"]?.array.flatMap { i < $0.count ? $0[i] : nil }?["project"]
                guard let p, let task = p["task"], JS.truthy(task) else { out.append(PulseStep(k: k, n: n, i: i, title: "", state: .todo, ai: "")); continue }
                let pid = PythonCourse.taskId(n, i, task), t = state["tasks"]?[pid], ai = notes["ai"]?[pid]
                let title = JS.text(p["title"]).replacingOccurrences(of: #"^Pulse Lite · "#, with: "", options: .regularExpression)
                let st: PulseState = JS.truthy(t?["passed"]) ? (ai?["v"] == .string("верно") ? .done : .review) : JS.truthy(t?["attempts"]) ? .work : .todo
                out.append(PulseStep(k: k, n: n, i: i, title: title, state: st, ai: JS.text(ai?["v"])))
            }
        }
        return out
    }
}

public enum Plural {
    /// plural(n, 'день', 'дня', 'дней') of the site
    public static func ru(_ n: Int, _ one: String, _ few: String, _ many: String) -> String {
        let m = n % 10, h = n % 100
        return m == 1 && h != 11 ? one : m >= 2 && m <= 4 && (h < 12 || h > 14) ? few : many
    }
}

// MARK: - changes: the week check, the world check, study minutes

extension PythonCourse {
    public static let scoreDecisions = ["провести диагностику", "двигаться дальше", "частично повторить", "повторить тему", "уменьшить сложность", "увеличить сложность"]
    public static let scoreFields = ["date", "reviewer", "theory", "practice", "independent", "debug", "explain", "evidence", "decision", "next"]

    var rules: PythonRules { PythonRules(state: state, today: today) }

    /// gates and passed as the site's validate() writes them: all nine worlds, four ticks each
    mutating func normalizeWorlds() {
        var g: [String: JSONValue] = [:], p: [String: JSONValue] = [:]
        for w in 1...9 {
            var t: [String: JSONValue] = [:]
            for i in 0..<4 { t[String(i)] = .bool(state["gates"]?[String(w)]?[String(i)] == .bool(true)) }
            g[String(w)] = .object(t)
            p[String(w)] = .bool(JS.truthy(state["passed"]?[String(w)]))
        }
        state["gates"] = .object(g)
        state["passed"] = .object(p)
    }

    /// a tick of the world check's list; taking one off takes the world's mark off too
    public mutating func setGate(_ phase: Int, _ i: Int, _ on: Bool) {
        guard (1...9).contains(phase), (0..<4).contains(i) else { return }
        normalizeWorlds()
        state["gates"]?[String(phase)]?[String(i)] = .bool(on)
        if !on { state["passed"]?[String(phase)] = .bool(false) }
    }

    /// «Зафиксировать проверку этапа» or «Снять отметку проверки»
    public mutating func togglePass(_ phase: Int) -> CheckResult {
        guard (1...9).contains(phase) else { return .refused("") }
        normalizeWorlds()
        if rules.isPassed(phase) {
            state["passed"]?[String(phase)] = .bool(false)
            return .right
        }
        guard rules.canPass(phase: phase) else {
            return .refused("Нужны: предыдущий этап, 4 пункта, итог ≥80, самостоятельность ≥2 и задачи на двух разных датах.")
        }
        state["passed"]?[String(phase)] = .bool(true)
        return .right
    }

    public func score(_ n: Int) -> [String: String] {
        let s = state["scores"]?[String(n)]
        var f: [String: String] = [:]
        for k in Self.scoreFields { f[k] = s?[k].map(PythonCourse.plain) ?? "" }
        if f["date"]!.isEmpty { f["date"] = today }
        if f["decision"]!.isEmpty { f["decision"] = Self.scoreDecisions[0] }
        return f
    }

    /// «Сохранить проверку»: the week check written by hand (a draft without a total, if fields are missing)
    public mutating func saveScore(_ n: Int, _ form: [String: String]) -> CheckResult {
        guard let w = plan.week(n) else { return .refused("") }
        var data: [String: JSONValue] = [:]
        // the form's values as the site's form sends them
        for k in Self.scoreFields { data[k] = .string(form[k] ?? "") }
        for wt in Site.rules.weights {
            let v = data[wt.key]!.string ?? ""
            if v.isEmpty { continue }
            let x = JS.number(.string(v))
            // the site's number fields take only such values, and its records refuse others
            guard x.isFinite, x == x.rounded(), x >= 0, x <= wt.max else {
                return .refused("\(wt.title): целое число от 0 до \(JSONValue.format(wt.max)).")
            }
        }
        let date = data["date"]!.string ?? ""
        if !date.isEmpty && !StudyDate.isValid(date) { return .refused("Проверь дату.") }
        if !date.isEmpty && JS.less(today, date) { return .refused("Проверка не может быть в будущем.") }
        let total = rules.scoreTotal(.object(data))
        if let total, total < 80, data["decision"] == .string("двигаться дальше") {
            return .refused("При результате ниже 80 выбери повторение или диагностику.")
        }
        if state["scores"] == nil { state["scores"] = .emptyObject }
        state["scores"]?[String(n)] = .object(data)
        if total == nil || total! < 80 {
            normalizeWorlds()
            state["passed"]?[String(w.phase)] = .bool(false)
        }
        return .right
    }

    /// minutes of study on a date (notes.tday) and, today, on the lesson day open now (notes.time) — the counter of the
    /// site and the minutes of focus blocks (focusCredit)
    public mutating func creditMinutes(_ n: Int, on d: String, day: String?) {
        guard n > 0, StudyDate.isValid(d) else { return }
        let had = JS.number(note("tday", d))
        setNote("tday", d, .number(Double(min(1440, (had.isNaN ? 0 : had) + Double(n)))))
        if d == today, let day, !JS.truthy(self.day(day)?["completed"]) {
            let t = JS.number(note("time", day))
            setNote("time", day, .number(min(100000, (t.isNaN ? 0 : t) + Double(n))))
        }
    }

    /// timeDay() of the site: where study minutes go when no lesson day is open — the current quest day
    public func questDay() -> String? {
        let q = rules.nextQuest()
        return q.allDone ? nil : Self.dkey(q.week.n, q.day)
    }
}
