import XCTest
@testable import ApolloCore

/// The numbers of the «Мои курсы» cards against the site's own numbers for the same records and dates.
final class SummaryTests: XCTestCase {
    func testPythonCardMatchesSite() throws {
        let file = try Fixture.json("summary_python.json")
        let states = try XCTUnwrap(file["states"]?.object)
        let cases = try XCTUnwrap(file["cases"]?.array)
        XCTAssertGreaterThan(cases.count, 20)
        for c in cases {
            let name = c["name"]!.string!, e = c["expected"]!
            let s = PythonRules(state: states[c["state"]!.string!]!, today: c["today"]!.string!).summary()
            let got = JSONValue.object([
                "done": .number(Double(s.done)), "week": .number(Double(s.week)), "phase": .number(Double(s.phase)),
                "day": .number(Double(s.day)), "allDone": .bool(s.allDone), "xp": .number(Double(s.xp)),
                "level": .number(Double(s.level)), "into": .number(Double(s.into)), "need": .number(Double(s.need)),
                "rank": .string(s.rank), "passed": .array(s.passed.map { .number(Double($0)) }),
                "streak": .number(Double(s.streak)), "best": .number(Double(s.best)), "today": .number(Double(s.today)),
                "due": .number(Double(s.due)),
            ])
            if let diff = firstDifference(got, e) { XCTFail("\(name): \(diff)") }
        }
    }

    func testEnglishCardMatchesSite() throws {
        let file = try Fixture.json("summary_english.json")
        let states = try XCTUnwrap(file["states"]?.object)
        for c in try XCTUnwrap(file["cases"]?.array) {
            let name = c["name"]!.string!, e = c["expected"]!
            let s = EnglishSummary(state: states[c["state"]!.string!]!, today: c["today"]!.string!)
            let next: JSONValue = s.next.map { n in
                .object(["month": .number(Double(n.month)), "week": .number(Double(n.week)), "day": .number(Double(n.day)),
                         "title": .string(n.title), "kind": .string(n.kind)])
            } ?? .null
            let got = JSONValue.object([
                "started": .bool(s.started), "done": .number(Double(s.done)), "total": .number(Double(s.total)),
                "xp": .number(Double(s.xp)), "rank": .string(s.rank), "level": .number(Double(s.level)),
                "debts": .number(Double(s.debts)), "next": next, "streak": .number(Double(s.streak)),
                "streakToday": .bool(s.streakToday), "due": .number(Double(s.due)),
            ])
            if let diff = firstDifference(got, e) { XCTFail("\(name): \(diff)") }
        }
    }

    func testLevels() {
        XCTAssertEqual(PythonRules.levelInfo(0).level, 1)
        XCTAssertEqual(PythonRules.levelInfo(299).level, 1)
        XCTAssertEqual(PythonRules.levelInfo(300).level, 2)
        XCTAssertEqual(PythonRules.levelInfo(700).level, 3)
    }
}
