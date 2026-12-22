import Foundation
import XCTest
@testable import ApolloCore

/// The English course of the app against the site's own public/english.js (ios/tools/make_english.mjs): on the same
/// records the app finds the same day, debts, streak, rank and cards due, sends the same answer, and its own changes —
/// a checked answer, a card answered, minutes counted — leave the records exactly as the site would.
final class EnglishTests: XCTestCase {
    static func data() throws -> (file: JSONValue, months: [EnMonth]) {
        let file = try Fixture.json("english_course.json")
        return (file, [EnMonth(n: 1, json: file["month"]!)])
    }

    func num(_ v: Int) -> JSONValue { .number(Double(v)) }

    func computed(_ c: EnglishCourse, today: String, now: Double) -> JSONValue {
        let w = c.whereAmI(today: today), s = c.streak(today: today), xp = c.xpTotal(), r = EnglishCourse.rank(xp)
        var tasks: [String: JSONValue] = [:], days: [String: JSONValue] = [:]
        for d in c.months[0].days {
            for t in d.tasks {
                let x = c.taskState(1, t, today: today)
                tasks[t.id] = .object(["passed": .bool(x.passed), "tried": .bool(x.tried), "failed": .bool(x.failed),
                                       "retryOn": x.retryOn.map(JSONValue.string) ?? .null, "open": .bool(x.open), "xpNext": num(x.xpNext),
                                       "answer": .string(c.answer(1, t))])
            }
            days[d.id] = .object(["done": .bool(c.dayDone(1, d, today: today)), "passed": .bool(c.dayPassed(1, d, today: today)),
                                  "xp": num(c.dayXP(1, d)), "max": num(d.maxXP), "kind": .string(d.kindName), "minutes": .string(d.minutes)])
        }
        return .object([
            "summary": c.summary(now), "xp": num(xp), "rank": rank(r),
            "where": .object(["at": w.at.map { .string($0.day.id) } ?? .null, "debts": .array(w.debts.map { .string($0.task!.id) }),
                              "later": .array(w.later.map { .string($0.task!.id) }), "done": num(w.done), "total": num(w.total)]),
            "streak": .object(["cur": num(s.current), "best": num(s.best), "rests": .array(s.rests.sorted(by: JS.less).map(JSONValue.string)),
                               "doneToday": .bool(s.doneToday), "risk": .bool(s.risk), "minutes": num(s.minutes), "goal": num(s.goal), "total": num(s.total)]),
            "due": .array(c.dueCards(today: today).map { .string($0.id) }),
            "tasks": .object(tasks), "days": .object(days),
        ])
    }

    func rank(_ r: EnglishCourse.Rank) -> JSONValue {
        .object(["L": num(r.level), "name": .string(r.name), "floor": num(r.floor),
                 "next": r.next.map { .object(["xp": num($0.xp), "name": .string($0.name)]) } ?? .null,
                 "into": num(r.into), "need": num(r.need), "pct": .number(r.pct)])
    }

    /// the cards due on the same day may come in another order on the site (the order they were added): by id here
    func comparable(_ v: JSONValue, _ state: JSONValue) -> JSONValue {
        var o = v.object!
        let cards = state["cards"]?.object ?? [:]
        o["due"] = .array((v["due"]?.array ?? []).sorted { a, b in
            let x = JS.text(cards[a.string!]?["due"]), y = JS.text(cards[b.string!]?["due"])
            return x != y ? JS.less(x, y) : JS.less(a.string!, b.string!)
        })
        return .object(o)
    }

    func testRulesMatchEnglishJS() throws {
        let d = try Self.data(), today = d.file["today"]!.string!, now = d.file["now"]!.number!
        XCTAssertEqual(d.months[0].days.count, 20)
        for (i, k) in d.file["cases"]!.array!.enumerated() {
            let c = EnglishCourse(state: k["state"], months: d.months)
            var want = k.object!
            for f in ["state", "actions", "end"] { want[f] = nil }
            let got = computed(c, today: today, now: now)
            if let diff = firstDifference(got, comparable(.object(want), k["state"]!)) { XCTFail("case \(i): \(diff)") }
        }
    }

    func testChangesMatchEnglishJS() throws {
        let d = try Self.data(), today = d.file["today"]!.string!, now = d.file["now"]!.number!
        var checks = 0, passed = 0, cards = 0, unsent = 0
        for (i, k) in d.file["cases"]!.array!.enumerated() {
            var c = EnglishCourse(state: k["state"], months: d.months)
            for (j, a) in k["actions"]!.array!.enumerated() {
                let at = a["now"]!.number!, name = "case \(i) action \(j) \(a["kind"]!.string!)"
                switch a["kind"]!.string! {
                case "check":
                    let key = "m1:" + a["task"]!.string!, typed = a["typed"]!.object!
                    c.setRec(key, typed, now: at)
                    let t = try XCTUnwrap(c.place(of: key)?.task)
                    let answer = c.answer(1, t)
                    XCTAssertEqual(answer, a["answer"]!.string!, name)
                    if EnglishCourse.hasWords(answer) {
                        let r = try XCTUnwrap(c.record(key, answer: answer, data: a["data"]!, now: at), name)
                        checks += 1; if r.passed { passed += 1 }
                    } else { unsent += 1 }
                case "card":
                    c.answerCard(a["id"]!.string!, knew: a["knew"]!.bool!, now: at); cards += 1
                default:
                    c.credit(Int(a["n"]!.number!), on: EnglishCourse.today(at), now: at)
                }
                if let diff = firstDifference(c.state, a["after"]) { XCTFail("\(name): \(diff)"); return }
            }
            if let diff = firstDifference(computed(c, today: today, now: now), comparable(k["end"]!, c.state)) { XCTFail("case \(i) end: \(diff)") }
            Fixture.dump("encourse-\(i)", c.state)
        }
        XCTAssertGreaterThan(checks, 25)
        XCTAssertGreaterThan(passed, 10)
        XCTAssertGreaterThan(cards, 10)
        _ = unsent
    }

    func testWordsHashesAndRanks() throws {
        let f = try Fixture.json("english_course.json")
        for p in f["hashes"]!.array! { XCTAssertEqual(EnglishCourse.hash(p.array![0].string!), p.array![1].string!) }
        for p in f["words"]!.array! { XCTAssertEqual(EnglishCourse.countWords(p.array![0].string!), Int(p.array![1].number!), p.array![0].string!) }
        for p in f["ranks"]!.array! {
            XCTAssertEqual(rank(EnglishCourse.rank(Int(p.array![0].number!))), p.array![1])
        }
        XCTAssertFalse(EnglishCourse.hasWords("1) —\n2) —"))
        XCTAssertTrue(EnglishCourse.hasWords("1) —\n2) I am"))
    }

    func testTheCardOnMyCoursesReadsTheSummary() throws {
        let d = try Self.data(), now = d.file["now"]!.number!, today = d.file["today"]!.string!
        let k = d.file["cases"]!.array![5]
        var c = EnglishCourse(state: k["state"], months: d.months)
        c.addMinutes(10, now: now)
        let s = EnglishSummary(state: c.state, today: today), w = c.whereAmI(today: today)
        XCTAssertEqual(s.done, w.done)
        XCTAssertEqual(s.xp, c.xpTotal())
        XCTAssertEqual(s.debts, w.debts.count)
        XCTAssertEqual(s.next?.day, w.at?.day.n)
        XCTAssertEqual(s.streak, c.streak(today: today).current)
        XCTAssertEqual(s.due, c.dueCards(today: today).count)
    }

    func testConversationBodyIsTheSites() throws {
        let d = try Self.data(), now = d.file["now"]!.number!
        var c = EnglishCourse(state: nil, months: d.months)
        let t = try XCTUnwrap(d.months[0].days.flatMap(\.tasks).first { $0.chat != nil })
        let key = EnglishCourse.key(1, t)
        for n in 0..<25 { c.recordTalk(key, mine: "line \(n)", reply: .object(["reply": .string("ok \(n)"), "reply_ru": .string("да")]), now: now) }
        let body = c.talkBody(key, t, text: String(repeating: "a", count: 900))
        XCTAssertEqual(body["history"]?.array?.count, 40)
        XCTAssertEqual(body["history"]?.array?.last?["text"]?.string?.count, 800)
        XCTAssertEqual(body["history"]?.array?.last?["who"]?.string, "me")
        XCTAssertEqual(body["level"]?.string, "A2")
        XCTAssertEqual(c.myLineCount(key), 25)
        c.restartTalk(key, now: now)
        XCTAssertTrue(c.log(key).isEmpty)
    }
}
