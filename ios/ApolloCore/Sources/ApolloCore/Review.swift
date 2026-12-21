import Foundation

/// One card of «Повторение дня»: a test question, a task with autotests or an interview question, taken from the lesson
/// itself (rvCards() of index.html).
public struct ReviewCard: Identifiable, Sendable {
    public enum Kind: String, Sendable { case q, t, e }
    public enum Source: String, Sendable { case quiz, task, ls, iv }
    /// «<review key>#<n>» — the name of its answer in notes.rv
    public let k: String
    public let kind: Kind
    public let src: Source
    /// the review it belongs to
    public let topic: String
    let weak: Int
    /// the question of the lesson test, the task, the step of a course lesson, or {q, a} of the interview
    public let item: JSONValue
    /// a course lesson's id («9-2»), for its steps
    public let lesson: String?
    public var id: String { k }
    /// the same card as another one (the site compares the objects)
    let ident: String

    func at(_ j: Int, _ topic: String) -> ReviewCard {
        ReviewCard(k: "\(topic)#\(j)", kind: kind, src: src, topic: topic, weak: weak, item: item, lesson: lesson, ident: ident)
    }

    /// how the tests name a card: the question text, the task id, «lesson:step» or the interview question
    public var ref: String {
        switch src {
        case .iv: return JS.text(item["q"])
        case .quiz: return JS.text(item["q"])
        case .task: return JS.text(item["id"])
        case .ls: return "\(lesson ?? ""):\(JS.text(item["id"]))"
        }
    }
}

/// what notes.rv keeps for today: how many topics, the answers, the code, the written answers and the tries
public struct ReviewDay: Sendable {
    public var n = 3
    public var res: [String: JSONValue] = [:]
    public var code: [String: String] = [:]
    public var ans: [String: String] = [:]
    public var tries: [String: Int] = [:]
}

public struct ReviewSession {
    public let done: [PythonRules.ReviewItem]
    public let list: [PythonRules.ReviewItem]
    public let rest: Int
    public let next: String?
}

extension PythonCourse {
    public static let reviewTopics = 3
    public static let reviewNames: [ReviewCard.Kind: String] = [.q: "вопрос", .t: "задача", .e: "объяснение"]

    /// h53() of the site: a 53-bit string hash, in base 36
    public static func h53(_ s: String) -> String {
        var a: UInt32 = 0xdeadbeef, b: UInt32 = 0x41c6ce57
        for c in s.utf16 {
            a = (a ^ UInt32(c)) &* 2654435761
            b = (b ^ UInt32(c)) &* 1597334677
        }
        a = ((a ^ (a >> 16)) &* 2246822507) ^ ((b ^ (b >> 13)) &* 3266489909)
        b = ((b ^ (b >> 16)) &* 2246822507) ^ ((a ^ (a >> 13)) &* 3266489909)
        return String((UInt64(b & 2097151) << 32) + UInt64(a), radix: 36)
    }

    static func hintRank(_ h: JSONValue?) -> Int {
        let s = JS.truthy(h) ? JS.text(h) : "H0"
        return hintOrder.firstIndex(of: s) ?? -1
    }

    // MARK: reading

    /// rvState() without changing anything: today's session, or a new one
    public func reviewDay() -> ReviewDay {
        guard let r = note("rv", today), let res = r["res"], JS.truthy(res) else { return ReviewDay() }
        var d = ReviewDay()
        let n = JS.number(r["n"])
        d.n = n.isFinite && n > 0 ? Int(n) : 3
        d.res = res.object ?? [:]
        for (k, v) in r["code"]?.object ?? [:] { if let s = v.string { d.code[k] = s } }
        for (k, v) in r["ans"]?.object ?? [:] { if let s = v.string { d.ans[k] = s } }
        for (k, v) in r["tries"]?.object ?? [:] { let t = JS.number(v); if t.isFinite { d.tries[k] = Int(t) } }
        return d
    }

    /// how shaky a lesson is: questions answered wrong, tasks solved with H2+ hints or after 3+ tries
    func reviewWeak(_ r: PythonRules.ReviewItem) -> Int {
        let id = r.log.id
        var n = (state["quiz"]?[id]?["qs"]?.array ?? []).filter { $0 == .number(2) || $0 == .number(3) }.count
        for (k, v) in state["tasks"]?.object ?? [:] where k.hasPrefix(id + "t") {
            if Self.hintRank(v["hint"]) >= 2 || JS.number(v["attempts"]) >= 3 { n += 1 }
        }
        return n
    }

    /// due today: lessons learned here before those recorded from Stepik, the longest waiting first, then the shakiest
    public func reviewQueue() -> [PythonRules.ReviewItem] {
        let weak = Dictionary(rules.reviewItems().map { ($0.key, reviewWeak($0)) }, uniquingKeysWith: { a, _ in a })
        return rules.reviewItems().filter { !$0.passed && !JS.less(today, $0.due) }.stableSorted { a, b in
            if a.stepik != b.stepik { return !a.stepik }
            if a.due != b.due { return JS.less(a.due, b.due) }
            return (weak[a.key] ?? 0) > (weak[b.key] ?? 0)
        }
    }

    /// the topics recorded today by the session
    public func reviewsDone() -> [PythonRules.ReviewItem] {
        rules.reviewItems().filter { $0.record?["date"] == .string(today) && $0.record?["cards"]?.array != nil }
    }

    /// rvSession(): the topics recorded today, those still to do, how many wait in the queue and the next date.
    /// `tried` — topics whose material was looked for: those without cards are left out
    public func reviewSession(tried: Set<String>, lessons: [String: JSONValue]) -> ReviewSession {
        let st = reviewDay(), done = reviewsDone()
        let q = reviewQueue().filter { !tried.contains($0.key) || reviewCards($0, lessons: lessons) != nil }
        let list = Array(q.prefix(max(0, st.n - done.count)))
        let next = rules.reviewItems().first { !$0.passed && JS.less(today, $0.due) }?.due
        return ReviewSession(done: done, list: list, rest: q.count - list.count, next: next)
    }

    /// rvCards(): the cards of a topic, the same all day — the weakest items first, then in turn with the interval.
    /// nil — the material is not loaded yet, or the lesson has nothing to ask
    public func reviewCards(_ r: PythonRules.ReviewItem, lessons: [String: JSONValue]) -> [ReviewCard]? {
        let n = r.log.week.n, i = r.log.index
        guard let L = lessonData(n, i) else { return nil }
        let last4 = String(Self.h53(r.key).suffix(4))
        let turn = max(0, [1, 3, 7, 14].firstIndex(of: r.interval) ?? -1) + (Int(last4, radix: 36) ?? 0)
        func pick(_ list: [ReviewCard], skip: ReviewCard? = nil) -> ReviewCard? {
            let l = list.filter { $0.ident != skip?.ident }
            guard let top = l.map(\.weak).max() else { return nil }
            let pool = l.filter { $0.weak == top }
            return pool[turn % pool.count]
        }
        var qs: [ReviewCard] = [], ts: [ReviewCard] = []
        func card(_ kind: ReviewCard.Kind, _ src: ReviewCard.Source, _ item: JSONValue, _ lesson: String?, _ weak: Int, _ ident: String) -> ReviewCard {
            ReviewCard(k: "", kind: kind, src: src, topic: r.key, weak: weak, item: item, lesson: lesson, ident: ident)
        }
        if let nums = L["stepik"]?.array, !nums.isEmpty {
            let les = nums.map { lessons[LessonsIndex.id(JS.text($0))] }
            guard les.allSatisfy({ $0 != nil }) else { return nil }
            for l in les.compactMap({ $0 }) {
                let lid = JS.text(l["id"])
                for s in l["steps"]?.array ?? [] {
                    let type = s["type"]?.string, sid = JS.text(s["id"]), rec = courseRecord(lid, sid)
                    let isQ = (type == "choice" && !(s["options"]?.array ?? []).isEmpty) || ((type == "input" || type == "predict") && s["answer"] != nil)
                    if isQ { qs.append(card(.q, .ls, s, lid, (JS.truthy(rec["ok"]) ? 0 : 2) + (JS.number(rec["n"]) > 1 ? 1 : 0), "ls:\(lid):\(sid)")) }
                }
                for s in l["steps"]?.array ?? [] where s["type"] == .string("task") && !(s["tests"]?.array ?? []).isEmpty {
                    let sid = JS.text(s["id"]), rec = courseRecord(lid, sid)
                    let h = JS.number(rec["h"])
                    let weak = (JS.truthy(rec["h"]) ? Int(h) : 0) * 2 + (JS.number(rec["n"]) >= 3 ? 1 : 0) + (JS.truthy(rec["ok"]) ? 0 : 1)
                    ts.append(card(.t, .ls, s, lid, weak, "ls:\(lid):\(sid)"))
                }
            }
        } else {
            let marks = state["quiz"]?[r.log.id]?["qs"]?.array ?? []
            for (k, q) in (L["quiz"]?.array ?? []).enumerated() {
                let m = k < marks.count ? marks[k] : nil
                qs.append(card(.q, .quiz, q, nil, m == .number(3) ? 2 : m == .number(2) ? 1 : 0, "quiz:\(k)"))
            }
            for t in L["tasks"]?.array ?? [] {
                guard let kind = t["kind"]?.string, ["io", "fn", "sql"].contains(kind), !(t["tests"]?.array ?? []).isEmpty else { continue }
                let rec = task(Self.taskId(n, i, t))
                let weak = max(0, Self.hintRank(rec?["hint"])) * 2 + (JS.number(rec?["attempts"]) >= 3 ? 1 : 0) + (JS.truthy(rec?["passed"]) ? 0 : 1)
                ts.append(card(.t, .task, t, nil, weak, "task:\(JS.text(t["id"]))"))
            }
        }
        let q1 = pick(qs), taskCard = pick(ts)
        var iv: ReviewCard?
        if let list = L["interview"]?.array, !list.isEmpty {
            iv = card(.e, .iv, list[turn % list.count], nil, 0, "iv")
        }
        let cards = [q1, taskCard ?? pick(qs, skip: q1), iv ?? (taskCard != nil ? pick(qs, skip: q1) : nil)].compactMap { $0 }
        return cards.isEmpty ? nil : cards.enumerated().map { $0.element.at($0.offset, r.key) }
    }

    // MARK: changes

    /// rvState(): today's session in notes.rv; the sessions of other days go away
    mutating func ensureReviewDay() {
        if let r = note("rv", today), let res = r["res"], JS.truthy(res) { return }
        if state["notes"] == nil { state["notes"] = .emptyObject }
        state["notes"]?["rv"] = .object([today: .object(["n": .number(Double(Self.reviewTopics)), "res": .emptyObject, "code": .emptyObject,
                                                         "ans": .emptyObject, "tries": .emptyObject])])
    }

    mutating func setReview(_ field: String, _ k: String, _ v: JSONValue?) {
        ensureReviewDay()
        if state["notes"]?["rv"]?[today]?[field] == nil { state["notes"]?["rv"]?[today]?[field] = .emptyObject }
        state["notes"]?["rv"]?[today]?[field]?[k] = v
    }

    /// the answer of a card
    public mutating func reviewSet(_ c: ReviewCard, _ res: JSONValue) { setReview("res", c.k, res) }

    public mutating func reviewCode(_ c: ReviewCard, _ code: String) { setReview("code", c.k, .string(code.jsPrefix(5000))) }
    public mutating func reviewAnswer(_ c: ReviewCard, _ text: String) { setReview("ans", c.k, .string(text.jsPrefix(4000))) }

    /// «Ещё N темы»
    public mutating func reviewMore() {
        ensureReviewDay()
        let n = Double(reviewsDone().count + Self.reviewTopics)
        state["notes"]?["rv"]?[today]?["n"] = .number(n)
    }

    /// «Проверить» of a question: the options chosen, or the answer written
    public mutating func reviewCheck(_ c: ReviewCard, picked: [Int], text: String) -> CheckResult {
        let x = c.item
        let choosing = c.src == .quiz ? x["t"] != .string("out") : x["type"] == .string("choice")
        let ok: Bool
        let given: JSONValue
        if choosing {
            guard !picked.isEmpty else { return .refused("Сначала выбери ответ.") }
            let right: [Double]
            if c.src == .quiz { right = x["t"] == .string("one") ? [JS.number(x["a"])] : (x["a"]?.array ?? []).map { JS.number($0) } }
            else { right = x["right"]?.array.map { $0.map { JS.number($0) } } ?? [JS.number(x["right"])] }
            let g = picked.map(Double.init)
            ok = g.count == right.count && right.allSatisfy { g.contains($0) }
            given = .array(picked.map { .number(Double($0)) })
        } else {
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .refused("Сначала напиши ответ.") }
            if c.src == .quiz {
                ok = (x["a"]?.array ?? []).contains { Self.normOut(Self.plain($0)) == Self.normOut(text) }
            } else {
                let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
                let num = JS.number(.string(t.replacingFirst(",", with: ".")))
                let answer = x["answer"].flatMap { $0.isNull ? nil : Self.plain($0) } ?? ""
                ok = Self.normOut(text) == Self.normOut(answer)
                    || (JS.truthy(x["numeric"]) && num.isFinite && abs(num - JS.number(x["answer"])) < 1e-9)
            }
            given = .string(text.jsPrefix(2000))
        }
        reviewSet(c, .object(["ok": .bool(ok), "given": given]))
        return ok ? .right : .wrong
    }

    /// a run of the task's tests: a try is counted; all tests passed — the card is answered
    public mutating func reviewTaskRun(_ c: ReviewCard, allPassed: Bool?) {
        let tries = (reviewDay().tries[c.k] ?? 0) + 1
        setReview("tries", c.k, .number(Double(tries)))
        if allPassed == true { reviewSet(c, .object(["ok": .bool(true), "tries": .number(Double(tries))])) }
    }

    /// «Не помню — показать решение»
    public mutating func reviewGiveUp(_ c: ReviewCard) { reviewSet(c, .object(["ok": .bool(false), "gave": .bool(true)])) }

    /// «Ответил верно» / «Не смог» after comparing with the course's answer
    public mutating func reviewSelf(_ c: ReviewCard, ok: Bool) { reviewSet(c, .object(["ok": .bool(ok), "self": .bool(true)])) }

    /// rvRecord(): a topic counts when its task passes and at most one other card is wrong
    @discardableResult
    public mutating func reviewRecord(_ r: PythonRules.ReviewItem, _ cards: [ReviewCard]) -> String {
        let st = reviewDay()
        let res = cards.map { (kind: $0.kind, ok: JS.truthy(st.res[$0.k]?["ok"])) }
        let task = res.first { $0.kind == .t }, wrong = res.filter { $0.kind != .t && !$0.ok }.count
        let outcome = (task == nil || task!.ok) && wrong <= 1 ? "passed" : "repeat"
        let note = "Повторение дня: " + res.map { "\(Self.reviewNames[$0.kind]!) \($0.ok ? "✓" : "✗")" }.joined(separator: ", ") + "."
        let old = state["reviews"]?[r.key]?["attempts"]?.array ?? []
        let attempt: JSONValue = .object(["date": .string(today), "outcome": .string(outcome), "note": .string(note)])
        if state["reviews"] == nil { state["reviews"] = .emptyObject }
        state["reviews"]?[r.key] = .object(["date": .string(today), "outcome": .string(outcome), "note": .string(note),
                                             "attempts": .array(old + [attempt]),
                                             "cards": .array(res.map { .object(["t": .string($0.kind.rawValue), "ok": .bool($0.ok)]) })])
        return outcome
    }

    /// rvSweep(): topics whose cards were all answered but not recorded (the app closed before «Дальше»)
    @discardableResult
    public mutating func reviewSweep(tried: Set<String>, lessons: [String: JSONValue], showing: String?) -> Bool {
        let st = reviewDay()
        var any = false
        for r in reviewSession(tried: tried, lessons: lessons).list {
            guard let cards = reviewCards(r, lessons: lessons), cards.allSatisfy({ st.res[$0.k] != nil }), !cards.contains(where: { $0.k == showing }) else { continue }
            reviewRecord(r, cards)
            any = true
        }
        return any
    }

    /// what a topic is about, for its line: «Н4.2 · Названия»
    public func reviewTitle(_ r: PythonRules.ReviewItem) -> String {
        "Н\(r.log.week.n).\(r.log.index + 1) · \(r.log.week.days[r.log.index].title)"
    }

    /// «просрочено с 12 дек · +3 дня»
    public func reviewWhen(_ r: PythonRules.ReviewItem, format: (String) -> String) -> String {
        let late = JS.less(r.due, today)
        let what = r.record?["outcome"] == .string("repeat") ? "повтор после ошибки" : "+\(r.interval) \(Plural.ru(r.interval, "день", "дня", "дней"))"
        return (late ? "просрочено с " + format(r.due) : "сегодня") + " · " + what + (r.stepik ? " · пройдено на Stepik" : "")
    }
}

extension PyJobs {
    /// how long a review task may take: SQL 20 s, otherwise 0.8 s a test and at least 8 s (rvRun)
    public static func reviewLimit(_ t: JSONValue, course: Bool) -> Int {
        !course && t["kind"] == .string("sql") ? 20000 : max(8000, (t["tests"]?.array?.count ?? 0) * 800)
    }
}

extension String {
    func replacingFirst(_ a: String, with b: String) -> String {
        guard let r = range(of: a) else { return self }
        return replacingCharacters(in: r, with: b)
    }
}
