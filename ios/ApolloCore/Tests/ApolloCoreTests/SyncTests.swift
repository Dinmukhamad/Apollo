import XCTest
@testable import ApolloCore

/// The main requirement: the app reads the records, writes them back, and they are the same. Against a server in
/// memory that behaves like server/main.py; the same checks run against a real local server in LiveServerTests.
final class SyncTests: XCTestCase {
    func client(_ server: FakeServer) -> APIClient {
        APIClient(baseURL: URL(string: "http://test.local")!, transport: server, token: server.token)
    }

    func roundTrip(_ fixture: String, course: Course, file: StaticString = #filePath, line: UInt = #line) async throws {
        let server = FakeServer()
        let original = try Fixture.json(fixture)
        server.otherDeviceSaves(course.path, original)
        let sync = Syncer(course: course, api: client(server), storage: MemorySyncStorage())
        try await sync.pull()
        let read = await sync.state
        XCTAssertEqual(read, original, "прочитанное совпадает с базой", file: file, line: line)
        await sync.markChanged()
        try await sync.push()
        XCTAssertEqual(server.revision(course.path), 2, "запись ушла в базу", file: file, line: line)
        let back = try XCTUnwrap(server.state(course.path))
        if let d = firstDifference(back, original) { XCTFail("после записи: \(d)", file: file, line: line) }
        Fixture.dump("roundtrip-\(course.rawValue)-\(fixture.replacingOccurrences(of: ".json", with: ""))",
                     .object(["input": original, "output": back]))
        let dirty = await sync.box.dirty
        XCTAssertFalse(dirty, file: file, line: line)
    }

    func testPythonRecordsComeBackUnchanged() async throws { try await roundTrip("python_full.json", course: .python) }
    func testOldPythonRecordsWithoutNotesComeBackUnchanged() async throws { try await roundTrip("python_no_notes.json", course: .python) }
    func testEnglishRecordsComeBackUnchanged() async throws { try await roundTrip("english_full.json", course: .english) }

    func testEveryMergeResultRoundTrips() async throws {
        // the site's own merge results are records the site wrote: each must survive the app untouched
        for c in try XCTUnwrap(try Fixture.json("merge_python.json")["cases"]?.array).prefix(12) {
            let server = FakeServer()
            server.otherDeviceSaves("/api/state", c["expected"]!)
            let sync = Syncer(course: .python, api: client(server), storage: MemorySyncStorage())
            try await sync.pull()
            await sync.markChanged()
            try await sync.push()
            XCTAssertEqual(server.state("/api/state"), c["expected"], c["name"]!.string!)
        }
    }

    func testNothingIsSentWithoutChanges() async throws {
        let server = FakeServer()
        server.otherDeviceSaves("/api/state", try Fixture.json("python_full.json"))
        let sync = Syncer(course: .python, api: client(server), storage: MemorySyncStorage())
        try await sync.pull()
        try await sync.push()
        try await sync.pull()
        XCTAssertFalse(server.requests.contains { $0.method == "PUT" })
        XCTAssertEqual(server.revision("/api/state"), 1)
    }

    func testAnEditKeepsFieldsTheAppDoesNotKnow() async throws {
        let server = FakeServer()
        let original = try Fixture.json("python_full.json")
        server.otherDeviceSaves("/api/state", original)
        let sync = Syncer(course: .python, api: client(server), storage: MemorySyncStorage())
        try await sync.pull()
        await sync.edit { $0["notes"]?["roadmap"]?["fastapi"] = .bool(true) }
        try await sync.push()
        let back = try XCTUnwrap(server.state("/api/state"))
        XCTAssertEqual(back["notes"]?["roadmap"]?["fastapi"], .bool(true))
        XCTAssertEqual(back["futureSection"], original["futureSection"])
        XCTAssertEqual(back["notes"]?["futureNotes"], original["notes"]?["futureNotes"])
        var expected = original
        expected["notes"]?["roadmap"]?["fastapi"] = .bool(true)
        if let d = firstDifference(back, expected) { XCTFail(d) }
    }

    func testConflictIsMergedLikeTheSite() async throws {
        let server = FakeServer()
        let original = try Fixture.json("python_full.json")
        server.otherDeviceSaves("/api/state", original)
        let sync = Syncer(course: .python, api: client(server), storage: MemorySyncStorage())
        try await sync.pull()
        // the site on the computer ticks a roadmap topic; the phone, meanwhile, another one
        var other = original
        other["notes"]?["roadmap"]?["pip"] = .bool(true)
        other["activeWeek"] = .number(9)
        server.otherDeviceSaves("/api/state", other, savedAt: "2026-12-21T08:00:00.000Z")
        await sync.edit { $0["notes"]?["roadmap"]?["decorators"] = .bool(true) }
        try await sync.push()
        let back = try XCTUnwrap(server.state("/api/state"))
        XCTAssertEqual(back["notes"]?["roadmap"]?["pip"], .bool(true), "изменение с компьютера осталось")
        XCTAssertEqual(back["notes"]?["roadmap"]?["decorators"], .bool(true), "изменение с телефона дошло")
        XCTAssertEqual(back["activeWeek"], .number(9))
        XCTAssertEqual(back["futureSection"], original["futureSection"])
        XCTAssertEqual(server.revision("/api/state"), 3)
        let dirty = await sync.box.dirty
        XCTAssertFalse(dirty)
    }

    func testEnglishConflictKeepsBothSides() async throws {
        let server = FakeServer()
        let original = try Fixture.json("english_full.json")
        server.otherDeviceSaves("/api/en/state", original)
        let sync = Syncer(course: .english, api: client(server), storage: MemorySyncStorage())
        try await sync.pull()
        var other = original
        other["cards"]?["c-site"] = .object(["en": .string("site"), "ru": .string("сайт"), "upd": .number(1_766_000_000_000)])
        server.otherDeviceSaves("/api/en/state", other)
        await sync.edit { $0["cards"]?["c-phone"] = .object(["en": .string("phone"), "ru": .string("телефон"), "upd": .number(1_766_000_000_001)]) }
        try await sync.push()
        let back = try XCTUnwrap(server.state("/api/en/state"))
        XCTAssertNotNil(back["cards"]?["c-site"])
        XCTAssertNotNil(back["cards"]?["c-phone"])
        XCTAssertEqual(back["futureEnglish"], original["futureEnglish"])
    }

    func testNewerFormatIsNeverWritten() async throws {
        let server = FakeServer()
        var newer = try Fixture.json("python_full.json")
        newer["version"] = .number(2)
        server.otherDeviceSaves("/api/state", newer)
        let sync = Syncer(course: .python, api: client(server), storage: MemorySyncStorage())
        do { try await sync.pull(); XCTFail("должно отказать") } catch APIError.unsafeToWrite {}
        XCTAssertFalse(server.requests.contains { $0.method == "PUT" })
    }

    func testOfflineChangesWaitAndGoLater() async throws {
        let server = FakeServer()
        server.otherDeviceSaves("/api/state", try Fixture.json("python_full.json"))
        let storage = MemorySyncStorage()
        let sync = Syncer(course: .python, api: client(server), storage: storage)
        try await sync.pull()
        server.offline = true
        await sync.edit { $0["activeWeek"] = .number(12) }
        do { try await sync.push(); XCTFail("нет сети") } catch APIError.offline {}
        XCTAssertEqual(storage.load(.python)?.dirty, true, "изменение сохранено на телефоне")
        // the app is closed and opened again: the copy comes from the phone
        let again = Syncer(course: .python, api: client(server), storage: storage)
        server.offline = false
        try await again.push()
        XCTAssertEqual(server.state("/api/state")?["activeWeek"], .number(12))
    }

    func testBackupsOfEveryReadVersion() async throws {
        let server = FakeServer()
        server.otherDeviceSaves("/api/state", try Fixture.json("python_full.json"))
        let storage = MemorySyncStorage()
        let sync = Syncer(course: .python, api: client(server), storage: storage)
        try await sync.pull()
        XCTAssertEqual(storage.backups.count, 1)
        XCTAssertEqual(try JSONValue(parsing: storage.backups[0].raw)["state"], server.state("/api/state"))
    }

    func testFileStorageKeepsTheCopyAndThirtyBackups() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("apollo-test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let storage = FileSyncStorage(folder: dir)
        let box = SyncBox(state: try Fixture.json("python_full.json"), revision: 7, base: .emptyObject, baseRevision: 7, dirty: true,
                          savedAt: "2026-12-21T09:00:00.000Z", edits: 3)
        storage.save(box, for: .python)
        XCTAssertEqual(storage.load(.python), box)
        for r in 1...35 { storage.backup(Data("{\"revision\":\(r)}".utf8), course: .python, revision: r) }
        let files = try FileManager.default.contentsOfDirectory(atPath: storage.backupsFolder(.python).path)
        XCTAssertEqual(files.count, FileSyncStorage.backupsKept)
        XCTAssertEqual(storage.latestBackup(.python)?.lastPathComponent, "r0000035.json")
    }

    func testSafetyChecks() throws {
        XCTAssertTrue(Safety.roundTrip(try Fixture.data("python_full.json")))
        let a = JSONValue.object(["days": .emptyObject, "notes": .object(["st": .emptyObject, "x": .null])])
        let b = JSONValue.object(["days": .emptyObject, "notes": .object(["st": .emptyObject])])
        XCTAssertTrue(Safety.keepsSections(sending: a, reference: b))
        XCTAssertFalse(Safety.keepsSections(sending: b, reference: a))
    }
}
