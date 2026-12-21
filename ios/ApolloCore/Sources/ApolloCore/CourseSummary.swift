import Foundation

/// What the «Мои курсы» card of the Python course shows, counted by the site's rules (index.html: completed(),
/// nextQuest(), xpParts(), levelInfo(), reconcilePassed(), rank(), streaks(), rvQueue()). Read-only: nothing here
/// changes the records.
public struct PythonSummary: Equatable, Sendable {
    public var done: Int
    public var week: Int
    public var phase: Int
    public var day: Int
    public var allDone: Bool
    public var xp: Int
    public var level: Int
    public var into: Int
    public var need: Int
    public var rank: String
    public var passed: [Int]
    public var streak: Int
    public var best: Int
    public var today: Int
    public var due: Int

    public var percent: Int { Int((Double(done) / 220 * 100).rounded()) }
}

public struct PythonRules {
    let state: JSONValue
    let today: String
    let rules = Site.rules
    let plan = Site.curriculum
    /// world → passed, after reconcilePassed()
    private(set) var passed: [Int: Bool] = [:]

    public struct Log: Sendable {
        public let id: String
        public let week: Curriculum.Week
        public let index: Int
        public let log: JSONValue
    }

    public init(state: JSONValue, today: String = StudyDate.today()) {
        self.state = state
        self.today = today
        let p = state["passed"]
        for ph in plan.phases { passed[ph.id] = JS.truthy(p?[String(ph.id)]) }
        reconcilePassed()
    }

    // MARK: records

    var days: [String: JSONValue] { state["days"]?.object ?? [:] }
    var notes: JSONValue { state["notes"] ?? .emptyObject }

    static func dkey(_ n: Int, _ d: Int) -> String { "w\(n)d\(d + 1)" }

    public var activeWeek: Int {
        let v = JS.number(state["activeWeek"])
        return v == v.rounded() && v >= 1 && v <= 44 ? Int(v) : 1
    }

    public func allLogs() -> [Log] {
        plan.weeks.flatMap { w in
            w.days.indices.compactMap { i -> Log? in
                let id = Self.dkey(w.n, i)
                guard let log = days[id], JS.truthy(log) else { return nil }
                return Log(id: id, week: w, index: i, log: log)
            }
        }
    }

    public func completed() -> [Log] { allLogs().filter { JS.truthy($0.log["completed"]) } }

    public func nextQuest() -> (week: Curriculum.Week, day: Int, allDone: Bool) {
        let w = plan.week(activeWeek) ?? plan.weeks[0]
        let i = w.days.indices.first { !JS.truthy(days[Self.dkey(w.n, $0)]?["completed"]) }
        return (w, i ?? 4, i == nil)
    }

    // MARK: week checks and worlds

    public func scoreTotal(_ s: JSONValue?) -> Double? {
        guard let s, JS.truthy(s) else { return nil }
        var sum = 0.0
        for w in rules.weights {
            let v = s[w.key]
            if v == nil || v == .string("") { return nil }
            let n = JS.number(v)
            guard n.isFinite, n >= 0, n <= w.max else { return nil }
            sum += n
        }
        guard JS.trimmedLength(JS.text(s["evidence"])) >= 20, StudyDate.isValid(s["date"]) else { return nil }
        return sum
    }

    func independence(_ log: JSONValue) -> Double? {
        guard let v = log["independence"], v != .string("") else { return nil }
        let n = JS.number(v)
        return n.isFinite ? n : nil
    }

    func avgInd(_ phase: Int) -> Double? {
        let l = completed().filter { $0.week.phase == phase }.compactMap { independence($0.log) }
        return l.isEmpty ? nil : l.reduce(0, +) / Double(l.count)
    }

    func passDates(_ phase: Int) -> Int {
        Set(completed().filter { $0.week.phase == phase }.map { JS.text($0.log["date"]) }).count
    }

    func canPass(_ p: Curriculum.Phase) -> Bool {
        let g = state["gates"]?[String(p.id)]
        guard p.gate.indices.allSatisfy({ JS.truthy(g?[String($0)]) }) else { return false }
        guard let score = scoreTotal(state["scores"]?[String(p.lastWeek)]), score >= 80 else { return false }
        guard (avgInd(p.id) ?? -1) >= 2, passDates(p.id) >= 2 else { return false }
        return p.id == 1 || passed[p.id - 1] == true
    }

    mutating func reconcilePassed() {
        for p in plan.phases where passed[p.id] == true && !canPass(p) { passed[p.id] = false }
    }

    public var passedWorlds: [Int] { plan.phases.map(\.id).filter { passed[$0] == true } }

    // MARK: reviews

    public struct ReviewItem: Sendable {
        public let key: String
        public let passed: Bool
        public let due: String
        public let stepik: Bool
        /// +1, +3, +7 or +14 days
        public let interval: Int
        /// the lesson day it reviews
        public let log: Log
        /// the review record, if there is one
        public let record: JSONValue?
    }

    /// reviewItems(): +1, +3, +7 and +14 days from the journal date of each completed lesson (the next day after a
    /// failed one); a lesson passed on Stepik gets none, but its reviews already recorded are kept. Sorted by date,
    /// keeping the order of the lessons for the same date (the site's sort is stable)
    public func reviewItems() -> [ReviewItem] {
        let reviews = state["reviews"]?.object ?? [:]
        var out: [ReviewItem] = []
        for x in completed() {
            let date = JS.text(x.log["date"])
            let stepik = x.log["docs"] == .string("Stepik")
            for interval in [1, 3, 7, 14] {
                let key = "\(x.id)@\(date)+\(interval)"
                let r = reviews[key]
                guard r != nil || !stepik else { continue }
                let passed = r?["outcome"] == .string("passed")
                let due: String?
                if r?["outcome"] == .string("repeat"), let rd = r?["date"]?.string, StudyDate.isValid(rd) { due = StudyDate.add(rd, 1) }
                else { due = StudyDate.add(date, interval) }
                guard let due else { continue }
                out.append(ReviewItem(key: key, passed: passed, due: due, stepik: stepik, interval: interval, log: x, record: r))
            }
        }
        return out.stableSorted { JS.less($0.due, $1.due) }
    }

    public func dueReviews() -> Int { reviewItems().filter { !$0.passed && !JS.less(today, $0.due) }.count }

    // MARK: XP, level, rank

    func taskXp(_ key: String, _ t: JSONValue) -> Double {
        let project = key.hasSuffix("tp")
        let kind: String
        if let lvl = t["lvl"], JS.truthy(lvl), !project { kind = JSONValue.format(JS.number(lvl)) }
        else if project { kind = "project" }
        else if key.range(of: #"tb\d$"#, options: .regularExpression) != nil { kind = "extra" }
        else if key.range(of: #"t(0\d|1\d)$"#, options: .regularExpression) != nil { kind = "core" }
        else { kind = "old" }
        let hint = t["hint"]?.string
        let col = hint == "H0" ? 0 : hint == "H3" || hint == "H4" ? 2 : 1
        guard let row = rules.taskXp[kind], col < row.count else { return 0 }
        return row[col]
    }

    public func xpTotal() -> Int {
        var total = 0.0
        for x in completed() {
            total += x.index == 4 ? rules.xp("exam") : rules.xp("lesson")
            if let v = independence(x.log) { total += v * rules.xp("ind") }
        }
        total += Double(reviewItems().filter(\.passed).count) * rules.xp("review")
        for w in plan.weeks {
            if let t = scoreTotal(state["scores"]?[String(w.n)]) {
                total += t >= 80 ? rules.xp("boss") : t >= 60 ? rules.xp("partial") : rules.xp("fail")
            }
        }
        total += Double(passedWorlds.count) * rules.xp("world")
        for q in (state["quiz"]?.object ?? [:]).values where JS.number(q["best"]) >= 80 { total += rules.xp("quiz") }
        for (k, t) in state["tasks"]?.object ?? [:] where JS.truthy(t["passed"]) { total += taskXp(k, t) }
        for (k, v) in notes["st"]?.object ?? [:] where JS.truthy(v["ok"]) {
            guard let c = k.firstIndex(of: ":") else { continue }
            let sid = k[k.index(after: c)...]
            if sid.first == "t" {
                let h = JS.truthy(v["h"]) ? Int(JS.number(v["h"])) : 0
                total += Double([15, 10, 10, 10, 5][max(0, min(4, h))])
            } else if sid.first == "q" {
                total += 3
            }
        }
        return Int(total)
    }

    static func levelFloor(_ l: Int) -> Int { 300 * (l - 1) + 50 * (l - 1) * (l - 2) }

    public static func levelInfo(_ xp: Int) -> (level: Int, into: Int, need: Int) {
        var l = 1
        while levelFloor(l + 1) <= xp { l += 1 }
        return (l, xp - levelFloor(l), levelFloor(l + 1) - levelFloor(l))
    }

    public var rank: String {
        let n = passedWorlds.count
        return n < rules.ranks.count ? rules.ranks[n] : rules.ranks.last ?? ""
    }

    // MARK: streak

    func solvedByDay() -> [String: Int] {
        var m: [String: Int] = [:]
        func put(_ d: JSONValue?) { if let s = d?.string, StudyDate.isValid(s) { m[s, default: 0] += 1 } }
        for (k, v) in notes["st"]?.object ?? [:] where JS.truthy(v["ok"]) && JS.truthy(v["d"]) {
            if let c = k.firstIndex(of: ":"), k[k.index(after: c)...].first == "t" { put(v["d"]) }
        }
        for v in (state["tasks"]?.object ?? [:]).values where JS.truthy(v["passed"]) && JS.truthy(v["sd"]) { put(v["sd"]) }
        return m
    }

    /// scheduled(n, d): the planned date of a day, pauses included
    public func scheduled(_ n: Int, _ d: Int = 0) -> String? {
        guard let start = state["start"]?.string else { return nil }
        let shift = (state["pauses"]?.array ?? []).reduce(0) { a, p in
            JS.number(p["fromWeek"]) <= Double(n) ? a + Int(JS.number(p["weeks"])) * 7 : a
        }
        return StudyDate.add(start, (n - 1) * 7 + d + shift)
    }

    func pauseDays() -> Set<String> {
        var by: [Int: Int] = [:]
        for p in state["pauses"]?.array ?? [] {
            let f = Int(JS.number(p["fromWeek"])), w = Int(JS.number(p["weeks"]))
            by[f, default: 0] += w
        }
        var s = Set<String>()
        for (f, k) in by {
            guard let st = scheduled(f), k > 0 else { continue }
            for i in 1...(k * 7) { if let d = StudyDate.add(st, -i) { s.insert(d) } }
        }
        return s
    }

    public func streaks() -> (current: Int, best: Int, today: Int) {
        let by = solvedByDay()
        let act = Set(by.filter { $0.value >= rules.streakGoal }.keys)
        let todayN = by[today] ?? 0
        guard let first = act.sorted(by: JS.less).first else { return (0, 0, todayN) }
        let pz = pauseDays()
        var d = first, run = 0, best = 0
        while !JS.less(today, d) {
            let wd = StudyDate.weekday(d) ?? 1
            if act.contains(d) { run += 1; best = max(best, run) }
            else if d == today || wd == 0 || wd == 6 || pz.contains(d) {}
            else { run = 0 }
            guard let next = StudyDate.add(d, 1) else { break }
            d = next
        }
        return (run, best, todayN)
    }

    // MARK: the card

    public func summary() -> PythonSummary {
        let q = nextQuest(), xp = xpTotal(), lv = Self.levelInfo(xp), sk = streaks()
        return PythonSummary(done: completed().count, week: q.week.n, phase: q.week.phase, day: q.day, allDone: q.allDone,
                             xp: xp, level: lv.level, into: lv.into, need: lv.need, rank: rank, passed: passedWorlds,
                             streak: sk.current, best: sk.best, today: sk.today, due: dueReviews())
    }
}

/// The English card on «Мои курсы»: from the summary english.js saves with the records; the streak and the cards due
/// depend on today, so they are counted here by the English rules (enProgress() and enStreak() of index.html).
public struct EnglishSummary: Equatable, Sendable {
    public struct Next: Equatable, Sendable {
        public var month: Int
        public var week: Int
        public var day: Int
        public var title: String
        public var kind: String
    }
    public var started: Bool
    public var done: Int
    public var total: Int
    public var xp: Int
    public var rank: String
    public var level: Int
    public var debts: Int
    public var next: Next?
    public var streak: Int
    public var streakToday: Bool
    public var due: Int

    public var percent: Int { total > 0 ? Int((Double(done) / Double(total) * 100).rounded()) : 0 }

    public init(state: JSONValue?, today: String = StudyDate.today()) {
        let st = state ?? .emptyObject
        let steps = st["steps"]?.object ?? [:], sum = st["summary"] ?? .emptyObject
        done = steps.filter { k, v in
            k.range(of: #"^m\d+d\d+:complete$"#, options: .regularExpression) != nil && JS.truthy(v["done"])
        }.count
        due = (st["cards"]?.object ?? [:]).values.filter { c in
            guard let d = c["due"], JS.truthy(d) else { return false }
            return !JS.less(today, JS.text(d))
        }.count
        started = steps.keys.contains { $0.range(of: #"^m\d+"#, options: .regularExpression) != nil }
        func num(_ v: JSONValue?, _ dflt: Int) -> Int { JS.truthy(v) ? Int(JS.number(v)) : dflt }
        total = num(sum["total"], 20)
        xp = num(sum["xp"], 0)
        rank = JS.truthy(sum["rank"]) ? JS.text(sum["rank"]) : "Стажёр"
        level = num(sum["level"], 1)
        debts = num(sum["debts"], 0)
        if let n = sum["next"], JS.truthy(n) {
            next = Next(month: Int(JS.number(n["month"])), week: Int(JS.number(n["week"])), day: Int(JS.number(n["day"])),
                        title: JS.text(n["title"]), kind: JS.text(n["kind"]))
        } else {
            next = nil
        }
        (streak, streakToday) = Self.streak(st, today: today)
    }

    static func streak(_ st: JSONValue, today t: String) -> (Int, Bool) {
        var days = Set((st["days"]?.object ?? [:]).keys)
        for (k, v) in st["steps"]?.object ?? [:] where k.hasSuffix(":complete") {
            if let at = v["at"], JS.truthy(at) { days.insert(JS.text(at)) }
        }
        for (d, m) in st["time"]?.object ?? [:] where JS.less(d, "2026-12-08") && JS.number(m) >= 30 { days.insert(d) }
        let list = days.filter { !JS.less(t, $0) && StudyDate.isValid($0) }.sorted(by: JS.less)
        var cur = 0
        var rest: String? = nil, pend: String? = nil
        var d = list.first
        while let day = d, !JS.less(t, day) {
            defer { d = StudyDate.add(day, 1) }
            if days.contains(day) { cur += 1; pend = nil; continue }
            if day == t { break }
            if cur > 0, pend == nil, rest == nil || (StudyDate.diff(day, rest!) ?? 0) >= 7 { pend = day; rest = day; continue }
            cur = 0; rest = nil; pend = nil
        }
        return (cur, days.contains(t))
    }
}
