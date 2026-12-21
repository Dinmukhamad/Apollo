import Foundation
import XCTest
@testable import ApolloCore

/// The jobs the app gives Python against the jobs the site builds for the same tasks (ios/tools/make_pyjobs.mjs).
/// In CI the app's jobs then run in Pyodide with the site's harness (ios/tools/run_pyjobs.mjs).
final class PyJobsTests: XCTestCase {
    func testJobsMatchSite() throws {
        let file = try Fixture.json("pyjobs_python.json")
        let cases = try XCTUnwrap(file["cases"]?.array)
        XCTAssertGreaterThan(cases.count, 20)
        var content: [Int: JSONValue] = [:]
        for c in cases {
            let name = c["name"]!.string!, n = c["n"]!.int!, i = c["i"]!.int!, id = c["id"]!.string!
            if content[n] == nil { content[n] = try JSONValue(parsing: LessonTests.repoFile(String(format: "content/w%02d.json", n))) }
            let L = content[n]!["days"]!.array![i]
            let t = try XCTUnwrap(PythonCourse.lessonTasks(L).first { $0["id"] == .string(id) }, name)
            let code = t["solution"]!["code"]!.string!
            let test = PyJobs.test(t, code: code)
            if let d = firstDifference(test, c["test"]) { XCTFail("\(name) test job: \(d)") }
            let stdin = t["kind"] == .string("io") ? JS.text(t["tests"]!.array![0]["in"]) : ""
            if let d = firstDifference(PyJobs.run(t, code: code, stdin: stdin), c["run"]) { XCTFail("\(name) run job: \(d)") }
            Fixture.dump("pyjob-\(name)", test)
            XCTAssertEqual(PyJobs.testLimit(t), t["kind"] == .string("sql") ? file["limits"]!["test"]!.array![0].int! : file["limits"]!["test"]!.array![1].int!)
            XCTAssertEqual(PyJobs.runLimit(t), t["kind"] == .string("sql") ? file["limits"]!["run"]!.array![0].int! : file["limits"]!["run"]!.array![1].int!)
        }
        for c in try XCTUnwrap(file["course"]?.array) {
            let name = c["name"]!.string!
            let L = try JSONValue(parsing: LessonTests.repoFile("lessons/\(c["lesson"]!.string!).json"))
            let s = try XCTUnwrap(L["steps"]!.array!.first { $0["id"] == c["step"] })
            if let d = firstDifference(PyJobs.courseTest(s, code: "print(1)"), c["test"]) { XCTFail("\(name) course job: \(d)") }
            if let d = firstDifference(PyJobs.courseRun(code: "print(1)", stdin: "x"), c["run"]) { XCTFail("\(name) course run job: \(d)") }
            let lim = file["limits"]!["course"]!.array!.map { $0.int! }
            XCTAssertEqual(PyJobs.courseLimit(s), max(lim[0], (s["tests"]?.array?.count ?? 0) * lim[1]))
        }
    }

    func testResults() throws {
        let ok = PyResult(json: try JSONValue(parsing: Data(#"{"results": [{"ok": true, "got": "6\n", "err": null}, {"ok": false, "got": "10\n", "err": "Строка 2: ValueError: x"}]}"#.utf8)))
        XCTAssertEqual(ok.allPassed, false)
        XCTAssertEqual(ok.passed, 1)
        XCTAssertEqual(ok.firstFailed, 1)
        XCTAssertEqual(ok.results[1].err, "Строка 2: ValueError: x")
        XCTAssertNil(PyResult(json: .object(["timeout": .bool(true)])).allPassed)
        XCTAssertNil(PyResult(fatal: "Python перезапущен").allPassed)
        let run = PyResult(json: .object(["out": .string("hi\n"), "err": .null]))
        XCTAssertEqual(run.out, "hi\n")
        XCTAssertNil(run.err)
    }
}
