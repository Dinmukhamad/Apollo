import Foundation
import XCTest
@testable import ApolloCore

/// XP, achievements, the streak, the world checks and «Повторение дня» of the app against the site's own answers
/// (ios/tools/make_progress.mjs) for the same records and material; the records the app writes are judged by the
/// site's validate() (ios/tools/check_dump.mjs, files lesson-*).
final class ProgressTests: XCTestCase {
    struct Data_ { let file: JSONValue; let content: [Int: JSONValue]; let index: LessonsIndex; let lessons: [String: JSONValue] }
    static var cache: Data_?

    static func fixtures() throws -> Data_ {
        if let c = cache { return c }
        let file = try Fixture.json("progress_python.json")
        var content: [Int: JSONValue] = [:]
        for w in file["weeks"]?.array ?? [] {
            let n = w.int!
            content[n] = try JSONValue(parsing: LessonTests.repoFile(String(format: "content/w%02d.json", n)))
        }
        let index = LessonsIndex(json: try JSONValue(parsing: LessonTests.repoFile("lessons/index.json")))
        var lessons: [String: JSONValue] = [:]
        for s in index.sections { for l in s.lessons { if let r = l.ready { lessons[r] = try JSONValue(parsing: LessonTests.repoFile("lessons/\(r).json")) } } }
        cache = Data_(file: file, content: content, index: index, lessons: lessons)
        return cache!
    }

    var today: String { Self.cache!.file["today"]!.string! }

    func course(_ state: JSONValue) throws -> PythonCourse {
        let d = try Self.fixtures()
        return PythonCourse(state: state, today: d.file["today"]!.string!, content: d.content, index: d.index)
    }

    func num(_ v: Double) -> JSONValue { .number(v) }

    func testHashIsTheSite() {
        let expect = [("", "wvjl67o803"), ("a", "262p94epp1d"), ("w1d1@2026-11-02+1", "14f381ni960"), ("Привет, мир 🌍", "24c0ma383ne"),
                      ("w44d5@2027-08-30+14", "265ol4sc3v8")]
        for (s, h) in expect { XCTAssertEqual(PythonCourse.h53(s), h, s) }
    }

    func testXPAchievementsStreakWorldsMatchSite() throws {
        let d = try Self.fixtures()
        let cases = try XCTUnwrap(d.file["cases"]?.array)
        XCTAssertGreaterThan(cases.count, 10)
        for (c, k) in cases.enumerated() {
            let r = PythonRules(state: k["state"]!, today: today), name = "case \(c)"
            let x = r.xpParts(), ex = k["xp"]!
            let got: JSONValue = .object(["lessons": num(x.lessons), "ind": num(x.ind), "reviews": num(x.reviews), "weeks": num(x.weeks),
                                          "worlds": num(x.worlds), "practice": num(x.practice), "total": num(x.total)])
            if let diff = firstDifference(got, ex) { XCTFail("\(name) xp: \(diff)") }
            XCTAssertEqual(r.xpTotal(), Int(x.total), name)
            let lv = PythonRules.levelInfo(Int(x.total))
            XCTAssertEqual(lv.level, k["level"]!["L"]!.int!, "\(name) level")
            XCTAssertEqual(lv.into, k["level"]!["into"]!.int!, "\(name) into")
            XCTAssertEqual(lv.need, k["level"]!["need"]!.int!, "\(name) need")
            XCTAssertEqual(r.rank, k["rank"]!.string!, "\(name) rank")
            XCTAssertEqual(r.passedCount, k["passedCount"]!.int!, "\(name) passed")
            XCTAssertEqual(r.hours(), JS.number(k["hours"]), accuracy: 1e-9, "\(name) hours")
            for p in 1...9 { XCTAssertEqual(r.isPassed(p), k["passed"]![String(p)]!.bool!, "\(name) passed \(p)") }
            for (i, p) in Site.curriculum.phases.enumerated() {
                XCTAssertEqual(r.canPass(p), k["canPass"]!.array![i].bool!, "\(name) canPass \(p.id)")
                let avg = k["avgInd"]!.array![i]
                if avg.isNull { XCTAssertNil(r.avgInd(p.id), "\(name) avgInd \(p.id)") }
                else { XCTAssertEqual(r.avgInd(p.id) ?? -1, JS.number(avg), accuracy: 1e-9, "\(name) avgInd \(p.id)") }
                XCTAssertEqual(r.passDates(p.id), k["passDates"]!.array![i].int!, "\(name) passDates \(p.id)")
            }
            let ach = JSONValue.array(r.achievements().map { .object(["id": .string($0.id), "value": num($0.value), "goal": num($0.goal), "got": .bool($0.got)]) })
            if let diff = firstDifference(ach, k["achievements"]) { XCTFail("\(name) achievements: \(diff)") }
            let sk = r.streaks()
            XCTAssertEqual([sk.current, sk.best, sk.today], [k["streaks"]!["cur"]!.int!, k["streaks"]!["best"]!.int!, k["streaks"]!["today"]!.int!], "\(name) streaks")
            let solved = JSONValue.object(r.solvedDays().mapValues { .number(Double($0)) })
            if let diff = firstDifference(solved, k["solved"]) { XCTFail("\(name) solved: \(diff)") }
            /* the calendar's lists: the records keep no order of keys here, so the lines are compared without it */
            for (day, lines) in k["dayTasks"]?.object ?? [:] {
                let mine = r.streakDayTasks(day, content: d.content, index: d.index, lessons: d.lessons)
                XCTAssertEqual(Set(mine.map(Self.unordered)), Set((lines.array ?? []).map { Self.unordered($0.string!) }), "\(name) day \(day)")
            }
            let pulse = JSONValue.array(r.pulseSteps(content: d.content).map {
                .object(["k": num(Double($0.k)), "n": num(Double($0.n)), "i": num(Double($0.i)), "title": .string($0.title), "state": .string($0.state.rawValue)])
            })
            if let diff = firstDifference(pulse, k["pulse"]) { XCTFail("\(name) pulse: \(diff)") }
        }
    }

    /// a line of the calendar's day with the order of its names ignored: «label — n задач» and the letters of the names
    static func unordered(_ line: String) -> String {
        guard let r = line.range(of: ": ") else { return line }
        return String(line[..<r.lowerBound]) + " / " + String(line[r.upperBound...].unicodeScalars.map(Character.init).sorted())
    }

    func testReviewsMatchSite() throws {
        let d = try Self.fixtures()
        var topics = 0, cardsChecked = 0
        for (c, k) in d.file["cases"]!.array!.enumerated() {
            let name = "case \(c)"
            var pc = try course(k["state"]!)
            let items = JSONValue.array(pc.rules.reviewItems().map {
                .object(["key": .string($0.key), "interval": num(Double($0.interval)), "due": .string($0.due), "passed": .bool($0.passed), "day": .string($0.log.id)])
            })
            if let diff = firstDifference(items, k["reviews"]) { XCTFail("\(name) reviews: \(diff)") }
            let queue = JSONValue.array(pc.reviewQueue().map { .object(["key": .string($0.key), "weak": num(Double(pc.reviewWeak($0)))]) })
            if let diff = firstDifference(queue, k["queue"]) { XCTFail("\(name) queue: \(diff)") }
            for r in pc.reviewQueue() {
                let cards = pc.reviewCards(r, lessons: d.lessons) ?? []
                let got = JSONValue.array(cards.map { .object(["k": .string($0.k), "t": .string($0.kind.rawValue), "src": .string($0.src.rawValue), "ref": .string($0.ref)]) })
                if let diff = firstDifference(got, k["cards"]?[r.key]) { XCTFail("\(name) cards of \(r.key): \(diff)") }
                cardsChecked += cards.count
            }
            /* today's session: every topic was tried (the material is loaded) */
            let tried = Set(pc.rules.reviewItems().map(\.key))
            pc.ensureReviewDay()
            let s = pc.reviewSession(tried: tried, lessons: d.lessons), es = k["session"]!
            XCTAssertEqual(s.done.map(\.key), es["done"]!.array!.map { $0.string! }, "\(name) done")
            XCTAssertEqual(s.list.map(\.key), es["list"]!.array!.map { $0.string! }, "\(name) list")
            XCTAssertEqual(s.rest, es["rest"]!.int!, "\(name) rest")
            XCTAssertEqual(s.next, es["next"]!.string, "\(name) next")
            if let diff = firstDifference(pc.state["notes"]?["rv"], es["rv"]) { XCTFail("\(name) notes.rv: \(diff)") }
            /* the answers of the site's run, and what each topic records */
            let answers = k["answers"]!
            for r in s.list {
                let cards = try XCTUnwrap(pc.reviewCards(r, lessons: d.lessons))
                for cd in cards { pc.reviewSet(cd, .object(["ok": answers[cd.k]!])) }
                let outcome = pc.reviewRecord(r, cards), e = k["recorded"]!["topics"]![r.key]!
                XCTAssertEqual(outcome, e["outcome"]!.string!, "\(name) outcome \(r.key)")
                if let diff = firstDifference(pc.state["reviews"]?[r.key], e["review"]) { XCTFail("\(name) review \(r.key): \(diff)") }
                topics += 1
            }
            let after = pc.reviewSession(tried: tried, lessons: d.lessons), ea = k["recorded"]!["after"]!
            XCTAssertEqual(after.done.map(\.key), ea["done"]!.array!.map { $0.string! }, "\(name) done after")
            XCTAssertEqual(after.list.map(\.key), ea["list"]!.array!.map { $0.string! }, "\(name) list after")
            XCTAssertEqual(after.rest, ea["rest"]!.int!, "\(name) rest after")
            Fixture.dump("lesson-review-\(c)", pc.state)
        }
        XCTAssertGreaterThan(topics, 15)
        XCTAssertGreaterThan(cardsChecked, 500)
    }

    /// the answers of the cards, as the session writes them: the site keeps every field
    func testReviewAnswersAreSiteShaped() throws {
        let d = try Self.fixtures()
        let k = d.file["cases"]!.array![1]
        var pc = try course(k["state"]!)
        let tried = Set(pc.rules.reviewItems().map(\.key))
        let s = pc.reviewSession(tried: tried, lessons: d.lessons)
        XCTAssertFalse(s.list.isEmpty)
        var kinds = Set<String>()
        for r in s.list {
            for c in try XCTUnwrap(pc.reviewCards(r, lessons: d.lessons)) {
                kinds.insert(c.src.rawValue + c.kind.rawValue)
                switch c.kind {
                case .q:
                    let choosing = c.src == .quiz ? c.item["t"] != JSONValue.string("out") : c.item["type"] == JSONValue.string("choice")
                    XCTAssertEqual(pc.reviewCheck(c, picked: [], text: ""), CheckResult.refused(choosing ? "Сначала выбери ответ." : "Сначала напиши ответ."))
                    _ = choosing ? pc.reviewCheck(c, picked: [0], text: "") : pc.reviewCheck(c, picked: [], text: " 42 ")
                case .t:
                    pc.reviewCode(c, "print(input())")
                    pc.reviewTaskRun(c, allPassed: false)
                    pc.reviewTaskRun(c, allPassed: nil)
                    pc.reviewTaskRun(c, allPassed: true)
                    XCTAssertEqual(pc.reviewDay().res[c.k], JSONValue.object(["ok": JSONValue.bool(true), "tries": JSONValue.number(3)]))
                case .e:
                    pc.reviewAnswer(c, "Своими словами: это так, потому что так.")
                    pc.reviewSelf(c, ok: false)
                }
            }
        }
        pc.reviewMore()
        XCTAssertEqual(pc.reviewDay().n, pc.reviewsDone().count + 3)
        XCTAssertTrue(pc.reviewSweep(tried: tried, lessons: d.lessons, showing: nil))
        XCTAssertEqual(pc.reviewsDone().count, s.done.count + s.list.count)
        Fixture.dump("lesson-review-answers", pc.state)
        XCTAssertGreaterThan(kinds.count, 1)
    }

    func testRightAnswersOfQuestions() throws {
        var pc = try course(Site.initialPython)
        let one = ReviewCard(k: "x#0", kind: .q, src: .quiz, topic: "x", weak: 0, item: .object(["t": .string("one"), "a": .number(2), "opts": .array([])]), lesson: nil, ident: "1")
        XCTAssertEqual(pc.reviewCheck(one, picked: [2], text: ""), CheckResult.right)
        XCTAssertEqual(pc.reviewCheck(one, picked: [1], text: ""), CheckResult.wrong)
        let many = ReviewCard(k: "x#1", kind: .q, src: .quiz, topic: "x", weak: 0, item: .object(["t": .string("many"), "a": .array([.number(0), .number(3)])]), lesson: nil, ident: "2")
        XCTAssertEqual(pc.reviewCheck(many, picked: [3, 0], text: ""), CheckResult.right)
        XCTAssertEqual(pc.reviewCheck(many, picked: [3], text: ""), CheckResult.wrong)
        let out = ReviewCard(k: "x#2", kind: .q, src: .quiz, topic: "x", weak: 0, item: .object(["t": .string("out"), "a": .array([.string("1\n2")])]), lesson: nil, ident: "3")
        XCTAssertEqual(pc.reviewCheck(out, picked: [], text: " 1 \n2\n\n"), CheckResult.right)
        let numeric = ReviewCard(k: "x#3", kind: .q, src: .ls, topic: "x", weak: 0, item: .object(["type": .string("input"), "answer": .number(2.5), "numeric": .bool(true)]), lesson: "1-1", ident: "4")
        XCTAssertEqual(pc.reviewCheck(numeric, picked: [], text: "2,5"), CheckResult.right)
        XCTAssertEqual(pc.reviewCheck(numeric, picked: [], text: "2.50"), CheckResult.right)
        XCTAssertEqual(pc.reviewCheck(numeric, picked: [], text: "3"), CheckResult.wrong)
        let choice = ReviewCard(k: "x#4", kind: .q, src: .ls, topic: "x", weak: 0, item: .object(["type": .string("choice"), "right": .number(1), "options": .array([.string("a"), .string("b")])]), lesson: "1-1", ident: "5")
        XCTAssertEqual(pc.reviewCheck(choice, picked: [1], text: ""), CheckResult.right)
    }

    func testWeekCheckWorldCheckAndMinutes() throws {
        let d = try Self.fixtures()
        var pc = try course(d.file["cases"]!.array![1]["state"]!)
        // the world check: a tick off takes the world's mark off
        let before = pc.rules.isPassed(1)
        XCTAssertTrue(before)
        pc.setGate(1, 2, false)
        XCTAssertFalse(pc.rules.isPassed(1))
        XCTAssertEqual(pc.togglePass(1), CheckResult.refused("Нужны: предыдущий этап, 4 пункта, итог ≥80, самостоятельность ≥2 и задачи на двух разных датах."))
        pc.setGate(1, 2, true)
        XCTAssertEqual(pc.togglePass(1), CheckResult.right)
        XCTAssertTrue(pc.rules.isPassed(1))
        XCTAssertEqual(pc.togglePass(1), CheckResult.right)
        XCTAssertFalse(pc.rules.isPassed(1))
        Fixture.dump("lesson-worlds", pc.state)

        // a red check cannot say «двигаться дальше»
        var f = pc.score(3)
        for (k, v) in ["theory": "5", "practice": "5", "independent": "5", "debug": "5", "explain": "5",
                       "evidence": "Задача решена частично, отладка не получилась.", "decision": "двигаться дальше", "date": today] { f[k] = v }
        XCTAssertEqual(pc.saveScore(3, f), CheckResult.refused("При результате ниже 80 выбери повторение или диагностику."))
        f["theory"] = "21"
        XCTAssertEqual(pc.saveScore(3, f), CheckResult.refused("Понимание: целое число от 0 до 20."))
        f["theory"] = "2.5"
        XCTAssertNotEqual(pc.saveScore(3, f), CheckResult.right)
        f["theory"] = "5"; f["date"] = "2099-01-01"
        XCTAssertEqual(pc.saveScore(3, f), CheckResult.refused("Проверка не может быть в будущем."))
        f["date"] = today; f["decision"] = "повторить тему"
        XCTAssertEqual(pc.saveScore(3, f), CheckResult.right)
        XCTAssertEqual(pc.rules.scoreTotal(pc.state["scores"]?["3"]), 25)
        // a draft without a total
        var g = pc.score(9)
        g["theory"] = "12"
        XCTAssertEqual(pc.saveScore(9, g), CheckResult.right)
        XCTAssertNil(pc.rules.scoreTotal(pc.state["scores"]?["9"]))
        // a full green check
        var h = pc.score(6)
        for (k, v) in ["theory": "19", "practice": "24", "independent": "23", "debug": "14", "explain": "14",
                       "evidence": "Новая задача без подсказок, поиск ошибки, объяснение.", "decision": "двигаться дальше"] { h[k] = v }
        XCTAssertEqual(pc.saveScore(6, h), CheckResult.right)
        XCTAssertEqual(pc.rules.scoreTotal(pc.state["scores"]?["6"]), 94)
        Fixture.dump("lesson-score", pc.state)

        // study minutes: the date, and today the lesson day open
        var m = try course(d.file["cases"]!.array![0]["state"]!)
        let had20 = JS.number(m.state["notes"]?["tday"]?["2026-12-20"])
        m.creditMinutes(3, on: today, day: "w1d1")
        m.creditMinutes(2, on: today, day: "w1d1")
        m.creditMinutes(1400, on: today, day: String?.none)
        m.creditMinutes(4, on: "2026-12-20", day: "w1d2")
        XCTAssertEqual(m.state["notes"]?["tday"]?[today], JSONValue.number(1440))
        XCTAssertEqual(m.state["notes"]?["tday"]?["2026-12-20"], JSONValue.number(min(1440, (had20.isNaN ? 0 : had20) + 4)))
        XCTAssertEqual(m.state["notes"]?["time"]?["w1d1"], JSONValue.number(5))
        XCTAssertNil(m.state["notes"]?["time"]?["w1d2"])
        XCTAssertEqual(m.questDay(), "w1d1")
        Fixture.dump("lesson-minutes", m.state)
    }
}
