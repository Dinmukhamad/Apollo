import XCTest
@testable import ApolloCore

final class JSONTests: XCTestCase {
    func testParsesAndWritesBack() throws {
        let text = #"{"b":[1,2.5,-3e-7,true,false,null],"a":"строка \"x\" \\ \n\t 🚀","c":{"z":{},"y":[]},"n":1765000000123,"neg":-0.0}"#
        let v = try JSONValue(parsing: text)
        XCTAssertEqual(v["a"]?.string, "строка \"x\" \\ \n\t 🚀")
        XCTAssertEqual(v["n"]?.number, 1_765_000_000_123)
        XCTAssertEqual(v["b"]?.array?.count, 6)
        let again = try JSONValue(parsing: v.serialized())
        XCTAssertEqual(v, again)
        // keys in sorted order: the same records always give the same text
        XCTAssertTrue(v.serialized().hasPrefix(#"{"a":"#))
        XCTAssertEqual(JSONValue.number(1_765_000_000_123).serialized(), "1765000000123")
        XCTAssertEqual(JSONValue.number(0.9).serialized(), "0.9")
        XCTAssertEqual(JSONValue.number(-0.0).serialized(), "0")
    }

    func testEscapesAndSurrogates() throws {
        let v = try JSONValue(parsing: #""\u0041\u00e9\ud83d\ude80\u0001\/""#)
        XCTAssertEqual(v.string, "Aé🚀\u{01}/")
        XCTAssertEqual(v.serialized(), #""Aé🚀\u0001/""#)
        // a lone half of a pair cannot live in a Swift string: it becomes U+FFFD and the rest stays
        XCTAssertEqual(try JSONValue(parsing: #""a\ud800b""#).string, "a\u{FFFD}b")
    }

    func testRejectsBrokenJSON() {
        for bad in ["", "{", "[1,]", "{\"a\" 1}", "01", "1.", "tru", "\"a\nb\"", "{\"a\":1} x", "NaN"] {
            XCTAssertThrowsError(try JSONValue(parsing: bad), bad)
        }
    }

    func testDeepNestingDoesNotCrash() {
        let deep = String(repeating: "[", count: 600) + String(repeating: "]", count: 600)
        XCTAssertThrowsError(try JSONValue(parsing: deep))
    }

    func testJavaScriptNumberRules() {
        XCTAssertEqual(JS.number(.string("3")), 3)
        XCTAssertEqual(JS.number(.string(" 12 ")), 12)
        XCTAssertEqual(JS.number(.string("")), 0)
        XCTAssertTrue(JS.number(.string("12abc")).isNaN)
        XCTAssertTrue(JS.number(nil).isNaN)
        XCTAssertEqual(JS.number(.null), 0)
        XCTAssertTrue(JS.truthy(.string("x")))
        XCTAssertFalse(JS.truthy(.string("")))
        XCTAssertFalse(JS.truthy(.number(0)))
        XCTAssertTrue(JS.less("2026-12-09", "2026-12-10"))
    }

    func testStudyDates() {
        XCTAssertTrue(StudyDate.isValid("2026-12-21"))
        XCTAssertFalse(StudyDate.isValid("2026-02-30"))
        XCTAssertFalse(StudyDate.isValid("2026-1-01"))
        XCTAssertEqual(StudyDate.add("2026-12-31", 1), "2027-01-01")
        XCTAssertEqual(StudyDate.add("2026-03-01", -1), "2026-02-28")
        XCTAssertEqual(StudyDate.weekday("2026-12-21"), 1) // Monday
        XCTAssertEqual(StudyDate.diff("2026-12-21", "2026-12-14"), 7)
        // 23:30 UTC on Dec 21 is already Dec 22 in Asia/Qyzylorda (UTC+5)
        let late = ISO8601DateFormatter().date(from: "2026-12-21T23:30:00Z")!
        XCTAssertEqual(StudyDate.today(late), "2026-12-22")
    }

    func testSiteResourcesLoad() throws {
        XCTAssertEqual(Site.curriculum.weeks.count, 44)
        XCTAssertEqual(Site.curriculum.phases.count, 9)
        XCTAssertEqual(Site.curriculum.start, "2026-10-26")
        XCTAssertEqual(Site.rules.ranks.count, 10)
        XCTAssertEqual(Site.rules.streakGoal, 5)
        XCTAssertTrue(try Site.pythonHarness().contains("def run_job"))
    }
}
