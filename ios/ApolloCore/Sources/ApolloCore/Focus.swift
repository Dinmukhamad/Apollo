import Foundation

/// Focus blocks, as public/focus.js keeps them: one block for the whole account (the site and the app share them through
/// GET/PUT /api/focus). A block runs MIN minutes; leaving for longer than GRACE seconds breaks it, a short absence only
/// moves its end. The minutes of a block are the study time of the course where they passed (credited once).
/// Here the learner is «on the site» while the app is in the foreground.
public struct FocusBlock: Equatable, Sendable {
    public var s: Int            // start, ms (also the block's number)
    public var m: Int            // length, minutes
    public var f: Double         // seconds studied
    public var a: Double         // seconds away
    public var n: Int            // absences
    public var r: String         // run | stop | broken | done
    public var t: Double         // until when study is counted, ms
    public var w: Double         // since when nobody is here, ms (0 — someone is)
    public var ok: Double        // until when an absence by a link counts as study, ms
    public var c: [String: Double]?  // seconds of study by course
    public var k: [String: Double]?  // minutes already credited to courses

    static let known = ["run", "stop", "broken", "done"]
    static let end: [String: Int] = ["stop": 1, "broken": 2, "done": 3]

    /// cleanBlock(): nil for what is not a block
    public init?(json b: JSONValue) {
        guard case .object = b, let s = b["s"]?.number, s == s.rounded(), s > 0, let r = b["r"]?.string, Self.known.contains(r) else { return nil }
        func num(_ v: JSONValue?) -> Double { if let x = v?.number, x.isFinite, x >= 0 { return x }; return 0 }
        let mv = b["m"]?.number ?? 0
        self.s = Int(s)
        m = mv == mv.rounded() && mv > 0 && mv <= 180 ? Int(mv) : FocusEngine.minutes
        f = min(Double(m * 60), num(b["f"]))
        a = num(b["a"])
        n = Int(num(b["n"]).rounded(.down))
        self.r = r
        let tv = num(b["t"])
        t = tv != 0 ? tv : s
        w = num(b["w"])
        ok = num(b["ok"])
        func per(_ v: JSONValue?) -> [String: Double]? {
            guard let o = v?.object else { return nil }
            var out: [String: Double] = [:]
            for (x, y) in o where x.range(of: "^[a-z]{2}$", options: .regularExpression) != nil {
                if let d = y.number, d.isFinite, d >= 0 { out[x] = d }
            }
            return out
        }
        if case .object = b["c"] ?? .null { c = per(b["c"]) }
        if case .object = b["k"] ?? .null { k = per(b["k"]) }
    }

    public init(start: Int, minutes: Int) {
        s = start; m = minutes; f = 0; a = 0; n = 0; r = "run"; t = Double(start); w = 0; ok = 0; c = [:]; k = [:]
    }

    public var json: JSONValue {
        var o: [String: JSONValue] = ["s": .number(Double(s)), "m": .number(Double(m)), "f": .number(f), "a": .number(a), "n": .number(Double(n)),
                                      "r": .string(r), "t": .number(t), "w": .number(w), "ok": .number(ok)]
        if let c { o["c"] = .object(c.mapValues { .number($0) }) }
        if let k { o["k"] = .object(k.mapValues { .number($0) }) }
        return .object(o)
    }

    /// mergeBlock(): two copies of one block — the finished one over the running one, then the later, the larger numbers
    public static func merge(_ a: FocusBlock, _ b: FocusBlock) -> FocusBlock {
        let ea = end[a.r] ?? 0, eb = end[b.r] ?? 0
        let aWins = (ea != 0) != (eb != 0) ? ea > eb : a.t != b.t ? a.t > b.t : ea >= eb
        var out = aWins ? a : b
        out.f = max(a.f, b.f); out.a = max(a.a, b.a); out.n = max(a.n, b.n); out.t = max(a.t, b.t)
        func both(_ x: [String: Double]?, _ y: [String: Double]?) -> [String: Double] {
            var m = x ?? [:]
            for (course, v) in y ?? [:] { m[course] = max(m[course] ?? 0, v) }
            return m
        }
        if a.c != nil || b.c != nil { out.c = both(a.c, b.c) }
        if a.k != nil || b.k != nil { out.k = both(a.k, b.k) }
        return out
    }

    public static func mergeDay(_ x: [FocusBlock], _ y: [FocusBlock]) -> [FocusBlock] {
        var order: [Int] = [], by: [Int: FocusBlock] = [:]
        for b in x + y {
            if let have = by[b.s] { by[b.s] = merge(have, b) } else { by[b.s] = b; order.append(b.s) }
        }
        return order.map { by[$0]! }.stableSorted { $0.s < $1.s }
    }

    public static func cleanDay(_ v: JSONValue?) -> [FocusBlock] {
        guard let l = v?.array else { return [] }
        return mergeDay([], l.compactMap(FocusBlock.init(json:)))
    }
}

/// The focus blocks of an account and the rules of focus.js that change them. Times are milliseconds since 1970, dates
/// are study dates (Asia/Qyzylorda). `course` is the course whose screen is open: its seconds go to it.
public struct FocusEngine: Sendable {
    public static let minutes = 25, rest = 5, grace = 60.0, allow = 10, skip = 5.0, heart = 30.0, stale = 3.0, keepDays = 400

    public var days: [String: [FocusBlock]] = [:]
    public var dirty: Set<String> = []
    /// the learner is here (the app in the foreground)
    public var here = false
    public var lastTick: Double = 0
    public var course: String

    public init(course: String = "py") { self.course = course }

    // MARK: the stored copy

    public init(json: JSONValue, course: String = "py", today: String) {
        self.course = course
        let from = StudyDate.add(today, -Self.keepDays) ?? ""
        for (d, l) in json["days"]?.object ?? [:] where StudyDate.isValid(d) && !JS.less(d, from) {
            let c = FocusBlock.cleanDay(l)
            if !c.isEmpty { days[d] = c }
        }
        for d in (json["dirty"]?.object ?? [:]).keys where days[d] != nil { dirty.insert(d) }
    }

    public var json: JSONValue {
        .object(["days": .object(days.mapValues { .array($0.map(\.json)) }), "dirty": .object(Dictionary(uniqueKeysWithValues: dirty.map { ($0, JSONValue.bool(true)) }))])
    }

    /// blocks of another copy (the server's answer): merged into this one
    @discardableResult
    public mutating func merge(_ other: [String: JSONValue]) -> Bool {
        var moved = false
        for (d, l) in other where StudyDate.isValid(d) {
            let m = FocusBlock.mergeDay(days[d] ?? [], FocusBlock.cleanDay(l))
            if m != (days[d] ?? []) { days[d] = m; moved = true }
        }
        return moved
    }

    // MARK: reading

    public func day(_ d: String) -> [FocusBlock] { days[d] ?? [] }
    public func done(_ d: String) -> [FocusBlock] { day(d).filter { $0.r == "done" } }
    public func doneMinutes(_ d: String) -> Int { done(d).reduce(0) { $0 + $1.m } }
    public func broken(_ d: String) -> Int { day(d).filter { $0.r == "broken" }.count }

    /// the running block: the last one today or yesterday (a block started before midnight)
    public func current(today: String) -> (day: String, index: Int)? {
        for d in [today, StudyDate.add(today, -1) ?? ""] {
            if let l = days[d], let b = l.last, b.r == "run" { return (d, l.count - 1) }
        }
        return nil
    }

    public func running(today: String) -> FocusBlock? { current(today: today).map { days[$0.day]![$0.index] } }

    public static func studied(_ b: FocusBlock, _ now: Double) -> Double {
        min(Double(b.m * 60), b.f + (b.w != 0 ? 0 : max(0, (now - b.t) / 1000)))
    }

    func last(today: String) -> FocusBlock? {
        for d in [today, StudyDate.add(today, -1) ?? ""] { if let b = days[d]?.last { return b } }
        return nil
    }

    /// seconds of rest left after a finished block
    public func restLeft(_ now: Double, today: String) -> Double {
        guard let b = last(today: today), b.r == "done" else { return 0 }
        return max(0, (b.t + Double(Self.rest) * 60000 - now) / 1000)
    }

    // MARK: the rules

    /// study from the last time until `at`: the learner was here, the seconds go to this course
    static func bank(_ b: inout FocusBlock, _ at: Double, _ course: String) {
        let add = max(0, min(Double(b.m * 60) - b.f, (at - b.t) / 1000))
        b.f += add
        b.t = max(b.t, at)
        if add != 0 { var c = b.c ?? [:]; c[course] = (c[course] ?? 0) + add; b.c = c }
    }

    static func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }

    /// the learner is back: an absence by a link counts as study, a short one too; longer than GRACE breaks the block.
    /// Returns the seconds away
    static func arrive(_ b: inout FocusBlock, _ now: Double, _ course: String) -> Double {
        let from = b.w != 0 ? b.w : b.t, gap = max(0, (now - from) / 1000)
        if b.w == 0 && gap <= Self.heart + 15 { bank(&b, now, course); return 0 }
        let okTill = min(now, max(from, b.ok))
        b.t = from
        bank(&b, okTill, course)
        var gone = Self.jsRound((now - okTill) / 1000)
        if gone <= Self.skip { bank(&b, now, course); gone = 0 } else { b.a += gone; b.n += 1 }
        b.w = 0; b.ok = 0; b.t = now
        if gone > Self.grace { b.r = "broken" }
        return gone
    }

    /// the minutes of blocks for this course: a running block in whole minutes, a finished one rounded.
    /// Returns what to credit: minutes and the date
    mutating func settle(today: String) -> [(minutes: Int, date: String)] {
        let from = StudyDate.add(today, -2) ?? today
        var out: [(Int, String)] = []
        for d in days.keys.sorted() where !JS.less(d, from) {
            for j in days[d]!.indices {
                var b = days[d]![j]
                guard let c = b.c else { continue }
                let sec = c[course] ?? 0, have = b.k?[course] ?? 0
                let want = b.r == "run" ? (sec / 60).rounded(.down) : Self.jsRound(sec / 60)
                if want > have {
                    var k = b.k ?? [:]; k[course] = want; b.k = k
                    days[d]![j] = b
                    out.append((Int(want - have), d))
                }
            }
        }
        return out
    }

    /// the minutes of blocks not yet credited (after another copy was merged in)
    public mutating func settled(today: String) -> [(minutes: Int, date: String)] { settle(today: today) }

    public struct Change {
        public var credit: [(minutes: Int, date: String)] = []
        /// what to tell the learner, in the site's words
        public var say: String?
        /// the block that changed, after the change
        public var block: FocusBlock?
        public var changed = false

        public init(credit: [(minutes: Int, date: String)] = [], say: String? = nil, block: FocusBlock? = nil, changed: Bool = false) {
            self.credit = credit; self.say = say; self.block = block; self.changed = changed
        }
    }

    /// edit(): a change of the running block, then the minutes are credited
    mutating func edit(now: Double, today: String, _ fn: (inout FocusBlock) -> Double) -> (b: FocusBlock, res: Double, credit: [(minutes: Int, date: String)])? {
        guard let cur = current(today: today) else { return nil }
        var b = days[cur.day]![cur.index]
        let res = fn(&b)
        days[cur.day]![cur.index] = b
        dirty.insert(cur.day)
        let credit = settle(today: today)
        return (days[cur.day]![cur.index], res, credit)
    }

    /// «Начать»
    public mutating func start(now: Double, today: String) -> Change {
        guard current(today: today) == nil else { return Change() }
        days[today, default: []].append(FocusBlock(start: Int(now), minutes: Self.minutes))
        dirty.insert(today)
        here = true
        lastTick = now
        return Change(say: "Фокус-блок: \(Self.minutes) минут. Уход из приложения больше чем на минуту сорвёт его.", block: days[today]!.last, changed: true)
    }

    /// «Остановить»
    public mutating func stop(now: Double, today: String) -> Change {
        let wasHere = here, course = self.course
        guard let e = edit(now: now, today: today, { b in if wasHere && b.w == 0 { Self.bank(&b, now, course) }; b.r = "stop"; return 0 }) else { return Change() }
        let m = Int(Self.jsRound(e.b.f / 60))
        return Change(credit: e.credit, say: "Блок остановлен." + (m > 0 ? " Изученные \(m) мин — во времени в приложении." : ""), block: e.b, changed: true)
    }

    /// the learner left (the app went to the background) at `at`
    public mutating func leave(at: Double, today: String) -> Change {
        guard here else { return Change() }
        here = false
        let course = self.course
        guard let e = edit(now: at, today: today, { b in if b.w == 0 { Self.bank(&b, at, course); b.w = at }; return 0 }) else { return Change() }
        return Change(credit: e.credit, block: e.b)
    }

    /// the learner is back
    public mutating func back(now: Double, today: String) -> Change {
        guard !here else { return Change() }
        here = true
        lastTick = now
        let course = self.course
        let e = edit(now: now, today: today) { b in Self.arrive(&b, now, course) }
        return after(e)
    }

    func after(_ e: (b: FocusBlock, res: Double, credit: [(minutes: Int, date: String)])?) -> Change {
        guard let e else { return Change() }
        var c = Change(credit: e.credit, block: e.b)
        let gone = Int(e.res)
        if e.b.r == "broken" {
            let m = Int(Self.jsRound(e.b.f / 60))
            c.changed = true
            c.say = "Блок сорван: тебя не было в приложении \(Self.secs(gone))." + (m > 0 ? " Изученные \(m) мин остались во времени в приложении." : "")
        } else if Double(gone) >= Self.skip {
            c.say = "Ты уходил на \(Self.secs(gone)) — блок продлён на это время."
        }
        return c
    }

    public mutating func complete(now: Double, today: String) -> Change {
        let course = self.course
        guard let e = edit(now: now, today: today, { b in Self.bank(&b, now, course); b.f = Double(b.m * 60); b.r = "done"; b.t = now; return 0 }) else { return Change() }
        return Change(credit: e.credit, say: "Блок засчитан: \(e.b.m) минут. Отдых \(Self.rest) минут.", block: e.b, changed: true)
    }

    /// once a second: the learner's presence is checked, a finished block is completed, study is banked every HEART seconds
    public mutating func tick(now: Double, today: String, present: Bool) -> [Change] {
        var out: [Change] = []
        // the phone slept: nobody was here since the last second
        if here && lastTick != 0 && now - lastTick > Self.grace * 1000 { out.append(leave(at: lastTick, today: today)) }
        lastTick = now
        if present != here { out.append(here ? leave(at: now, today: today) : back(now: now, today: today)) }
        let course = self.course
        if here, let cur = current(today: today) {
            let b = days[cur.day]![cur.index]
            if b.w != 0 {
                let e = edit(now: now, today: today) { b in Self.arrive(&b, now, course) }
                out.append(after(e))
            } else if Self.studied(b, now) >= Double(b.m * 60) { out.append(complete(now: now, today: today)) }
            else if now - b.t >= Self.heart * 1000 {
                if let e = edit(now: now, today: today, { b in Self.bank(&b, now, course); return 0 }) { out.append(Change(credit: e.credit, block: e.b)) }
            }
        }
        return out
    }

    /// when the app opens: running blocks other than the current one, or idle for STALE hours, are stopped
    public mutating func stopStale(now: Double, today: String) -> [(minutes: Int, date: String)] {
        let cur = current(today: today)
        for (d, l) in days {
            for j in l.indices where l[j].r == "run" {
                let isCur = cur?.day == d && cur?.index == j
                if !isCur || now - (l[j].w != 0 ? l[j].w : l[j].t) > Self.stale * 3_600_000 { days[d]![j].r = "stop"; dirty.insert(d) }
            }
        }
        return settle(today: today)
    }

    /// the server answered the days sent: merged; a day not changed meanwhile is no longer dirty
    public mutating func pushed(_ sent: [String: [FocusBlock]], answer: [String: JSONValue], today: String) -> [(minutes: Int, date: String)] {
        for (d, snap) in sent {
            let untouched = (days[d] ?? []) == snap
            days[d] = FocusBlock.mergeDay(days[d] ?? [], FocusBlock.cleanDay(answer[d]))
            if untouched { dirty.remove(d) }
        }
        return settle(today: today)
    }

    public static func secs(_ x: Int) -> String { x < 60 ? "\(x) с" : "\(x / 60) мин" + (x % 60 != 0 ? " \(x % 60) с" : "") }
    public static func mmss(_ x: Double) -> String { let v = max(0, Int(x.rounded(.up))); return "\(v / 60):" + String(v % 60).leftPadded(to: 2) }
}
