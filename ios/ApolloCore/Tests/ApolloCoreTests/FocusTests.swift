import Foundation
import XCTest
@testable import ApolloCore

/// Focus blocks of the app against the site's own focus.js (ios/tools/make_focus.mjs): the same sessions — start,
/// presence second by second, absences, the phone sleeping, «Остановить» — give the same blocks and the same minutes.
final class FocusTests: XCTestCase {
    func days(_ e: FocusEngine) -> JSONValue { .object(e.days.mapValues { .array($0.map(\.json)) }) }

    func testSessionsMatchFocusJS() throws {
        let file = try Fixture.json("focus_blocks.json")
        let sessions = try XCTUnwrap(file["sessions"]?.array)
        var steps = 0, credited = 0
        var ends: [String: Int] = [:]
        for (s, session) in sessions.enumerated() {
            var e = FocusEngine(course: "py")
            for (j, st) in session.array!.enumerated() {
                let now = st["now"]!.number!, today = st["today"]!.string!, name = "session \(s) step \(j) \(st["op"]!.string!)"
                var changes: [FocusEngine.Change] = []
                switch st["op"]!.string! {
                case "start": changes = [e.start(now: now, today: today)]
                case "stop": changes = [e.stop(now: now, today: today)]
                default: changes = e.tick(now: now, today: today, present: st["present"]!.bool!)
                }
                let credit = JSONValue.array(changes.flatMap(\.credit).map { .array([.number(Double($0.minutes)), .string($0.date)]) })
                if let diff = firstDifference(credit, st["credit"]) { XCTFail("\(name) credit: \(diff)"); break }
                XCTAssertEqual(e.here, st["here"]!.bool!, "\(name) here")
                if let diff = firstDifference(days(e), st["days"]) { XCTFail("\(name) blocks: \(diff)"); break }
                credited += changes.flatMap(\.credit).reduce(0) { $0 + $1.minutes }
                steps += 1
            }
            for b in e.days.values.flatMap({ $0 }) { ends[b.r, default: 0] += 1 }
        }
        XCTAssertGreaterThan(steps, 3000)
        XCTAssertGreaterThan(credited, 100)
        XCTAssertGreaterThan(ends["done"] ?? 0, 3)
        XCTAssertGreaterThan(ends["broken"] ?? 0, 3)
    }

    func testMergesMatchFocusJS() throws {
        let file = try Fixture.json("focus_blocks.json")
        for (k, m) in try XCTUnwrap(file["merges"]?.array).enumerated() {
            let ca = FocusBlock(json: m["a"]!), cb = FocusBlock(json: m["b"]!)
            if let diff = firstDifference(ca?.json ?? .null, m["ca"]) { XCTFail("\(k) clean a: \(diff)") }
            if let diff = firstDifference(cb?.json ?? .null, m["cb"]) { XCTFail("\(k) clean b: \(diff)") }
            if let ca, let cb, ca.s == cb.s {
                if let diff = firstDifference(FocusBlock.merge(ca, cb).json, m["merged"]) { XCTFail("\(k) merge: \(diff)") }
            }
            let day = FocusBlock.mergeDay([ca, cb].compactMap { $0 }, (m["more"]!.array!).compactMap(FocusBlock.init(json:)))
            if let diff = firstDifference(.array(day.map(\.json)), m["day"]) { XCTFail("\(k) day: \(diff)") }
        }
    }

    func testStoredCopyAndServerAnswer() throws {
        var e = FocusEngine(course: "py")
        let t0 = 1_766_290_000_000.0, today = "2026-12-21"
        _ = e.start(now: t0, today: today)
        _ = e.tick(now: t0 + 40_000, today: today, present: true)
        let copy = FocusEngine(json: e.json, course: "py", today: today)
        XCTAssertEqual(copy.days, e.days)
        XCTAssertEqual(copy.dirty, [today])
        // the server's answer: the same block finished elsewhere wins, and the day is no longer dirty
        var other = e.days[today]![0]
        other.r = "done"; other.f = 1500; other.t = t0 + 1_600_000
        let sent = e.days
        _ = e.pushed(sent, answer: [today: .array([other.json])], today: today)
        XCTAssertEqual(e.days[today]![0].r, "done")
        XCTAssertTrue(e.dirty.isEmpty)
        XCTAssertNil(e.running(today: today))
        XCTAssertEqual(e.doneMinutes(today), 25)
        // a block left running on another day is stopped when the app opens
        var s = FocusEngine(course: "py")
        _ = s.start(now: t0, today: "2026-12-19")
        _ = s.stopStale(now: t0 + 2 * 86_400_000, today: today)
        XCTAssertEqual(s.days["2026-12-19"]![0].r, "stop")
    }
}
