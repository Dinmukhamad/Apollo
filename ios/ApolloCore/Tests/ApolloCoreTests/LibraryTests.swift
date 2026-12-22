import Foundation
import XCTest
@testable import ApolloCore

/// The library list of the app against the site's own library.js (ios/tools/extract_reader.mjs): the same progress,
/// place, sizes, times and titles of audiobooks; the place newer than the server's stays.
final class LibraryTests: XCTestCase {
    func testTextsMatchLibraryJS() throws {
        let f = try Fixture.json("library_cases.json")
        for (i, c) in f["items"]!.array!.enumerated() {
            let it = LibItem(c["item"]!)
            XCTAssertEqual(Library.progress(it), c["progress"]!.number!, accuracy: 1e-12, "item \(i) progress")
            XCTAssertEqual(Library.whereText(it), c["where"]!.string!, "item \(i) where")
            XCTAssertEqual(Library.metaText(it), c["meta"]!.string!, "item \(i) meta")
            XCTAssertEqual(Library.fmtOf(it), c["fmt"]!.string!, "item \(i) fmt")
            XCTAssertEqual(Library.hue(it.title + it.author), EnglishCourse.int(c["hue"]), "item \(i) hue")
        }
        for p in f["names"]!.array! { XCTAssertEqual(Library.commonName(p.array![0].array!.map { $0.string! }), p.array![1].string!) }
        for p in f["sizes"]!.array! { XCTAssertEqual(Library.sizeText(EnglishCourse.int(p.array![0])), p.array![1].string!) }
        for p in f["clocks"]!.array! {
            XCTAssertEqual(Library.clock(p.array![0].number!), p.array![1].string!)
            XCTAssertEqual(Library.longTime(p.array![0].number!), p.array![2].string!)
        }
        for p in f["stems"]!.array! {
            XCTAssertEqual(Library.stem(p.array![0].string!), p.array![1].string!)
            XCTAssertEqual(Library.ext(p.array![0].string!), p.array![2].string!)
        }
        XCTAssertEqual(f["rates"]!.array!.map { $0.number! }, Library.rates)
        XCTAssertEqual(f["sleep"]!.array!.map { EnglishCourse.int($0) }, Library.sleep)
        XCTAssertEqual(f["bookExt"]!.object!.mapValues { $0.string! }, Library.bookExt)
        XCTAssertEqual(f["audioExt"]!.object!.mapValues { $0.string! }, Library.audioExt)
    }

    func testANewerPlaceStays() {
        let item: JSONValue = .object(["id": .number(1), "kind": .string("book"), "title": .string("A"), "state": .object(["page": .number(3), "at": .number(1000)]),
                                       "files": .array([])])
        let list = LibraryList(items: [LibItem(item)])
        let newer = Library.patched(.emptyObject, ["page": .number(9)], at: 2000), older = Library.patched(.emptyObject, ["page": .number(1)], at: 500)
        var (l, p) = Library.adopt(list, pending: [1: newer, 7: older])
        XCTAssertEqual(l.items[0].state["page"]?.number, 9)
        XCTAssertEqual(Array(p.keys), [1])
        (l, p) = Library.adopt(list, pending: [1: older])
        XCTAssertEqual(l.items[0].state["page"]?.number, 3)
        XCTAssertTrue(p.isEmpty)
    }

    func testParts() {
        XCTAssertEqual(Library.chunkCount(1), 1)
        XCTAssertEqual(Library.chunkCount(Library.chunk), 1)
        XCTAssertEqual(Library.chunkCount(Library.chunk + 1), 2)
        XCTAssertEqual(Library.chunkRange(Library.chunk + 5, 1), Library.chunk..<(Library.chunk + 5))
        XCTAssertEqual(Library.kind(of: "Book.EPUB")?.kind, "book")
        XCTAssertEqual(Library.kind(of: "01.m4b")?.mime, "audio/mp4")
        XCTAssertNil(Library.kind(of: "notes.docx"))
        XCTAssertEqual(Library.sortedNames(["Глава 10.mp3", "Глава 2.mp3", "Глава 1.mp3"]), ["Глава 1.mp3", "Глава 2.mp3", "Глава 10.mp3"])
    }

    func testReaderCodeIsTheSites() throws {
        let js = try Site.readerBook()
        for f in ["function unzip", "function epubBook", "function fb2Book", "function txtBook", "function clean", "const KEEP"] {
            XCTAssertTrue(js.contains(f), f)
        }
        XCTAssertTrue(try Site.readerStyles().contains(".lb-text"))
    }
}
