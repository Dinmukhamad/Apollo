import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// One HTTP exchange. A transport only moves bytes; the tests put a server in memory in its place.
public struct HTTPExchange: Sendable {
    public var method: String
    public var url: URL
    public var headers: [String: String]
    public var body: Data?
    public var timeout: TimeInterval
}

public struct HTTPReply: Sendable {
    public var status: Int
    public var headers: [String: String]
    public var body: Data
    public init(status: Int, headers: [String: String] = [:], body: Data = Data()) {
        self.status = status
        self.headers = headers
        self.body = body
    }
}

public protocol Transport: Sendable {
    func send(_ request: HTTPExchange) async throws -> HTTPReply
}

/// URLSession, through a completion handler so it works the same on iOS and on Linux.
public struct URLSessionTransport: Transport, @unchecked Sendable {
    let session: URLSession

    public init(session: URLSession? = nil) {
        if let session { self.session = session; return }
        let config = URLSessionConfiguration.default
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.urlCache = nil
        self.session = URLSession(configuration: config)
    }

    public func send(_ request: HTTPExchange) async throws -> HTTPReply {
        var r = URLRequest(url: request.url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: request.timeout)
        r.httpMethod = request.method
        r.httpBody = request.body
        for (k, v) in request.headers { r.setValue(v, forHTTPHeaderField: k) }
        let session = self.session
        return try await withCheckedThrowingContinuation { cont in
            let task = session.dataTask(with: r) { data, response, error in
                if let error { cont.resume(throwing: error); return }
                guard let http = response as? HTTPURLResponse else { cont.resume(throwing: URLError(.badServerResponse)); return }
                var headers: [String: String] = [:]
                for (k, v) in http.allHeaderFields { headers[String(describing: k).lowercased()] = String(describing: v) }
                cont.resume(returning: HTTPReply(status: http.statusCode, headers: headers, body: data ?? Data()))
            }
            task.resume()
        }
    }
}

/// An answer of the API, or why there is none.
public enum APIError: Error, Equatable, CustomStringConvertible {
    /// no answer: no network, or the free server is still waking up — not the learner's mistake, try again later
    case offline
    /// the session ended: sign in again
    case unauthorized(String)
    /// the server answered with an error; `message` is its own text (in Russian), `body` the whole answer
    case server(status: Int, message: String, body: JSONValue?)
    /// the answer is not the JSON the app expects
    case badAnswer(String)
    /// the app refuses to write: its copy of the records failed the self-check
    case unsafeToWrite(String)

    public var description: String {
        switch self {
        case .offline: return "Нет связи с сервером. Бесплатный сервер просыпается до минуты — попробуй ещё раз."
        case .unauthorized(let m): return m
        case .server(_, let m, _): return m
        case .badAnswer(let m): return "Сервер ответил непонятно: \(m)"
        case .unsafeToWrite(let m): return m
        }
    }

    public var status: Int? { if case .server(let s, _, _) = self { return s }; return nil }
}

public final class APIClient: @unchecked Sendable {
    public static let production = URL(string: "https://python-backend-quest-api.onrender.com")!

    public let baseURL: URL
    let transport: Transport
    private let lock = NSLock()
    private var _token: String?

    public init(baseURL: URL = APIClient.production, transport: Transport = URLSessionTransport(), token: String? = nil) {
        self.baseURL = baseURL
        self.transport = transport
        self._token = token
    }

    public var token: String? {
        get { lock.lock(); defer { lock.unlock() }; return _token }
        set { lock.lock(); _token = newValue; lock.unlock() }
    }

    /// The same timeouts as the site: a sleeping free server can take up to a minute to answer.
    public static let defaultTimeout: TimeInterval = 75

    public func send(_ method: String, _ path: String, json: JSONValue? = nil, headers extra: [String: String] = [:],
                     timeout: TimeInterval = APIClient.defaultTimeout) async throws -> HTTPReply {
        guard let url = URL(string: path, relativeTo: baseURL)?.absoluteURL else { throw APIError.badAnswer("адрес \(path)") }
        var headers = extra
        headers["Accept"] = "application/json"
        if json != nil { headers["Content-Type"] = "application/json" }
        if let token { headers["Authorization"] = "Bearer " + token }
        let reply: HTTPReply
        do {
            reply = try await transport.send(HTTPExchange(method: method, url: url, headers: headers, body: json?.data(), timeout: timeout))
        } catch {
            throw APIError.offline
        }
        return reply
    }

    /// A request with raw bytes as its body (a part of a library file)
    public func callRaw(_ method: String, _ path: String, body: Data, timeout: TimeInterval = 180) async throws -> JSONValue {
        guard let url = URL(string: path, relativeTo: baseURL)?.absoluteURL else { throw APIError.badAnswer("адрес \(path)") }
        var headers = ["Accept": "application/json", "Content-Type": "application/octet-stream"]
        if let token { headers["Authorization"] = "Bearer " + token }
        let reply: HTTPReply
        do { reply = try await transport.send(HTTPExchange(method: method, url: url, headers: headers, body: body, timeout: timeout)) }
        catch { throw APIError.offline }
        let v = reply.body.isEmpty ? nil : try? JSONValue(parsing: reply.body)
        if (200..<300).contains(reply.status), let v { return v }
        throw Self.error(status: reply.status, body: v)
    }

    /// A request whose successful answer is JSON. Errors become APIError with the server's own message.
    public func call(_ method: String, _ path: String, json: JSONValue? = nil,
                     timeout: TimeInterval = APIClient.defaultTimeout) async throws -> JSONValue {
        let reply = try await send(method, path, json: json, timeout: timeout)
        let body = reply.body.isEmpty ? nil : try? JSONValue(parsing: reply.body)
        if (200..<300).contains(reply.status) {
            guard let body else { throw APIError.badAnswer("пустой ответ на \(path)") }
            return body
        }
        throw Self.error(status: reply.status, body: body)
    }

    static func error(status: Int, body: JSONValue?) -> APIError {
        let detail = body?["detail"]
        let message = detail?.string ?? detail?["message"]?.string ?? "Ошибка сервера (\(status))."
        if status == 401 { return .unauthorized(message) }
        // Render and its proxy answer 502–504 while the free service wakes up: the same as no answer. The API's own 502 and
        // 503 (the AI did not answer, no key on the server) come with its words in detail and are shown as they are.
        if (status == 502 || status == 503 || status == 504) && detail?.string == nil { return .offline }
        return .server(status: status, message: message, body: body)
    }

    /// GET /health: does not wake the database (used to tell a sleeping server from no network)
    public func ping(timeout: TimeInterval = 75) async -> Bool {
        (try? await send("GET", "/health", timeout: timeout))?.status == 200
    }
}

// MARK: - account

public struct Session: Equatable, Sendable {
    public let token: String
    public let login: String
    /// shown once after registration and after recovery
    public let recovery: String?
}

public struct AccountInfo: Equatable, Sendable {
    public let login: String
    public let createdAt: String?
    public init(login: String, createdAt: String?) { self.login = login; self.createdAt = createdAt }
}

extension APIClient {
    func session(_ v: JSONValue) throws -> Session {
        guard let token = v["token"]?.string, let login = v["login"]?.string else { throw APIError.badAnswer("нет токена") }
        return Session(token: token, login: login, recovery: v["recovery"]?.string)
    }

    public func register(login: String, password: String, invite: String) async throws -> Session {
        try session(try await call("POST", "/api/auth/register",
                                   json: .object(["login": .string(login), "password": .string(password), "invite": .string(invite)])))
    }

    public func login(login: String, password: String) async throws -> Session {
        try session(try await call("POST", "/api/auth/login", json: .object(["login": .string(login), "password": .string(password)])))
    }

    public func recover(login: String, recovery: String, password: String) async throws -> Session {
        try session(try await call("POST", "/api/auth/recover",
                                   json: .object(["login": .string(login), "recovery": .string(recovery), "password": .string(password)])))
    }

    public func changePassword(old: String, new: String) async throws {
        _ = try await call("POST", "/api/auth/password", json: .object(["old": .string(old), "new": .string(new)]))
    }

    public func logout() async throws { _ = try await call("POST", "/api/auth/logout") }

    public func me() async throws -> AccountInfo {
        let v = try await call("GET", "/api/auth/me")
        guard let login = v["login"]?.string else { throw APIError.badAnswer("нет логина") }
        return AccountInfo(login: login, createdAt: v["created_at"]?.string)
    }

    // focus blocks of the account, by date (public/focus.js and server/focus.py): the server merges what is sent
    public func focusDays() async throws -> [String: JSONValue] { try await call("GET", "/api/focus")["days"]?.object ?? [:] }

    public func putFocus(_ days: [String: JSONValue]) async throws -> [String: JSONValue] {
        try await call("PUT", "/api/focus", json: .object(["days": .object(days)]))["days"]?.object ?? [:]
    }

    // account settings: theme, sounds, map view, focus circle place, reader font (PUT changes only what is sent)
    public func prefs() async throws -> JSONValue { try await call("GET", "/api/prefs")["prefs"] ?? .emptyObject }

    @discardableResult
    public func setPrefs(_ patch: [String: JSONValue]) async throws -> JSONValue {
        try await call("PUT", "/api/prefs", json: .object(["prefs": .object(patch)]))["prefs"] ?? .emptyObject
    }
}

/// The site's rules for a login and a password, to tell the learner before the server does.
public enum AccountRules {
    public static func normalized(_ login: String) -> String { login.trimmingCharacters(in: .whitespaces).lowercased() }

    public static func loginOK(_ login: String) -> Bool {
        normalized(login).range(of: #"^[a-z0-9][a-z0-9_.-]{2,31}$"#, options: .regularExpression) != nil
    }

    public static let passwordMin = 10
    public static let passwordMax = 200
}
