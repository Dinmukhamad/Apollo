import Foundation

/// The course material from /api/content/<path> (weeks, course lessons, the roadmap), kept on the phone.
/// Each file is asked with its ETag: an unchanged file comes back as 304 without its body. Without the network the
/// copy on the phone is used, so lessons read before open offline too.
public actor ContentStore {
    let api: APIClient
    /// nil — kept in memory only (tests)
    let folder: URL?
    var memory: [String: JSONValue] = [:]
    /// files asked in this session: not asked again until refresh
    var fresh: Set<String> = []
    var running: [String: Task<JSONValue, Error>] = [:]

    public init(api: APIClient, folder: URL?) {
        self.api = api
        self.folder = folder
        if let folder { try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
    }

    /// "content/w07.json" → a file name in the cache folder
    static func fileName(_ path: String) -> String {
        path.replacingOccurrences(of: "/", with: "__")
    }

    func cached(_ path: String) -> (JSONValue, String?)? {
        guard let folder else { return nil }
        let base = folder.appendingPathComponent(Self.fileName(path))
        guard let data = try? Data(contentsOf: base), let v = try? JSONValue(parsing: data) else { return nil }
        let tag = (try? String(contentsOf: base.appendingPathExtension("etag"), encoding: .utf8))
        return (v, tag?.isEmpty == false ? tag : nil)
    }

    func store(_ path: String, _ data: Data, etag: String?) {
        guard let folder else { return }
        let base = folder.appendingPathComponent(Self.fileName(path))
        try? data.write(to: base, options: .atomic)
        try? (etag ?? "").write(to: base.appendingPathExtension("etag"), atomically: true, encoding: .utf8)
    }

    /// The material at `path`. A copy already asked in this session is returned at once; otherwise the server is
    /// asked (304 keeps the copy). Without an answer the copy on the phone is returned, or the error.
    public func json(_ path: String, refresh: Bool = false) async throws -> JSONValue {
        if !refresh, fresh.contains(path), let v = memory[path] { return v }
        if let t = running[path] { return try await t.value }
        let t = Task { try await self.load(path) }
        running[path] = t
        defer { running[path] = nil }
        return try await t.value
    }

    /// Only the copy on the phone, without asking the server (nil — none yet).
    public func local(_ path: String) -> JSONValue? {
        if let v = memory[path] { return v }
        if let c = cached(path) { memory[path] = c.0; return c.0 }
        return nil
    }

    func load(_ path: String) async throws -> JSONValue {
        let old = memory[path].map { ($0, Optional<String>.none) } ?? cached(path)
        var headers: [String: String] = [:]
        if let tag = cached(path)?.1, old != nil { headers["If-None-Match"] = tag }
        let reply: HTTPReply
        do {
            reply = try await api.send("GET", "/api/content/" + path, headers: headers)
        } catch {
            if let old { memory[path] = old.0; return old.0 }
            throw error
        }
        if reply.status == 304, let old {
            memory[path] = old.0
            fresh.insert(path)
            return old.0
        }
        if (200..<300).contains(reply.status) {
            let v: JSONValue
            do { v = try JSONValue(parsing: reply.body) } catch { throw APIError.badAnswer("материал \(path) не читается") }
            store(path, reply.body, etag: reply.headers["etag"])
            memory[path] = v
            fresh.insert(path)
            return v
        }
        let body = try? JSONValue(parsing: reply.body)
        let err = APIClient.error(status: reply.status, body: body)
        // the server is waking up or failed: the copy still serves
        if case .offline = err, let old { memory[path] = old.0; return old.0 }
        if reply.status >= 500, let old { memory[path] = old.0; return old.0 }
        throw err
    }

    /// Material of one week of the Python course.
    public func week(_ n: Int) async throws -> JSONValue { try await json(String(format: "content/w%02d.json", n)) }

    public func lessonsIndex() async throws -> LessonsIndex { LessonsIndex(json: try await json("lessons/index.json")) }

    public func lesson(_ id: String) async throws -> JSONValue { try await json("lessons/\(id).json") }

    /// Removes every copy (signing out).
    public func eraseAll() {
        memory = [:]
        fresh = []
        if let folder { try? FileManager.default.removeItem(at: folder) }
    }
}
