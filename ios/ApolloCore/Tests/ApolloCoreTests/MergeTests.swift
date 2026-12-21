import XCTest
@testable import ApolloCore

/// The app's merge against the site's own merge results (ios/tools/make_fixtures.mjs ran merge3() of index.html and
/// merge() of public/english.js on the same cases).
final class MergeTests: XCTestCase {
    /// What the site keeps of the records (its validate() rebuilds them by its own list): the sections of
    /// MERGE_ONE, MERGE_MAPS and MERGE_NOTES. A section missing on one side counts as empty, as validate() fills it.
    func known(_ v: JSONValue) -> JSONValue {
        var out: [String: JSONValue] = [:]
        for k in PythonMerge.one { out[k] = v[k] }
        for k in PythonMerge.maps { out[k] = v[k] ?? .emptyObject }
        var n: [String: JSONValue] = [:]
        for k in PythonMerge.notes { n[k] = v["notes"]?[k] ?? .emptyObject }
        out["notes"] = .object(n)
        return .object(out)
    }

    func testPythonMergeMatchesSite() throws {
        let file = try Fixture.json("merge_python.json")
        let cases = try XCTUnwrap(file["cases"]?.array)
        XCTAssertEqual(cases.count, 40)
        for c in cases {
            let name = c["name"]!.string!
            let base = c["base"].flatMap { $0.isNull ? nil : $0 }
            let local = c["local"]!, remote = c["remote"]!, expected = c["expected"]!
            let got = PythonMerge.merge(base: base, local: local, remote: remote, localWins: c["localWins"]!.bool!)
            Fixture.dump("python-\(name)", got)
            if let diff = firstDifference(known(got), known(expected)) { XCTFail("\(name): \(diff)") }
            // nothing the app does not know is lost: every unknown field of either side is still there
            for side in [local, remote] {
                for (k, _) in side.object! where !Set(PythonMerge.one + PythonMerge.maps + ["notes", "version"]).contains(k) {
                    XCTAssertNotNil(got[k], "\(name): поле \(k) потерялось")
                }
                for (k, _) in side["notes"]?.object ?? [:] where !PythonMerge.notes.contains(k) {
                    XCTAssertNotNil(got["notes"]?[k], "\(name): notes.\(k) потерялось")
                }
            }
        }
    }

    func testPythonMergeTakesOneSidedChanges() throws {
        let base = try Fixture.json("python_full.json")
        var local = base, remote = base
        local["days"]?["w44d5"] = .object(["date": .string("2026-12-20"), "outcome": .string("finished on phone"), "auto": .bool(true), "completed": .bool(true)])
        remote["notes"]?["roadmap"]?["decorators"] = .bool(true)
        let merged = PythonMerge.merge(base: base, local: local, remote: remote, localWins: false)
        XCTAssertEqual(merged["days"]?["w44d5"]?["outcome"]?.string, "finished on phone")
        XCTAssertEqual(merged["notes"]?["roadmap"]?["decorators"], .bool(true))
        XCTAssertEqual(merged["futureSection"], base["futureSection"])
        XCTAssertEqual(merged["notes"]?["futureNotes"], base["notes"]?["futureNotes"])
        XCTAssertEqual(merged["days"]?[base["days"]!.object!.keys.sorted().first!], base["days"]?[base["days"]!.object!.keys.sorted().first!])
    }

    func testPythonMergeKeepsADeletion() throws {
        let base = try Fixture.json("python_full.json")
        var local = base
        let key = try XCTUnwrap(base["tasks"]?.object?.keys.sorted().first)
        local["tasks"]?[key] = nil
        let merged = PythonMerge.merge(base: base, local: local, remote: base, localWins: false)
        XCTAssertNil(merged["tasks"]?[key], "удалённое на одном устройстве не возвращается с другого")
    }

    /// What english.js does and the app does not: dropping the fields of its earlier course.
    static let tidied: Set<String> = ["words", "game", "recs", "stats"]

    func testEnglishMergeMatchesSite() throws {
        let cases = try XCTUnwrap(try Fixture.json("merge_english.json")["cases"]?.array)
        XCTAssertEqual(cases.count, 30)
        for c in cases {
            let name = c["name"]!.string!
            let remote = c["remote"].flatMap { $0.isNull ? nil : $0 }
            var got = EnglishMerge.merge(local: c["local"]!, remote: remote)
            Fixture.dump("english-\(name)", got)
            for k in Self.tidied { got[k] = nil }
            if let diff = firstDifference(got, c["expected"]) { XCTFail("\(name): \(diff)") }
        }
    }

    func testEnglishMergeKeepsTheNewerRecord() throws {
        let local = JSONValue.object(["version": .number(1), "start": .string("2026-12-08"),
                                      "steps": .object(["a": .object(["v": .number(1), "upd": .number(10)]), "b": .object(["v": .number(1), "upd": .number(30)])]),
                                      "time": .object(["2026-12-10": .number(20)]), "mine": .bool(true)])
        let remote = JSONValue.object(["version": .number(1), "start": .string("2026-12-01"),
                                       "steps": .object(["a": .object(["v": .number(2), "upd": .number(20)]), "b": .object(["v": .number(2), "upd": .number(30)])]),
                                       "time": .object(["2026-12-10": .number(35), "2026-12-11": .number(5)]), "theirs": .bool(true)])
        let m = EnglishMerge.merge(local: local, remote: remote)
        XCTAssertEqual(m["steps"]?["a"]?["v"], .number(2))  // remote is newer
        XCTAssertEqual(m["steps"]?["b"]?["v"], .number(1))  // a tie: this phone's
        XCTAssertEqual(m["time"]?["2026-12-10"], .number(35))
        XCTAssertEqual(m["time"]?["2026-12-11"], .number(5))
        XCTAssertEqual(m["start"], .string("2026-12-01"))
        XCTAssertEqual(m["mine"], .bool(true))
        XCTAssertEqual(m["theirs"], .bool(true))
    }
}
