import Foundation

// The library of the account (public/library.js and server/library.py): books and audiobooks, one for all courses.
// The list and the place of reading come from the API; a place changed on the phone is sent with its time `at`,
// and the later place wins, as on the site.

public struct LibFile: Equatable, Sendable, Identifiable {
    public var id: Int
    public var name: String
    public var mime: String
    public var size: Int
    public var seconds: Double
    public var chunks: Int
    public var received: Int
    public var complete: Bool

    public init(_ v: JSONValue) {
        id = EnglishCourse.int(v["id"]); name = JS.text(v["name"]); mime = JS.text(v["mime"]); size = EnglishCourse.int(v["size"])
        seconds = JS.truthy(v["seconds"]) ? JS.number(v["seconds"]) : 0
        chunks = EnglishCourse.int(v["chunks"]); received = EnglishCourse.int(v["received"]); complete = JS.truthy(v["complete"])
    }
}

public struct LibItem: Equatable, Sendable, Identifiable {
    public var id: Int
    public var kind: String
    public var title: String
    public var author: String
    public var course: String?
    public var state: JSONValue
    public var createdAt: String
    public var files: [LibFile]
    public var size: Int
    public var seconds: Double
    public var complete: Bool

    public init(_ v: JSONValue) {
        id = EnglishCourse.int(v["id"]); kind = JS.text(v["kind"]); title = JS.text(v["title"]); author = JS.text(v["author"])
        course = v["course"]?.string.flatMap { $0.isEmpty ? nil : $0 }
        state = v["state"].flatMap { $0.object != nil ? $0 : nil } ?? .emptyObject
        createdAt = JS.text(v["created_at"])
        files = (v["files"]?.array ?? []).map(LibFile.init)
        size = JS.truthy(v["size"]) ? EnglishCourse.int(v["size"]) : files.reduce(0) { $0 + $1.size }
        seconds = JS.truthy(v["seconds"]) ? JS.number(v["seconds"]) : files.reduce(0) { $0 + $1.seconds }
        complete = v["complete"].map(JS.truthy) ?? files.allSatisfy(\.complete)
    }

    public var isAudio: Bool { kind == "audio" }
    /// the kind of a book file: pdf, epub, fb2, txt
    public var format: String { Library.bookExt.first { $0.value == files.first?.mime }?.key ?? Library.ext(files.first?.name ?? "") }
    public var at: Double { JS.truthy(state["at"]) ? JS.number(state["at"]) : 0 }
    /// lastOpened(): the newest place first, otherwise the newest added
    public var lastOpened: Double {
        if at > 0 { return at }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: createdAt) { return d.timeIntervalSince1970 * 1000 }
        f.formatOptions = [.withInternetDateTime]
        return (f.date(from: createdAt)?.timeIntervalSince1970 ?? 0) * 1000
    }
    public var done: Bool { JS.truthy(state["done"]) }
    public var marks: [JSONValue] { state["marks"]?.array ?? [] }
}

public struct LibraryList: Equatable, Sendable {
    public var items: [LibItem]
    public var used: Int
    public var quota: Int
    public var chunk: Int
    public init(items: [LibItem] = [], used: Int = 0, quota: Int = 0, chunk: Int = Library.chunk) {
        self.items = items; self.used = used; self.quota = quota; self.chunk = chunk
    }
    public init(_ v: JSONValue) {
        items = (v["items"]?.array ?? []).map(LibItem.init)
        used = EnglishCourse.int(v["used"]); quota = EnglishCourse.int(v["quota"])
        chunk = JS.truthy(v["chunk"]) ? EnglishCourse.int(v["chunk"]) : Library.chunk
    }
}

public enum Library {
    public static let mb = 1_048_576
    public static let chunk = 2 * 1_048_576
    public static let courses = ["python": "Python Backend", "english": "English"]
    public static let bookExt = ["pdf": "application/pdf", "epub": "application/epub+zip", "fb2": "application/x-fictionbook+xml", "txt": "text/plain"]
    public static let audioExt = ["mp3": "audio/mpeg", "m4a": "audio/mp4", "m4b": "audio/mp4", "mp4": "audio/mp4", "aac": "audio/aac", "ogg": "audio/ogg",
                                  "oga": "audio/ogg", "opus": "audio/ogg", "wav": "audio/wav", "flac": "audio/flac", "webm": "audio/webm"]
    public static let fmt = ["application/pdf": "PDF", "application/epub+zip": "EPUB", "application/x-fictionbook+xml": "FB2", "text/plain": "TXT"]
    public static let rates: [Double] = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5]
    /// minutes; −1 — to the end of the chapter
    public static let sleep = [0, 15, 30, 45, 60, -1]

    // MARK: texts of the list (library.js)

    public static func plural(_ n: Int, _ a: String, _ b: String, _ c: String) -> String {
        let m = abs(n) % 100, k = m % 10
        return m > 10 && m < 20 ? c : k > 1 && k < 5 ? b : k == 1 ? a : c
    }

    /// toFixed(digits) of JS for the sizes and times here
    static func fixed(_ v: Double, _ digits: Int) -> String {
        let p = pow(10, Double(digits)), r = (v * p).rounded(.toNearestOrAwayFromZero) / p
        return String(format: "%.\(digits)f", r)
    }

    public static func sizeText(_ b: Int) -> String {
        if b == 0 { return "0 МБ" }
        if b >= mb {
            let digits = b >= 10 * mb || b % mb == 0 ? 0 : 1
            return fixed(Double(b) / Double(mb), digits).replacingOccurrences(of: ".", with: ",") + " МБ"
        }
        return "\(max(1, Int((Double(b) / 1024).rounded(.toNearestOrAwayFromZero)))) КБ"
    }

    public static func clock(_ s: Double) -> String {
        let t = max(0, Int(s.isFinite ? s.rounded(.down) : 0)), h = t / 3600, m = t % 3600 / 60, x = t % 60
        func two(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }
        return h > 0 ? "\(h):\(two(m)):\(two(x))" : "\(m):\(two(x))"
    }

    public static func longTime(_ s: Double) -> String {
        let m = Int((s / 60).rounded(.toNearestOrAwayFromZero)), h = m / 60
        return h > 0 ? "\(h) ч" + (m % 60 > 0 ? " \(m % 60) мин" : "") : "\(m > 0 ? m : 1) мин"
    }

    public static func ext(_ name: String) -> String {
        guard let r = name.range(of: #"\.([A-Za-z0-9]+)$"#, options: .regularExpression) else { return "" }
        return String(name[r].dropFirst()).lowercased()
    }

    public static func stem(_ name: String) -> String {
        name.replacingOccurrences(of: #"\.[A-Za-z0-9]+$"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: "_+", with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// hue(): the colour of a cover from its title and author
    public static func hue(_ s: String) -> Int { s.unicodeScalars.reduce(0) { ($0 * 31 + Int($1.value)) % 360 } }

    public static func fmtOf(_ it: LibItem) -> String {
        if it.isAudio { let e = ext(it.files.first?.name ?? ""); return (e.isEmpty ? "аудио" : e).uppercased() }
        return fmt[it.files.first?.mime ?? ""] ?? "книга"
    }

    /// progress(it): how much was read or listened, 0…1
    public static func progress(_ it: LibItem) -> Double {
        let s = it.state
        if JS.truthy(s["done"]) { return 1 }
        if it.isAudio {
            let total = it.seconds
            if !(total > 0) { return 0 }
            let track = EnglishCourse.int(s["track"])
            var t = 0.0
            for k in 0..<max(0, min(track, it.files.count)) { t += it.files[k].seconds }
            return min(1, (t + (JS.truthy(s["time"]) ? JS.number(s["time"]) : 0)) / total)
        }
        let p = JS.number(s["pct"])
        return min(1, max(0, p.isFinite ? p : 0))
    }

    /// where(it): the place as words
    public static func whereText(_ it: LibItem) -> String {
        let s = it.state
        if it.isAudio {
            return it.files.count > 1 ? "глава \(EnglishCourse.int(s["track"]) + 1) из \(it.files.count)" : clock(JS.truthy(s["time"]) ? JS.number(s["time"]) : 0)
        }
        if JS.truthy(s["page"]) { return "стр. \(EnglishCourse.int(s["page"]))" + (JS.truthy(s["pages"]) ? " из \(EnglishCourse.int(s["pages"]))" : "") }
        if JS.truthy(s["chs"]) { return "глава \(EnglishCourse.int(s["ch"]) + 1) из \(EnglishCourse.int(s["chs"]))" }
        return ""
    }

    public static func metaText(_ it: LibItem) -> String {
        var parts: [String] = []
        if it.isAudio {
            parts.append("Аудиокнига")
            if it.files.count > 1 { parts.append("\(it.files.count) \(plural(it.files.count, "глава", "главы", "глав"))") }
            if it.seconds > 0 { parts.append(longTime(it.seconds)) }
        } else {
            parts.append("Книга \(fmtOf(it))")
            if JS.truthy(it.state["pages"]) { parts.append("\(EnglishCourse.int(it.state["pages"])) стр.") }
        }
        parts.append(sizeText(it.size))
        return parts.joined(separator: " · ")
    }

    /// commonName(): the title of an audiobook from the names of its chapters
    public static func commonName(_ names: [String]) -> String {
        let s = names.map(stem)
        var p = s.first ?? ""
        for n in s { while !p.isEmpty && !n.hasPrefix(p) { p.removeLast() } }
        let re = try! NSRegularExpression(pattern: #"[\s\-–—_.,(]*(глава|часть|chapter|part|track|cd|диск)?[\s\-–—_.]*\d*$"#, options: [.caseInsensitive])
        let ns = p as NSString
        p = re.stringByReplacingMatches(in: p, range: NSRange(location: 0, length: ns.length), withTemplate: "").trimmingCharacters(in: .whitespacesAndNewlines)
        return p.utf16.count >= 3 ? p : "Аудиокнига"
    }

    /// the track name of a chapter (trackName)
    public static func trackName(_ it: LibItem, _ k: Int) -> String {
        let s = k < it.files.count ? stem(it.files[k].name) : ""
        return s.isEmpty ? "Глава \(k + 1)" : s
    }

    /// what is sent as a new place: the old place with the patch, and the time of the change (setState)
    public static func patched(_ state: JSONValue, _ patch: [String: JSONValue], at: Double) -> JSONValue {
        var o = state.object ?? [:]
        for (k, v) in patch { o[k] = v }
        o["at"] = .number(at)
        return .object(o)
    }

    /// load(): a place not yet accepted by the server stays when it is newer than the server's
    public static func adopt(_ list: LibraryList, pending: [Int: JSONValue]) -> (LibraryList, [Int: JSONValue]) {
        var out = list, pend = pending
        for i in out.items.indices {
            let it = out.items[i]
            if let p = pend[it.id] {
                let pa = JS.truthy(p["at"]) ? JS.number(p["at"]) : 0
                if pa > it.at { out.items[i].state = p } else { pend[it.id] = nil }
            }
        }
        for id in pend.keys where !out.items.contains(where: { $0.id == id }) { pend[id] = nil }
        return (out, pend)
    }

    // MARK: files in parts

    public static func chunkCount(_ size: Int, chunk: Int = Library.chunk) -> Int { max(1, (size + chunk - 1) / chunk) }
    public static func chunkRange(_ size: Int, _ n: Int, chunk: Int = Library.chunk) -> Range<Int> { (n * chunk)..<min(size, (n + 1) * chunk) }

    /// the kind of file by its name, as take() of the site sorts what was picked
    public static func kind(of name: String) -> (kind: String, mime: String)? {
        let e = ext(name)
        if let m = bookExt[e] { return ("book", m) }
        if let m = audioExt[e] { return ("audio", m) }
        return nil
    }

    /// audio chapters go in the order of their names (localeCompare 'ru', numeric)
    public static func sortedNames(_ names: [String]) -> [String] {
        names.sorted { $0.compare($1, options: [.numeric, .caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "ru")) == .orderedAscending }
    }
}

extension APIClient {
    public func library() async throws -> LibraryList { LibraryList(try await call("GET", "/api/library")) }

    /// POST /api/library: the book and its files without bytes; the bytes go after it, in parts
    public func libraryCreate(kind: String, title: String, author: String, course: String?,
                              files: [(name: String, mime: String, size: Int, seconds: Double)]) async throws -> (item: LibItem, used: Int, quota: Int, chunk: Int) {
        let body: JSONValue = .object([
            "kind": .string(kind), "title": .string(title), "author": .string(author), "course": course.map(JSONValue.string) ?? .null,
            "files": .array(files.map { .object(["name": .string($0.name), "mime": .string($0.mime), "size": .number(Double($0.size)),
                                                 "seconds": .number(($0.seconds * 10).rounded() / 10)]) }),
        ])
        let v = try await call("POST", "/api/library", json: body)
        return (LibItem(v["item"] ?? .emptyObject), EnglishCourse.int(v["used"]), EnglishCourse.int(v["quota"]),
                JS.truthy(v["chunk"]) ? EnglishCourse.int(v["chunk"]) : Library.chunk)
    }

    public func libraryEdit(_ id: Int, title: String? = nil, author: String? = nil, course: String? = nil) async throws -> LibItem {
        var o: [String: JSONValue] = [:]
        if let title { o["title"] = .string(title) }
        if let author { o["author"] = .string(author) }
        if let course { o["course"] = .string(course) }
        return LibItem(try await call("PUT", "/api/library/\(id)", json: .object(o)))
    }

    /// PUT /api/library/{id}/state: saved, or the newer place from another device
    public func librarySaveState(_ id: Int, _ state: JSONValue) async throws -> (state: JSONValue, saved: Bool) {
        let v = try await call("PUT", "/api/library/\(id)/state", json: .object(["state": state]), timeout: 20)
        return (v["state"] ?? .emptyObject, JS.truthy(v["saved"]))
    }

    public func libraryDelete(_ id: Int) async throws -> (used: Int, quota: Int) {
        let v = try await call("DELETE", "/api/library/\(id)")
        return (EnglishCourse.int(v["used"]), EnglishCourse.int(v["quota"]))
    }

    /// the parts of a file not loaded yet
    public func libraryMissing(_ fileId: Int) async throws -> [Int] {
        (try await call("GET", "/api/library/files/\(fileId)")["missing"]?.array ?? []).map { EnglishCourse.int($0) }
    }

    public func libraryPutChunk(_ fileId: Int, _ n: Int, _ data: Data) async throws -> (received: Int, complete: Bool) {
        let v = try await callRaw("PUT", "/api/library/files/\(fileId)/chunks/\(n)", body: data)
        return (EnglishCourse.int(v["received"]), JS.truthy(v["complete"]))
    }

    /// a signed link to the file for the player and the reader (works without the token, with Range)
    public func libraryLink(_ fileId: Int) async throws -> (url: URL, expires: Double) {
        let v = try await call("GET", "/api/library/files/\(fileId)/link")
        guard let path = v["url"]?.string, let url = URL(string: path, relativeTo: baseURL)?.absoluteURL else { throw APIError.badAnswer("нет ссылки на файл") }
        return (url, JS.number(v["expires"]))
    }
}
