import ApolloCore
import AVFoundation
import Foundation
import Observation
import UIKit

/// The library in the app (public/library.js): the list of the account's books and audiobooks, their places of reading
/// sent with their time, books added from the phone and sent in parts, copies of files on the phone for reading and
/// listening without the network.
@MainActor
@Observable
final class LibraryModel {
    /// an upload under way: bytes sent of all, or why it stopped
    struct Upload: Equatable { var sent = 0; var total = 0; var error: String?; var stopped = false }

    private(set) var list = LibraryList()
    private(set) var ready = false
    private(set) var error: String?
    private(set) var uploads: [Int: Upload] = [:]
    /// files with a copy on this phone
    private(set) var local: Set<Int> = []
    private(set) var downloading: [Int: Double] = [:]
    private(set) var demo = false
    /// the reader's type: size 14–30 and serif or sans (prefs.read of the account, shared with the site)
    private(set) var fontSize = 19
    private(set) var fontFamily = "serif"

    @ObservationIgnored weak var model: AppModel?
    @ObservationIgnored private var folder: URL?
    @ObservationIgnored private var raw: [JSONValue] = []
    @ObservationIgnored private var pend: [Int: JSONValue] = [:]
    @ObservationIgnored private var flushTask: Task<Void, Never>?
    @ObservationIgnored private var flushing = false
    @ObservationIgnored private var links: [Int: (url: URL, expires: Double)] = [:]
    @ObservationIgnored private var loading: Task<Void, Never>?
    /// the books open now: a newer place from another device does not jump under the reader's eyes
    @ObservationIgnored var openIds: Set<Int> = []

    let player = AudioPlayer()

    var api: APIClient? { model?.api }

    // MARK: the account

    func open(model: AppModel, folder: URL) {
        self.model = model
        self.folder = folder
        player.library = self
        try? FileManager.default.createDirectory(at: folder.appendingPathComponent("files", isDirectory: true), withIntermediateDirectories: true)
        if let d = try? Data(contentsOf: folder.appendingPathComponent("library.json")), let v = try? JSONValue(parsing: d) {
            raw = v["items"]?.array ?? []
            for (k, s) in v["pend"]?.object ?? [:] { if let id = Int(k) { pend[id] = s } }
            let cached = LibraryList(.object(["items": .array(raw), "used": v["used"] ?? .number(0), "quota": v["quota"] ?? .number(0),
                                              "chunk": v["chunk"] ?? .number(Double(Library.chunk))]))
            (list, pend) = Library.adopt(cached, pending: pend)
            ready = true
        }
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.appendingPathComponent("files").path)) ?? []
        local = Set(names.compactMap { Int($0.split(separator: ".").first ?? "") })
        Task { await load() }
    }

    func close(erase: Bool) {
        player.stop()
        flushTask?.cancel()
        if erase, let folder { try? FileManager.default.removeItem(at: folder) }
        list = LibraryList(); raw = []; pend = [:]; ready = false; error = nil; uploads = [:]; local = []; links = [:]
        folder = nil
    }

    private func keep() {
        guard let folder, !demo else { return }
        let v: JSONValue = .object(["items": .array(raw), "used": .number(Double(list.used)), "quota": .number(Double(list.quota)),
                                    "chunk": .number(Double(list.chunk)), "pend": .object(Dictionary(uniqueKeysWithValues: pend.map { (String($0.key), $0.value) }))])
        try? v.data().write(to: folder.appendingPathComponent("library.json"), options: .atomic)
    }

    func item(_ id: Int) -> LibItem? { list.items.first { $0.id == id } }

    func readPrefs(_ v: JSONValue?) {
        guard let v, JS.truthy(v["fs"]) else { return }
        fontSize = max(14, min(30, EnglishCourse.int(v["fs"])))
        fontFamily = v["ff"]?.string == "sans" ? "sans" : "serif"
    }

    func setFont(size: Int? = nil, family: String? = nil) {
        if let size { fontSize = max(14, min(30, size)) }
        if let family { fontFamily = family }
        guard !demo, let api else { return }
        let fs = fontSize, ff = fontFamily
        Task { try? await api.setPrefs(["read": .object(["fs": .number(Double(fs)), "ff": .string(ff)])]) }
    }

    /// load(): the list from the API; a place not yet sent stays when it is newer
    func load() async {
        guard !demo, let api, model?.phase == .signedIn else { return }
        if let loading { await loading.value; return }
        let job = Task { @MainActor in
            do {
                let v = try await api.call("GET", "/api/library")
                raw = v["items"]?.array ?? []
                let fresh = LibraryList(v)
                var (l, p) = Library.adopt(fresh, pending: pend)
                // the books open now keep their place on the screen
                for i in l.items.indices where openIds.contains(l.items[i].id) { if let mine = item(l.items[i].id) { l.items[i].state = mine.state } }
                list = l; pend = p; ready = true; error = nil
                keep()
                if !pend.isEmpty { flushSoon(0.5) }
            } catch APIError.unauthorized {
                model?.sessionLost()
            } catch {
                if !ready { self.error = (error as? APIError) == .offline ? "Нет связи с сервером. Бесплатный сервер просыпается до минуты — попробуй ещё раз." : String(describing: error) }
            }
        }
        loading = job
        await job.value
        loading = nil
    }

    // MARK: the place of reading and listening

    /// setState(it, patch): at once in the copy, to the API in a few seconds (or at once on leaving)
    func setState(_ id: Int, _ patch: [String: JSONValue], soon: Double = 4) {
        guard let i = list.items.firstIndex(where: { $0.id == id }) else { return }
        let st = Library.patched(list.items[i].state, patch, at: AppModel.nowMS())
        list.items[i].state = st
        pend[id] = st
        if let k = raw.firstIndex(where: { EnglishCourse.int($0["id"]) == id }) { raw[k]["state"] = st }
        keep()
        flushSoon(soon)
    }

    func flushSoon(_ seconds: Double) {
        flushTask?.cancel()
        flushTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            guard !Task.isCancelled else { return }
            await self?.flush()
        }
    }

    func flush() async {
        guard !demo, !flushing, let api else { return }
        flushing = true
        defer { flushing = false }
        for (id, st) in pend {
            do {
                let r = try await api.librarySaveState(id, st)
                if pend[id] == st { pend[id] = nil }
                // another device has a newer place: take it unless the book is open now
                if !r.saved, let i = list.items.firstIndex(where: { $0.id == id }), !openIds.contains(id),
                   (JS.truthy(r.state["at"]) ? JS.number(r.state["at"]) : 0) > list.items[i].at {
                    list.items[i].state = r.state
                }
            } catch APIError.server(let status, _, _) where status == 404 || status == 422 || status == 413 {
                pend[id] = nil
            } catch {
                flushSoon(30)
                break
            }
        }
        keep()
    }

    // MARK: files on the phone

    func localURL(_ f: LibFile) -> URL? {
        guard let folder else { return nil }
        let e = Library.ext(f.name)
        return folder.appendingPathComponent("files/\(f.id)" + (e.isEmpty ? "" : ".\(e)"))
    }

    /// a signed link (kept while it has more than 10 minutes left)
    func link(_ f: LibFile) async throws -> URL {
        if let c = links[f.id], c.expires * 1000 - AppModel.nowMS() > 600_000 { return c.url }
        guard let api else { throw LibraryError("Нужно войти.") }
        let l = try await api.libraryLink(f.id)
        links[f.id] = l
        return l.url
    }

    func forgetLink(_ f: LibFile) { links[f.id] = nil }

    /// the file on the phone: the copy, or downloaded once now (a book is read from its copy, also without the network)
    func fileURL(_ f: LibFile) async throws -> URL {
        guard let dst = localURL(f) else { throw LibraryError("Нужно войти.") }
        if local.contains(f.id), FileManager.default.fileExists(atPath: dst.path) { return dst }
        if demo, let url = Self.demoFile(f) { return url }
        let url = try await link(f)
        downloading[f.id] = 0
        defer { downloading[f.id] = nil }
        let (tmp, response) = try await URLSession.shared.download(from: url)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            forgetLink(f)
            throw LibraryError("Файл не скачался (ответ \((response as? HTTPURLResponse)?.statusCode ?? 0)). Проверь интернет и попробуй ещё раз.")
        }
        try? FileManager.default.removeItem(at: dst)
        try FileManager.default.moveItem(at: tmp, to: dst)
        local.insert(f.id)
        return dst
    }

    /// an audiobook to listen without the network: every chapter copied to the phone
    func downloadAll(_ it: LibItem) async -> String? {
        do {
            for (k, f) in it.files.enumerated() where !local.contains(f.id) {
                downloading[it.files[0].id] = Double(k) / Double(it.files.count)
                _ = try await fileURL(f)
            }
            downloading[it.files[0].id] = nil
            return nil
        } catch {
            downloading[it.files[0].id] = nil
            return String(describing: error)
        }
    }

    func dropCopies(_ it: LibItem) {
        for f in it.files { if let u = localURL(f) { try? FileManager.default.removeItem(at: u) }; local.remove(f.id) }
    }

    func offline(_ it: LibItem) -> Bool { !it.files.isEmpty && it.files.allSatisfy { local.contains($0.id) } }

    // MARK: adding from the phone

    struct Picked: Identifiable {
        let id = UUID()
        var url: URL      // a copy in the app's own folder
        var name: String
        var mime: String
        var size: Int
        var seconds: Double
    }

    /// take(): what was picked — a book (one file) or an audiobook (audio files, by the order of names); copied here
    func take(_ urls: [URL]) async -> (kind: String, files: [Picked], title: String, author: String, error: String?) {
        guard let folder else { return ("", [], "", "", "Нужно войти.") }
        let staging = folder.appendingPathComponent("uploads/new-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        var books: [URL] = [], audio: [URL] = [], other: [String] = []
        for u in urls {
            switch Library.kind(of: u.lastPathComponent)?.kind { case "book": books.append(u); case "audio": audio.append(u); default: other.append(u.lastPathComponent) }
        }
        if !other.isEmpty { return ("", [], "", "", "Не подходит: \(other.prefix(3).joined(separator: ", "))\(other.count > 3 ? "…" : ""). Книга — PDF, EPUB, FB2, TXT; аудио — MP3, M4A, M4B, AAC, OGG, OPUS, WAV, FLAC.") }
        if !books.isEmpty && (books.count > 1 || !audio.isEmpty) { return ("", [], "", "", "Книга — один файл. Аудиокнига — один или несколько аудиофайлов. Добавь их по отдельности.") }
        let kind = books.isEmpty ? "audio" : "book"
        var picked: [Picked] = []
        let order = kind == "book" ? books : Library.sortedNames(audio.map(\.lastPathComponent)).compactMap { n in audio.first { $0.lastPathComponent == n } }
        for (k, u) in order.enumerated() {
            let ok = u.startAccessingSecurityScopedResource()
            defer { if ok { u.stopAccessingSecurityScopedResource() } }
            let dst = staging.appendingPathComponent("\(k).\(Library.ext(u.lastPathComponent))")
            do { try FileManager.default.copyItem(at: u, to: dst) } catch { return ("", [], "", "", "Файл «\(u.lastPathComponent)» не прочитался: \(error.localizedDescription)") }
            let size = ((try? FileManager.default.attributesOfItem(atPath: dst.path)[.size]) as? NSNumber)?.intValue ?? 0
            if size == 0 { return ("", [], "", "", "Файл «\(u.lastPathComponent)» пустой.") }
            picked.append(Picked(url: dst, name: u.lastPathComponent, mime: Library.kind(of: u.lastPathComponent)!.mime, size: size, seconds: 0))
        }
        let total = picked.reduce(0) { $0 + $1.size }
        if list.quota > 0 && total > list.quota - list.used {
            try? FileManager.default.removeItem(at: staging)
            return ("", [], "", "", "Не хватает места: нужно \(Library.sizeText(total)), свободно \(Library.sizeText(max(0, list.quota - list.used))) из \(Library.sizeText(list.quota)). Удали ненужные книги.")
        }
        var title = kind == "audio" && picked.count > 1 ? Library.commonName(picked.map(\.name)) : Library.stem(picked.first?.name ?? "")
        var author = ""
        if kind == "audio" {
            for i in picked.indices {
                let asset = AVURLAsset(url: picked[i].url)
                if let d = try? await asset.load(.duration), d.seconds.isFinite { picked[i].seconds = (d.seconds * 10).rounded() / 10 }
            }
            if let first = picked.first {
                let meta = (try? await AVURLAsset(url: first.url).load(.commonMetadata)) ?? []
                func value(_ key: AVMetadataKey) async -> String? {
                    guard let m = AVMetadataItem.metadataItems(from: meta, withKey: key, keySpace: .common).first else { return nil }
                    return try? await m.load(.stringValue)
                }
                if let album = await value(.commonKeyAlbumName), !album.isEmpty { title = album }
                else if picked.count == 1, let t = await value(.commonKeyTitle), !t.isEmpty { title = t }
                if let a = await value(.commonKeyArtist), !a.isEmpty { author = a }
            }
        } else if let first = picked.first, ["epub", "fb2"].contains(Library.ext(first.name)) {
            if let m = try? await BookEngine.meta(of: first.url, kind: Library.ext(first.name)) {
                if !m.title.isEmpty { title = m.title }
                author = m.author
            }
        }
        return (kind, picked, String(title.prefix(200)), String(author.prefix(200)), nil)
    }

    /// create(): the book in the API, then its bytes in parts
    func create(kind: String, title: String, author: String, course: String?, files: [Picked]) async -> String? {
        guard let api else { return "Нужно войти." }
        do {
            let r = try await model!.withWaking {
                try await api.libraryCreate(kind: kind, title: title, author: author, course: course,
                                            files: files.map { ($0.name, $0.mime, $0.size, $0.seconds) })
            }
            // the copies go under the book's id, so an interrupted upload can be finished later
            if let folder, let first = files.first {
                let dir = folder.appendingPathComponent("uploads/\(r.item.id)", isDirectory: true)
                try? FileManager.default.removeItem(at: dir)
                try? FileManager.default.moveItem(at: first.url.deletingLastPathComponent(), to: dir)
            }
            list.items.insert(r.item, at: 0)
            list.used = r.used; list.quota = r.quota; list.chunk = r.chunk
            await load()
            Task { await upload(r.item.id) }
            return nil
        } catch APIError.unauthorized {
            model?.sessionLost(); return "Нужно войти."
        } catch {
            return String(describing: error)
        }
    }

    func staged(_ id: Int) -> URL? { folder?.appendingPathComponent("uploads/\(id)", isDirectory: true) }
    func canResume(_ it: LibItem) -> Bool {
        guard let dir = staged(it.id) else { return false }
        return it.files.indices.allSatisfy { k in FileManager.default.fileExists(atPath: dir.appendingPathComponent("\(k).\(Library.ext(it.files[k].name))").path) }
    }

    /// upload(): the parts not yet in the database, two at a time, each tried again on a network error
    func upload(_ id: Int) async {
        guard let api, let it = item(id), let dir = staged(id), uploads[id] == nil || uploads[id]?.stopped == true else { return }
        var jobs: [(k: Int, n: Int)] = []
        var total = 0
        for (k, f) in it.files.enumerated() where !f.complete {
            let missing = (try? await api.libraryMissing(f.id)) ?? Array(0..<f.chunks)
            for n in missing { jobs.append((k, n)); total += Library.chunkRange(f.size, n, chunk: list.chunk).count }
        }
        uploads[id] = Upload(sent: 0, total: total)
        let cursor = UploadCursor(jobs)
        await withTaskGroup(of: Void.self) { g in
            for _ in 0..<2 { g.addTask { @MainActor in await self.uploadWorker(id, it, dir, cursor) } }
        }
        if let up = uploads[id], up.error == nil, !up.stopped {
            uploads[id] = nil
            try? FileManager.default.removeItem(at: dir)
            model?.showToast("«\(it.title)» в библиотеке.")
        } else if let e = uploads[id]?.error {
            model?.showToast("«\(it.title)» не загрузилась: \(e). Нажми «Догрузить».")
        }
        await load()
    }

    final class UploadCursor: @unchecked Sendable {
        let jobs: [(k: Int, n: Int)]
        var next = 0
        init(_ jobs: [(k: Int, n: Int)]) { self.jobs = jobs }
    }

    private func uploadWorker(_ id: Int, _ it: LibItem, _ dir: URL, _ cursor: UploadCursor) async {
        guard let api else { return }
        let chunk = list.chunk
        while cursor.next < cursor.jobs.count, uploads[id]?.stopped == false {
            let (k, n) = cursor.jobs[cursor.next]; cursor.next += 1
            let f = it.files[k], url = dir.appendingPathComponent("\(k).\(Library.ext(f.name))")
            guard let h = try? FileHandle(forReadingFrom: url) else { uploads[id]?.error = "копия файла на телефоне пропала"; uploads[id]?.stopped = true; return }
            let r = Library.chunkRange(f.size, n, chunk: chunk)
            try? h.seek(toOffset: UInt64(r.lowerBound))
            let data = (try? h.read(upToCount: r.count)) ?? Data()
            try? h.close()
            var tries = 0
            while true {
                do {
                    _ = try await api.libraryPutChunk(f.id, n, data)
                    break
                } catch APIError.server(let status, let message, _) where status < 500 && status != 429 {
                    uploads[id]?.error = message; uploads[id]?.stopped = true; return
                } catch APIError.unauthorized {
                    uploads[id]?.error = "нужно войти"; uploads[id]?.stopped = true; return
                } catch {
                    tries += 1
                    if tries > 6 || uploads[id]?.stopped != false { uploads[id]?.error = uploads[id]?.error ?? "нет связи с сервером"; uploads[id]?.stopped = true; return }
                    try? await Task.sleep(nanoseconds: UInt64(min(30, 1.5 * pow(2, Double(tries))) * 1_000_000_000))
                }
            }
            uploads[id]?.sent += data.count
        }
    }

    func cancelUpload(_ id: Int) { uploads[id]?.stopped = true }

    func edit(_ id: Int, title: String, author: String, course: String) async -> String? {
        guard let api else { return "Нужно войти." }
        do {
            let it = try await api.libraryEdit(id, title: title, author: author, course: course)
            if let i = list.items.firstIndex(where: { $0.id == id }) { var x = it; x.state = list.items[i].state; list.items[i] = x }
            await load()
            return nil
        } catch { return String(describing: error) }
    }

    func delete(_ id: Int) async -> String? {
        guard let api, let it = item(id) else { return nil }
        if player.item?.id == id { player.stop() }
        do {
            let r = try await api.libraryDelete(id)
            dropCopies(it)
            if let dir = staged(id) { try? FileManager.default.removeItem(at: dir) }
            list.items.removeAll { $0.id == id }
            raw.removeAll { EnglishCourse.int($0["id"]) == id }
            pend[id] = nil
            list.used = r.used; list.quota = r.quota
            keep()
            return nil
        } catch { return String(describing: error) }
    }

    /// the line for the account card: how many books and audiobooks (summary())
    var summary: String {
        if !ready { return error != nil ? "Список не открылся, попробуй ещё раз" : "Открываю список…" }
        let b = list.items.filter { !$0.isAudio }.count, a = list.items.count - b
        if list.items.isEmpty { return "Пока пусто — добавь книгу или аудиокнигу" }
        return [b > 0 ? "\(b) \(Library.plural(b, "книга", "книги", "книг"))" : "", a > 0 ? "\(a) \(Library.plural(a, "аудиокнига", "аудиокниги", "аудиокниг"))" : ""]
            .filter { !$0.isEmpty }.joined(separator: ", ")
    }

    #if DEBUG
    /// -ApolloReaderSelfTest (simulator): the site's book code opens the books of Documents/readertest in WebKit;
    /// what it found (chapters, contents, the first page, the title and author inside) goes to Documents/readerselftest.json.
    func readerSelfTest() async {
        guard ProcessInfo.processInfo.arguments.contains("-ApolloReaderSelfTest") else { return }
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0], dir = docs.appendingPathComponent("readertest")
        var report: [String: JSONValue] = [:]
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        for name in ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).sorted() {
            let url = dir.appendingPathComponent(name), kind = Library.ext(name)
            let r = TextReader(file: url)
            r.web.alpha = 0.01
            window?.addSubview(r.web)
            var first: TextReader.Pos?
            r.onMove = { p in if first == nil { first = p } }
            r.open(kind: kind, ch: 1, f: 0.5, fontSize: 19, fontFamily: "serif")
            for _ in 0..<60 where first == nil && r.error == nil { try? await Task.sleep(nanoseconds: 250_000_000) }
            var o: [String: JSONValue] = ["error": r.error.map(JSONValue.string) ?? .null, "toc": .array(r.toc.map { .string($0.title) })]
            if let p = first { o["chapters"] = .number(Double(p.count)); o["at"] = .number(Double(p.s)); o["title"] = .string(p.title); o["pages"] = .number(Double(p.n)); o["frac"] = .number(p.frac) }
            if let p = first, p.n > 1 { r.next(); try? await Task.sleep(nanoseconds: 500_000_000); o["next"] = .number(Double(r.pos?.p ?? -1)) }
            r.web.removeFromSuperview()
            if kind == "epub" || kind == "fb2", let m = try? await BookEngine.meta(of: url, kind: kind) { o["meta"] = .array([.string(m.title), .string(m.author)]) }
            report[name] = .object(o)
        }
        try? JSONValue.object(report).data().write(to: docs.appendingPathComponent("readerselftest.json"))
    }
    #endif

    // MARK: demo (simulator screenshots)

    func demo(model: AppModel) {
        self.model = model
        demo = true
        player.library = self
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("apollo-demo-library", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder!.appendingPathComponent("files"), withIntermediateDirectories: true)
        let now = AppModel.nowMS()
        func file(_ id: Int, _ name: String, _ mime: String, _ size: Int, _ seconds: Double = 0) -> JSONValue {
            .object(["id": .number(Double(id)), "name": .string(name), "mime": .string(mime), "size": .number(Double(size)), "seconds": .number(seconds),
                     "chunks": .number(Double(Library.chunkCount(size))), "received": .number(Double(Library.chunkCount(size))), "complete": .bool(true)])
        }
        func item(_ id: Int, _ kind: String, _ title: String, _ author: String, _ course: String?, _ state: [String: JSONValue], _ files: [JSONValue]) -> JSONValue {
            .object(["id": .number(Double(id)), "kind": .string(kind), "title": .string(title), "author": .string(author), "course": course.map(JSONValue.string) ?? .null,
                     "state": .object(state), "created_at": .string("2026-12-10T10:00:00+00:00"), "files": .array(files)])
        }
        let chapters = (1...12).map { file(200 + $0, String(format: "Harry Potter %02d.mp3", $0), "audio/mpeg", 18_000_000, 1500 + Double($0 * 37)) }
        raw = [
            item(1, "audio", "Harry Potter and the Philosopher's Stone", "J. K. Rowling", "english", ["track": .number(3), "time": .number(612), "rate": .number(1.25), "at": .number(now - 3_600_000)], chapters),
            item(2, "book", "Fluent Python", "Luciano Ramalho", "python", ["page": .number(214), "pages": .number(1012), "pct": .number(0.21), "at": .number(now - 86_400_000)],
                 [file(101, "Fluent Python.pdf", "application/pdf", 24_500_000)]),
            item(3, "book", "Демо-книга", "Apollo", nil, ["ch": .number(1), "f": .number(0.0), "chs": .number(3), "pct": .number(0.3), "at": .number(now - 7_200_000)],
                 [file(102, "demo.txt", "text/plain", 9_000)]),
            item(4, "book", "The Pragmatic Programmer", "David Thomas, Andrew Hunt", "python", ["done": .bool(true), "pct": .number(1), "at": .number(now - 900_000_000)],
                 [file(103, "pragmatic.epub", "application/epub+zip", 3_200_000)]),
        ]
        list = LibraryList(.object(["items": .array(raw), "used": .number(275_000_000), "quota": .number(314_572_800), "chunk": .number(Double(Library.chunk))]))
        ready = true
    }

    /// a demo book for the reader in the simulator
    static func demoFile(_ f: LibFile) -> URL? {
        guard f.name == "demo.txt" else { return nil }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("apollo-demo.txt")
        let para = "Apollo — это учебный сайт и приложение. Здесь курсы Python Backend и English, а в библиотеке — свои книги и аудиокниги. Место чтения общее с сайтом: открыл книгу на телефоне — продолжил на компьютере с той же страницы."
        let text = (1...3).map { k in "Глава \(k)\n\n" + Array(repeating: para, count: 14).joined(separator: "\n\n") }.joined(separator: "\n\n")
        try? text.data(using: .utf8)?.write(to: url)
        return url
    }
}

struct LibraryError: Error, CustomStringConvertible {
    let description: String
    init(_ d: String) { description = d }
}
