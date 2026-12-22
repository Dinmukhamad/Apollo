import Foundation

// The English course (public/english.js of the site) without the screen: its materials, the rules of tasks, days,
// cards, the streak and ranks, and every change the course makes to its records. The records are the same object the
// site keeps in /api/en/state: the app changes only the fields the site's own code changes, in the same way, and keeps
// every other field as it came.

// MARK: - materials (english/months.json, english/m01.json …)

public struct EnPhrase: Equatable, Sendable { public var en: String; public var ru: String }
public struct EnTable: Equatable, Sendable { public var head: [String]; public var rows: [[String]] }

public struct EnTask: Equatable, Sendable, Identifiable {
    public var id: String
    public var slot: String
    public var type: String
    public var xp: Int
    public var week: Int
    public var day: Int
    public var task: String
    public var key: String?
    public var lead: String?
    public var items: [String]?
    public var scene: String?
    public var criteria: String?
    public var search: String?
    public var chat: String?

    init(_ v: JSONValue) {
        func s(_ k: String) -> String? { v[k]?.string.flatMap { $0.isEmpty ? nil : $0 } }
        id = JS.text(v["id"]); slot = JS.text(v["slot"]); type = JS.text(v["type"])
        xp = EnglishCourse.int(v["xp"]); week = EnglishCourse.int(v["week"]); day = EnglishCourse.int(v["day"])
        task = JS.text(v["task"]); key = s("key"); lead = s("lead"); scene = s("scene"); criteria = s("criteria")
        search = s("search"); chat = s("chat")
        items = v["items"]?.array?.map { JS.text($0) }
    }

    /// T1–T4: the lesson's own tasks (isT of english.js)
    public var isLessonSlot: Bool { slot.range(of: #"^T\d$"#, options: .regularExpression) != nil }
    public var itemized: Bool { EnglishCourse.itemized.contains(type) && items != nil }
    public var voice: Bool { EnglishCourse.voice.contains(type) }
    public var typeName: String { EnglishCourse.types[type]?.name ?? type }
    public var minutes: String { EnglishCourse.types[type]?.min ?? "" }
    public var hint: String? { EnglishCourse.types[type]?.hint }
}

public struct EnDay: Equatable, Sendable, Identifiable {
    public var id: String
    public var n: Int
    public var week: Int
    public var kind: String
    public var title: String
    public var grammar: String
    public var tables: [EnTable]
    public var phrases: [EnPhrase]
    public var notes: [String]
    public var tasks: [EnTask]
    public var reward: String?

    init(_ v: JSONValue) {
        id = JS.text(v["id"]); n = EnglishCourse.int(v["n"]); week = EnglishCourse.int(v["week"])
        kind = JS.text(v["kind"]); title = JS.text(v["title"]); grammar = JS.text(v["grammar"])
        tables = (v["tables"]?.array ?? []).map(EnglishCourse.table)
        phrases = (v["phrases"]?.array ?? []).map { EnPhrase(en: JS.text($0["en"]), ru: JS.text($0["ru"])) }
        notes = (v["notes"]?.array ?? []).map { JS.text($0) }
        tasks = (v["tasks"]?.array ?? []).map(EnTask.init)
        reward = v["reward"]?.string.flatMap { $0.isEmpty ? nil : $0 }
    }

    public var isBoss: Bool { kind == "boss" }
    /// KIND(d) of english.js
    public var kindName: String { !isBoss ? "Урок" : title.range(of: "месяц", options: .caseInsensitive) != nil ? "Босс месяца" : "Босс недели" }
    /// dayMinutes(d)
    public var minutes: String {
        !isBoss ? "30 минут, с бонусом до 60" : title.range(of: "месяц", options: .caseInsensitive) != nil ? "около 45 минут" : "30–40 минут"
    }
    /// dayMax(d)
    public var maxXP: Int { tasks.reduce(0) { $0 + $1.xp } }
    /// required(d): the bonus is optional
    public var required: [EnTask] { tasks.filter { $0.type != "bonus" } }
}

public struct EnWeek: Equatable, Sendable {
    public var n: Int
    public var title: String
    public var goal: String
    public var reward: String?
}

/// A block of the month's guide: p, list, table, code, h (blocksHtml of english.js)
public enum EnBlock: Equatable, Sendable {
    case paragraph(String)
    case heading(String)
    case list(ordered: Bool, items: [String])
    case table(EnTable)
    case code(String)
}

public struct EnGuide: Equatable, Sendable { public var title: String; public var blocks: [EnBlock] }

public struct EnMonth: Equatable, Sendable {
    public var n: Int
    public var title: String
    public var intro: [String]
    public var guide: [EnGuide]
    public var weeks: [EnWeek]
    public var days: [EnDay]
    public var reward: String?

    public init(n: Int, json v: JSONValue) {
        self.n = n
        title = JS.text(v["title"])
        intro = (v["intro"]?.array ?? []).map { JS.text($0) }
        guide = (v["guide"]?.array ?? []).map { g in
            EnGuide(title: JS.text(g["title"]), blocks: (g["blocks"]?.array ?? []).compactMap { b in
                switch JS.text(b["type"]) {
                case "p": return .paragraph(JS.text(b["text"]))
                case "h": return .heading(JS.text(b["text"]))
                case "code": return .code(JS.text(b["text"]))
                case "list": return .list(ordered: JS.truthy(b["ordered"]), items: (b["items"]?.array ?? []).map { JS.text($0) })
                case "table": return .table(EnglishCourse.table(b))
                default: return nil
                }
            })
        }
        weeks = (v["weeks"]?.array ?? []).map {
            EnWeek(n: EnglishCourse.int($0["n"]), title: JS.text($0["title"]), goal: JS.text($0["goal"]),
                   reward: $0["reward"]?.string.flatMap { $0.isEmpty ? nil : $0 })
        }
        days = (v["days"]?.array ?? []).map(EnDay.init)
        reward = v["reward"]?.string.flatMap { $0.isEmpty ? nil : $0 }
    }

    public func week(of d: EnDay) -> EnWeek? { weeks.first { $0.n == d.week } }
    /// the reward shown under a day: the month's under its last day, otherwise the boss's own (rewardHtml)
    public func reward(for d: EnDay) -> (text: String, ofMonth: Bool)? {
        if d.id == days.last?.id, let r = reward { return (r, true) }
        return d.reward.map { ($0, false) }
    }

    /// english/months.json → [(n, file)]
    public static func list(_ v: JSONValue) -> [(n: Int, file: String)] {
        (v["months"]?.array ?? []).compactMap { m in
            let file = JS.text(m["file"])
            guard file.range(of: #"^m\d+$"#, options: .regularExpression) != nil else { return nil }
            return (EnglishCourse.int(m["n"]), file)
        }
    }
}

// MARK: - the course and its records

public struct EnglishCourse: Sendable {
    public var state: JSONValue
    public var months: [EnMonth]

    public init(state: JSONValue?, months: [EnMonth]) {
        self.state = state.flatMap { $0.object != nil ? $0 : nil } ?? EnglishCourse.initial(today: StudyDate.today())
        self.months = months
    }

    /// initial() of english.js
    public static func initial(today: String) -> JSONValue {
        .object(["version": .number(1), "start": .string(today), "steps": .emptyObject, "cards": .emptyObject, "errors": .emptyObject,
                 "time": .emptyObject, "days": .emptyObject,
                 "settings": .object(["rate": .number(0.9), "goal": .number(30), "upd": .number(0)])])
    }

    public struct TypeInfo: Sendable { public var name: String; public var min: String; public var hint: String? }
    public static let types: [String: TypeInfo] = [
        "recall": TypeInfo(name: "Вспомни", min: "5 мин", hint: "Закрой фразы дня и переведи на английский по памяти."),
        "scene": TypeInfo(name: "Сцена дня", min: "10 мин"),
        "speak": TypeInfo(name: "Скажи", min: "10 мин"),
        "grammar": TypeInfo(name: "Грамматика", min: "5 мин", hint: "Впиши ответ к каждому пункту: пропущенное слово, исправленную фразу, вопрос или перевод."),
        "bonus": TypeInfo(name: "Бонус", min: "10–30 мин"),
        "boss_talk": TypeInfo(name: "Монолог", min: ""),
        "roleplay": TypeInfo(name: "Ролевая игра", min: ""),
        "test": TypeInfo(name: "Тест", min: "", hint: "Переведи на английский."),
    ]
    public static let itemized: Set<String> = ["recall", "grammar", "test"]
    public static let voice: Set<String> = ["speak", "boss_talk"]
    public static let pass = 7
    public static let intervals = [1, 3, 7, 14, 30, 60]
    public static let milestones = [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 250, 300, 365]
    public static let legacyDays = "2026-12-08"
    public static let ranks: [(xp: Int, name: String)] = [(0, "Стажёр"), (700, "Оператор"), (1800, "Старший оператор"), (3200, "Супервайзер"),
                                                          (5000, "Руководитель группы"), (7500, "Менеджер отдела"), (10500, "Директор по продажам")]

    static func table(_ v: JSONValue) -> EnTable {
        EnTable(head: (v["head"]?.array ?? []).map { JS.text($0) }, rows: (v["rows"]?.array ?? []).map { ($0.array ?? []).map { JS.text($0) } })
    }

    /// a number of the records as an Int (missing or not a number — 0, as `v.xp || 0`)
    public static func int(_ v: JSONValue?) -> Int {
        let d = JS.number(v)
        return d.isFinite ? Int(d.rounded(.towardZero)) : 0
    }

    public static func today(_ now: Double) -> String { StudyDate.today(Date(timeIntervalSince1970: now / 1000)) }

    // MARK: words and ids

    /// hash() of english.js: FNV-1a over the code points, in base 36 — the id of a card and of a mistake
    public static func hash(_ s: String) -> String {
        var h: UInt32 = 2166136261
        for c in s.unicodeScalars { h ^= c.value; h = h &* 16777619 }
        return String(h, radix: 36)
    }

    static func isWordChar(_ c: Unicode.Scalar) -> Bool {
        switch c.value {
        case 0x41...0x5A, 0x61...0x7A, 0x30...0x39, 0x410...0x44F, 0x401, 0x451: return true
        default: return false
        }
    }

    static let joiners: Set<UInt32> = [0x27, 0x2019, 0x2018, 0x2BC, 0x2D]

    /// countWords() of english.js and count_words() of the server: I'm — one word, punctuation is not a word
    public static func countWords(_ s: String) -> Int {
        let a = Array(s.unicodeScalars)
        var i = 0, n = 0
        while i < a.count {
            guard isWordChar(a[i]) else { i += 1; continue }
            n += 1
            while i < a.count, isWordChar(a[i]) { i += 1 }
            while i + 1 < a.count, joiners.contains(a[i].value), isWordChar(a[i + 1]) {
                i += 1
                while i < a.count, isWordChar(a[i]) { i += 1 }
            }
        }
        return n
    }

    public struct Rank: Equatable, Sendable {
        public var level: Int
        public var name: String
        public var floor: Int
        public var next: (xp: Int, name: String)?
        public var into: Int
        public var need: Int
        public var pct: Double
        public static func == (a: Rank, b: Rank) -> Bool {
            a.level == b.level && a.name == b.name && a.floor == b.floor && a.next?.xp == b.next?.xp && a.next?.name == b.next?.name
                && a.into == b.into && a.need == b.need && a.pct == b.pct
        }
    }

    /// rankInfo(xp)
    public static func rank(_ xp: Int) -> Rank {
        var i = 0
        while i + 1 < ranks.count, ranks[i + 1].xp <= xp { i += 1 }
        let (floor, name) = ranks[i], next = i + 1 < ranks.count ? ranks[i + 1] : nil
        return Rank(level: i + 1, name: name, floor: floor, next: next, into: xp - floor, need: next.map { $0.xp - floor } ?? 0,
                    pct: next.map { Double(xp - floor) / Double($0.xp - floor) } ?? 1)
    }

    // MARK: records

    public static func key(_ m: Int, _ t: EnTask) -> String { "m\(m):\(t.id)" }
    public func rec(_ key: String) -> JSONValue { state["steps"]?[key].flatMap { JS.truthy($0) ? $0 : nil } ?? .emptyObject }
    var steps: [String: JSONValue] { state["steps"]?.object ?? [:] }
    public var cards: [String: JSONValue] { state["cards"]?.object ?? [:] }
    public var errors: [String: JSONValue] { state["errors"]?.object ?? [:] }
    public var settings: JSONValue { state["settings"] ?? .emptyObject }
    public var rate: Double { JS.truthy(settings["rate"]) ? JS.number(settings["rate"]) : 0.9 }
    public var goal: Int { JS.truthy(settings["goal"]) ? EnglishCourse.int(settings["goal"]) : 30 }
    public func minutes(on d: String) -> Int { JS.truthy(state["time"]?[d]) ? EnglishCourse.int(state["time"]?[d]) : 0 }

    mutating func setField(_ field: String, _ key: String, _ value: JSONValue) {
        var map = state[field]?.object ?? [:]
        map[key] = value
        state[field] = .object(map)
    }

    /// save(): the records carry «где я» for «Мои курсы»
    mutating func save(_ now: Double) { state["summary"] = summary(now) }

    /// render() of the site: «где я» saved when it changed, and the day's goal checked (minutes may have come from elsewhere)
    public mutating func settle(now: Double) {
        if !months.isEmpty, state["summary"] != summary(now) { save(now) }
        checkDayGoal(now: now)
    }

    /// setRec(key, patch): the record's other fields stay, upd is now
    @discardableResult
    public mutating func setRec(_ key: String, _ patch: [String: JSONValue], now: Double) -> JSONValue {
        var r = rec(key).object ?? [:]
        for (k, v) in patch { r[k] = v }
        r["upd"] = .number(now)
        setField("steps", key, .object(r))
        save(now)
        return .object(r)
    }

    // MARK: tasks and days

    public struct TaskState: Equatable, Sendable {
        public var tries: [JSONValue]
        public var passed: Bool
        public var tried: Bool
        public var failed: Bool
        public var retryOn: String?
        public var open: Bool
        public var xpNext: Int
        public var xp: Int
        public var result: JSONValue?
    }

    static func half(_ x: Int) -> Int { Int((Double(x) / 2 + 0.5).rounded(.down)) }

    /// tstate(m, t): tries, the pass, when a failed task can be done again (the day after the try)
    public func taskState(_ m: Int, _ t: EnTask, today: String) -> TaskState {
        let r = rec(Self.key(m, t)), tries = r["tries"]?.array ?? []
        let passed = JS.truthy(r["passed"])
        let retryOn = tries.last.flatMap { last in passed ? nil : StudyDate.add(JS.text(last["at"]), 1) }
        return TaskState(tries: tries, passed: passed, tried: !tries.isEmpty, failed: !tries.isEmpty && !passed, retryOn: retryOn,
                         open: !passed && (retryOn == nil || !JS.less(today, retryOn!)), xpNext: tries.isEmpty ? t.xp : Self.half(t.xp),
                         xp: EnglishCourse.int(r["xp"]), result: r["result"].flatMap { JS.truthy($0) ? $0 : nil })
    }

    public func dayDone(_ m: Int, _ d: EnDay, today: String) -> Bool { d.required.allSatisfy { taskState(m, $0, today: today).tried } }
    public func dayPassed(_ m: Int, _ d: EnDay, today: String) -> Bool { d.required.allSatisfy { taskState(m, $0, today: today).passed } }
    public func dayXP(_ m: Int, _ d: EnDay) -> Int { d.tasks.reduce(0) { $0 + EnglishCourse.int(rec(Self.key(m, $1))["xp"]) } }
    public func tried(_ m: Int, _ d: EnDay) -> Bool { d.tasks.contains { !(rec(Self.key(m, $0))["tries"]?.array ?? []).isEmpty } }

    static func myLines(_ log: JSONValue?) -> [String] {
        (log?.array ?? []).filter { JS.text($0["who"]) == "me" }.map { JS.text($0["text"]).jsTrimmed }.filter { !$0.isEmpty }
    }

    /// answerOf(m, t): the items as «1) …» lines, a conversation — my lines, otherwise the text of the field
    public func answer(_ m: Int, _ t: EnTask) -> String {
        let r = rec(Self.key(m, t))
        if t.itemized, let items = t.items {
            let mine = r["items"]?.array ?? []
            return items.indices.map { i in
                let v = i < mine.count && JS.truthy(mine[i]) ? JS.text(mine[i]).jsTrimmed : ""
                return "\(i + 1)) \(v.isEmpty ? "—" : v)"
            }.joined(separator: "\n")
        }
        let draft = JS.truthy(r["draft"]) ? JS.text(r["draft"]) : ""
        if t.type == "roleplay", draft.jsTrimmed.isEmpty { return Self.myLines(r["log"]).joined(separator: "\n") }
        return draft.jsTrimmed
    }

    /// what submit() checks before it sends: some words besides the empty «N) —» lines
    public static func hasWords(_ answer: String) -> Bool {
        let rest = answer.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
            .filter { $0.range(of: #"^\d+\)\s*—?$"#, options: .regularExpression) == nil }
        return countWords(rest.joined(separator: "\n")) > 0
    }

    // MARK: where am I

    public struct Place: Equatable, Sendable {
        public var m: Int
        public var day: EnDay
        public var task: EnTask?
        public var state: TaskState?
    }

    public struct Where: Sendable {
        public var at: Place?
        public var debts: [Place]
        public var later: [Place]
        public var done: Int
        public var total: Int
        public var last: (m: Int, month: EnMonth)?
    }

    /// whereAmI(course): the first day not handed in, the failed tasks that can be done again (debts) and tomorrow (later)
    public func whereAmI(today: String) -> Where {
        var w = Where(at: nil, debts: [], later: [], done: 0, total: 0, last: months.last.map { ($0.n, $0) })
        for month in months {
            for d in month.days {
                w.total += 1
                if dayDone(month.n, d, today: today) { w.done += 1 } else if w.at == nil { w.at = Place(m: month.n, day: d) }
                for t in d.tasks {
                    let s = taskState(month.n, t, today: today)
                    if s.failed {
                        let p = Place(m: month.n, day: d, task: t, state: s)
                        if s.open { w.debts.append(p) } else { w.later.append(p) }
                    }
                }
            }
        }
        return w
    }

    public func month(_ m: Int) -> EnMonth? { months.first { $0.n == m } }
    public func xpTotal() -> Int {
        steps.reduce(0) { a, kv in
            a + (kv.key.range(of: #"^m\d+:W\d+D\d+-"#, options: .regularExpression) != nil ? EnglishCourse.int(kv.value["xp"]) : 0)
        }
    }

    /// summary(): what the site's «Мои курсы» shows of English
    public func summary(_ now: Double) -> JSONValue {
        let t = Self.today(now), xp = xpTotal(), r = Self.rank(xp)
        if months.isEmpty {
            // the material is not loaded yet: «где я» stays as it was saved (the site's summary() without course)
            let old = state["summary"]
            func kept(_ k: String, _ d: Double) -> JSONValue { old?[k].flatMap { $0.isNull ? nil : $0 } ?? .number(d) }
            return .object(["at": .string(t), "xp": .number(Double(xp)), "rank": .string(r.name), "level": .number(Double(r.level)),
                            "done": kept("done", 0), "total": kept("total", 20), "debts": .number(0),
                            "next": old?["next"].flatMap { JS.truthy($0) ? $0 : nil } ?? .null])
        }
        let w = whereAmI(today: t)
        var next = JSONValue.null
        if let at = w.at {
            next = .object(["month": .number(Double(at.m)), "week": .number(Double(at.day.week)), "day": .number(Double(at.day.n)),
                            "title": .string(at.day.title), "kind": .string(at.day.kindName)])
        }
        return .object(["at": .string(t), "xp": .number(Double(xp)), "rank": .string(r.name), "level": .number(Double(r.level)),
                        "done": .number(Double(w.done)), "total": .number(Double(w.total)), "debts": .number(Double(w.debts.count)), "next": next])
    }

    // MARK: streak

    public struct Streak: Equatable, Sendable {
        public var current: Int
        public var best: Int
        public var rests: Set<String>
        public var days: Set<String>
        public var now: String
        public var doneToday: Bool
        public var risk: Bool
        public var minutes: Int
        public var goal: Int
        public var total: Int

        /// dayMark(s, d): a day of the calendar
        public func mark(_ d: String) -> String {
            JS.less(now, d) ? "future" : days.contains(d) ? "done" : rests.contains(d) ? "rest" : d == now ? "today" : "miss"
        }
    }

    /// a lesson was handed in on that day
    public func lessonOn(_ d: String) -> Bool {
        steps.contains { k, v in k.hasSuffix(":complete") && JS.truthy(v["done"]) && v["at"]?.string == d }
    }
    func goalMet(_ d: String) -> Bool { minutes(on: d) >= goal || lessonOn(d) }

    func activeDays() -> Set<String> {
        var days = Set((state["days"]?.object ?? [:]).keys)
        for (d, m) in state["time"]?.object ?? [:] where JS.less(d, Self.legacyDays) && JS.number(m) >= 30 { days.insert(d) }
        for (k, v) in steps where k.hasSuffix(":complete") { if let at = v["at"], JS.truthy(at) { days.insert(JS.text(at)) } }
        return days
    }

    /// streakState(): the streak, the record, the rest days (one in 7 days) and whether a miss today breaks it
    public func streak(today now: String) -> Streak {
        let days = activeDays()
        let list = days.filter { !JS.less(now, $0) }.sorted(by: JS.less)
        var rests = Set<String>(), cur = 0, best = 0
        var lastRest: String? = nil, pending: String? = nil
        var d = list.first
        while let day = d, !JS.less(now, day) {
            d = StudyDate.add(day, 1)
            if days.contains(day) { cur += 1; best = max(best, cur); pending = nil; continue }
            if day == now { break }
            if cur > 0, pending == nil, lastRest == nil || (StudyDate.diff(day, lastRest!) ?? 0) >= 7 {
                pending = day; lastRest = day; rests.insert(day); continue
            }
            if let p = pending { rests.remove(p) }
            cur = 0; lastRest = nil; pending = nil
        }
        let doneToday = days.contains(now)
        let risk = !doneToday && cur > 0 && lastRest != nil && (StudyDate.diff(now, lastRest!) ?? 0) < 7
        return Streak(current: cur, best: best, rests: rests, days: days, now: now, doneToday: doneToday, risk: risk,
                      minutes: minutes(on: now), goal: goal, total: list.count)
    }

    /// checkDayGoal(): the day's flame when the goal in minutes is met or a lesson was done today. True when it was lit now.
    @discardableResult
    public mutating func checkDayGoal(now: Double) -> Bool {
        let d = Self.today(now)
        guard !JS.truthy(state["days"]?[d]), goalMet(d) else { return false }
        setField("days", d, .number(1))
        save(now)
        return true
    }

    // MARK: minutes

    /// focusCredit(n, d): minutes of a focus block — counted for the day; the records are not «saved» by it
    @discardableResult
    public mutating func credit(_ n: Int, on d: String, now: Double) -> Bool {
        setField("time", d, .number(Double(minutes(on: d) + n)))
        return checkDayGoal(now: now)
    }

    /// the minute counter of the page (setInterval of english.js): one more active minute today
    @discardableResult
    public mutating func tickMinute(now: Double) -> Bool {
        let d = Self.today(now)
        setField("time", d, .number(Double(minutes(on: d) + 1)))
        return checkDayGoal(now: now)
    }

    /// «+10 мин» on Прогресс (addMinutes): minutes spent outside — and then render() checks the day's goal
    @discardableResult
    public mutating func addMinutes(_ n: Int, now: Double) -> Bool {
        let d = Self.today(now)
        setField("time", d, .number(Double(minutes(on: d) + n)))
        save(now)
        return checkDayGoal(now: now)
    }

    public mutating func setGoal(_ n: Int, now: Double) {
        var s = settings.object ?? [:]
        s["goal"] = .number(Double(n)); s["upd"] = .number(now)
        state["settings"] = .object(s)
        save(now)
    }

    /// the voice speed slider: settings.rate
    public mutating func setRate(_ r: Double, now: Double) {
        var s = settings.object ?? [:]
        s["rate"] = .number(r); s["upd"] = .number(now)
        state["settings"] = .object(s)
        save(now)
    }

    // MARK: cards and mistakes

    /// addCard(en, ru, from): false when one of the two is empty or the card is there already
    @discardableResult
    public mutating func addCard(_ en: String, _ ru: String, from: String, now: Double) -> Bool {
        let id = "c" + Self.hash(en.lowercased().jsTrimmed)
        if en.isEmpty || ru.isEmpty || JS.truthy(cards[id]) { return false }
        setField("cards", id, .object(["en": .string(en), "ru": .string(ru), "from": .string(from), "step": .number(0),
                                       "due": .string(StudyDate.add(Self.today(now), 1) ?? Self.today(now)), "upd": .number(now)]))
        save(now)
        return true
    }

    mutating func addError(said: String, better: String, why: String, from: String, now: Double) {
        guard !said.isEmpty, !better.isEmpty, said != better else { return }
        setField("errors", "e" + Self.hash(said + ">" + better),
                 .object(["said": .string(said), "better": .string(better), "why": .string(why), "from": .string(from),
                          "at": .string(Self.today(now)), "upd": .number(now)]))
        addCard(better, "Исправь: " + said, from: from, now: now)
        save(now)
    }

    /// dueCards(): the cards due today, the oldest first (ties by id: the site keeps the order the cards were added)
    public func dueCards(today: String) -> [(id: String, card: JSONValue)] {
        cards.filter { JS.truthy($0.value["due"]) && !JS.less(today, JS.text($0.value["due"])) }
            .map { (id: $0.key, card: $0.value) }
            .sorted { a, b in
                let x = JS.text(a.card["due"]), y = JS.text(b.card["due"])
                return x != y ? JS.less(x, y) : JS.less(a.id, b.id)
            }
    }

    /// answerCard(id, knew): «знал» — the next interval, «не знал» — from the start (tomorrow)
    public mutating func answerCard(_ id: String, knew: Bool, now: Double) {
        guard var c = cards[id]?.object else { return }
        let step = knew ? min(EnglishCourse.int(c["step"]) + 1, Self.intervals.count - 1) : 0
        c["step"] = .number(Double(step))
        c["due"] = .string(StudyDate.add(Self.today(now), Self.intervals[step]) ?? Self.today(now))
        c["upd"] = .number(now)
        setField("cards", id, .object(c))
        save(now)
    }

    // MARK: handing a task in

    public func place(of key: String) -> (m: Int, month: EnMonth, day: EnDay, task: EnTask)? {
        for month in months { for d in month.days { for t in d.tasks where Self.key(month.n, t) == key { return (month.n, month, d, t) } } }
        return nil
    }

    /// What a check changed: the toast of submit() and whether the day was done or the boss's reward earned now.
    public struct Checked: Equatable, Sendable {
        public var passed: Bool
        public var score: Int
        public var xp: Int
        public var dayDone: Bool
        public var reward: String?
        public var lit: Bool

        public var message: String {
            passed ? "Зачёт: \(score)/10 · +\(xp) XP" : "\(score)/10 — не сдано. Повтор завтра, за повтор — половина XP."
        }
    }

    /// submit(key) after the answer of /api/en/check: the try, the result without the model, XP (half on a retry),
    /// the mistakes into the bank and the cards, then the day. Nil when the task was passed meanwhile (on another device).
    @discardableResult
    public mutating func record(_ key: String, answer: String, data: JSONValue, now: Double) -> Checked? {
        guard let p = place(of: key) else { return nil }
        let (m, month, d, t) = p
        let today = Self.today(now), s = taskState(m, t, today: today)
        if s.passed { return nil }
        let passed = JS.truthy(data["passed"])
        let xp = passed ? (s.tried ? Self.half(t.xp) : t.xp) : 0
        let tries = s.tries + [.object(["at": .string(today), "score": data["score"] ?? .null, "passed": data["passed"] ?? .null,
                                        "xp": .number(Double(xp))])]
        var result = data.object ?? [:]
        result["model"] = nil
        var patch: [String: JSONValue] = ["tries": .array(tries), "result": .object(result), "answer": .string(answer)]
        if passed { patch["passed"] = .bool(true); patch["xp"] = .number(Double(xp)); patch["at"] = .string(today) }
        setRec(key, patch, now: now)
        for x in data["mistakes"]?.array ?? [] {
            addError(said: JS.truthy(x["wrong"]) ? JS.text(x["wrong"]) : "", better: JS.truthy(x["right"]) ? JS.text(x["right"]) : "",
                     why: JS.truthy(x["why_ru"]) ? JS.text(x["why_ru"]) : "", from: key, now: now)
        }
        let settled = settleDay(m, d, month, now: now)
        return Checked(passed: passed, score: EnglishCourse.int(data["score"]), xp: xp, dayDone: settled.done, reward: settled.reward, lit: settled.lit)
    }

    /// settleDay(): a lesson handed in — the day's mark and its phrases into the cards; a boss passed whole — the reward
    mutating func settleDay(_ m: Int, _ d: EnDay, _ month: EnMonth, now: Double) -> (done: Bool, reward: String?, lit: Bool) {
        let today = Self.today(now), k = d.id + ":complete"
        var out: (done: Bool, reward: String?, lit: Bool) = (false, nil, false)
        if dayDone(m, d, today: today), !JS.truthy(rec(k)["done"]) {
            setRec(k, ["done": .bool(true), "at": .string(today)], now: now)
            for p in d.phrases { addCard(p.en, p.ru, from: d.id, now: now) }
            out.done = true
            out.lit = checkDayGoal(now: now)
        }
        if d.isBoss, dayPassed(m, d, today: today), !JS.truthy(rec(d.id + ":reward")["done"]) {
            setRec(d.id + ":reward", ["done": .bool(true), "at": .string(today)], now: now)
            out.reward = month.reward(for: d)?.text ?? ""
        }
        return out
    }

    // MARK: typing

    public mutating func setDraft(_ key: String, _ text: String, now: Double) { setRec(key, ["draft": .string(text)], now: now) }

    public mutating func setItem(_ key: String, _ i: Int, _ text: String, count: Int, now: Double) {
        var items = rec(key)["items"]?.array ?? []
        while items.count < max(count, i + 1) { items.append(.string("")) }
        items[i] = .string(text)
        setRec(key, ["items": .array(items)], now: now)
    }

    public func items(_ key: String, count: Int) -> [String] {
        let a = rec(key)["items"]?.array ?? []
        return (0..<count).map { $0 < a.count && JS.truthy(a[$0]) ? JS.text(a[$0]) : "" }
    }

    public func draft(_ key: String) -> String { JS.truthy(rec(key)["draft"]) ? JS.text(rec(key)["draft"]) : "" }

    // MARK: conversation with Claude

    public struct Line: Equatable, Sendable, Identifiable {
        public var id: Int
        public var who: String
        public var text: String
        public var ru: String?
        public init(id: Int, who: String, text: String, ru: String? = nil) { self.id = id; self.who = who; self.text = text; self.ru = ru }
    }

    public func log(_ key: String) -> [Line] {
        (rec(key)["log"]?.array ?? []).enumerated().map { i, x in
            Line(id: i, who: JS.text(x["who"]), text: JS.text(x["text"]), ru: x["ru"]?.string.flatMap { $0.isEmpty ? nil : $0 })
        }
    }

    public func myLineCount(_ key: String) -> Int { Self.myLines(rec(key)["log"]).count }

    /// the body of /api/en/talk for send(): my new line after the conversation, the last 40 lines, each up to 800
    public func talkBody(_ key: String, _ t: EnTask, text: String) -> JSONValue {
        var history = rec(key)["log"]?.array ?? []
        history.append(.object(["who": .string("me"), "text": .string(text)]))
        let last = history.suffix(40).map { x -> JSONValue in
            .object(["who": x["who"] ?? .string("me"), "text": .string(String(JS.text(x["text"]).utf16.prefix(800)) ?? JS.text(x["text"]))])
        }
        return .object(["level": .string("A2"), "scenario": .string(String((t.chat ?? "").utf16.prefix(2000)) ?? ""), "history": .array(Array(last))])
    }

    /// after the answer of /api/en/talk: my line and Claude's into the log
    public mutating func recordTalk(_ key: String, mine: String, reply: JSONValue, now: Double) {
        var log = rec(key)["log"]?.array ?? []
        log.append(.object(["who": .string("me"), "text": .string(mine)]))
        log.append(.object(["who": .string("ai"), "text": reply["reply"] ?? .string(""), "ru": reply["reply_ru"] ?? .string("")]))
        setRec(key, ["log": .array(log)], now: now)
    }

    public mutating func restartTalk(_ key: String, now: Double) { setRec(key, ["log": .array([])], now: now) }

    // MARK: the review of the month (reviewHtml): earlier answers to compare

    public func review(_ m: Int, _ d: EnDay, _ t: EnTask) -> [(id: String, at: String?, text: String)] {
        var ids: [String] = []
        let found = t.task.matches(#"W\d+D\d+-[A-Z]+\d*"#) + d.tasks.filter { $0.type == "boss_talk" }.map(\.id)
        for id in found where !ids.contains(id) && id != t.id { ids.append(id) }
        return ids.compactMap { id -> (id: String, at: String?, text: String)? in
            let r = rec("m\(m):\(id)")
            let text = JS.truthy(r["answer"]) ? JS.text(r["answer"]) : JS.truthy(r["draft"]) ? JS.text(r["draft"]) : ""
            guard !text.isEmpty else { return nil }
            return (id, r["tries"]?.array?.first?["at"]?.string, text)
        }
    }

    /// the table of XP on Прогресс: every try, the newest first
    public func xpRows() -> [(at: String, id: String, score: Int, xp: Int, passed: Bool)] {
        steps.filter { $0.key.range(of: #"^m\d+:W\d+D\d+-"#, options: .regularExpression) != nil }
            .flatMap { k, v -> [(at: String, id: String, score: Int, xp: Int, passed: Bool)] in
                (v["tries"]?.array ?? []).map { x -> (at: String, id: String, score: Int, xp: Int, passed: Bool) in
                    (JS.text(x["at"]), String(k.split(separator: ":", maxSplits: 1).last ?? ""), EnglishCourse.int(x["score"]),
                     EnglishCourse.int(x["xp"]), JS.truthy(x["passed"]))
                }
            }
            .sorted { a, b in a.at != b.at ? JS.less(b.at, a.at) : JS.less(b.id, a.id) }
    }

    public func mistakes() -> [(said: String, better: String, why: String)] {
        errors.values.sorted { JS.less(JS.text($1["at"]), JS.text($0["at"])) }.prefix(30)
            .map { x -> (said: String, better: String, why: String) in (JS.text(x["said"]), JS.text(x["better"]), JS.text(x["why"])) }
    }
}

extension String {
    /// String.prototype.trim(): whitespace and line ends from both sides
    public var jsTrimmed: String { trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}"))) }

    func matches(_ pattern: String) -> [String] {
        guard let re = try? NSRegularExpression(pattern: pattern) else { return [] }
        let ns = self as NSString
        return re.matches(in: self, range: NSRange(location: 0, length: ns.length)).map { ns.substring(with: $0.range) }
    }
}

extension APIClient {
    /// POST /api/en/check: Claude checks a task of the month by the lesson's criteria (submit() of english.js)
    public func englishCheck(month: Int, taskId: String, answer: String) async throws -> JSONValue {
        try await ai("/api/en/check", ["month": .number(Double(month)), "task_id": .string(taskId), "answer": .string(answer)])
    }

    /// POST /api/en/talk: Claude's next line in a conversation of a task (send() of english.js)
    public func englishTalk(_ body: JSONValue) async throws -> JSONValue {
        try await ai("/api/en/talk", body.object ?? [:])
    }

    /// GET /api/en/audio: voice recordings of the earlier course that are still in the database
    public func englishOldAudio() async throws -> (count: Int, bytes: Int) {
        let v = try await call("GET", "/api/en/audio")
        return (v["items"]?.array?.count ?? 0, EnglishCourse.int(v["used"]))
    }

    public func dropEnglishOldAudio() async throws -> Int { Int(JS.number(try await call("DELETE", "/api/en/audio")["deleted"])) }
}
