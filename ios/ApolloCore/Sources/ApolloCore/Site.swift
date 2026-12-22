import Foundation

/// What the app takes from the site's index.html at build time (ios/tools/extract_site.mjs): the 44-week plan of the
/// Python course and the game rules. Kept as JSON, so the same plan text is shown in the app and on the site.
public struct SiteRules: Sendable {
    public struct World: Decodable, Sendable { public let realm: String; public let boss: String }
    public struct Weight: Decodable, Sendable { public let key: String; public let title: String; public let max: Double }
    public struct Course: Decodable, Sendable { public let id: String; public let n: Int; public let title: String; public let size: String; public let about: String }
    public struct Plan: Decodable, Sendable { public let min: Int; public let max: Int; public let pick: [Int] }
    public struct Merge: Decodable, Sendable { public let one: [String]; public let maps: [String]; public let notes: [String]; public let weekNotes: [String] }

    struct Raw: Decodable {
        let site: String
        let course: Course
        let worlds: [World]
        let ranks: [String]
        let xp: [String: Double]
        let taskXp: [String: [Double]]
        let streakGoal: Int
        let plan: Plan
        let weights: [Weight]
        let merge: Merge
        let highlight: String
        let pyodide: String
        let timeZone: String
    }

    public let site: String
    public let course: Course
    public let worlds: [World]
    public let ranks: [String]
    public let xp: [String: Double]
    public let taskXp: [String: [Double]]
    public let streakGoal: Int
    public let plan: Plan
    public let weights: [Weight]
    public let merge: Merge
    public let highlight: String
    public let pyodideURL: String

    init(_ r: Raw) {
        site = r.site; course = r.course; worlds = r.worlds; ranks = r.ranks; xp = r.xp; taskXp = r.taskXp
        streakGoal = r.streakGoal; plan = r.plan; weights = r.weights; merge = r.merge; highlight = r.highlight; pyodideURL = r.pyodide
    }

    public func xp(_ key: String) -> Double { xp[key] ?? 0 }
}

/// The 44-week plan (CURRICULUM of index.html). Only the parts the app reads are typed; the rest stays as JSON in `raw`.
public struct Curriculum: Sendable {
    public struct Phase: Sendable {
        public let id: Int
        public let title: String
        public let short: String
        public let firstWeek: Int
        public let lastWeek: Int
        public let gate: [String]
        public let goal: String
    }
    public struct Day: Sendable {
        public let title: String
        public let learn: [String]
        public let task: String
    }
    public struct Week: Sendable {
        public let n: Int
        public let phase: Int
        public let title: String
        public let goal: String
        public let days: [Day]
    }

    public let start: String
    public let person: String
    public let phases: [Phase]
    public let weeks: [Week]
    public let raw: JSONValue

    public init(json: JSONValue) throws {
        raw = json
        guard let meta = json["meta"], let start = meta["start"]?.string,
              let phases = json["phases"]?.array, let weeks = json["weeks"]?.array else {
            throw JSONError(message: "в плане курса нет meta, phases или weeks", offset: 0)
        }
        self.start = start
        person = meta["person"]?.string ?? ""
        self.phases = phases.compactMap { p in
            guard let id = p["id"]?.int, let w = p["weeks"]?.array, w.count == 2, let a = w[0].int, let b = w[1].int else { return nil }
            return Phase(id: id, title: p["title"]?.string ?? "", short: p["short"]?.string ?? "", firstWeek: a, lastWeek: b,
                         gate: (p["gate"]?.array ?? []).map { $0.string ?? "" }, goal: p["goal"]?.string ?? "")
        }
        self.weeks = weeks.compactMap { w in
            guard let n = w["n"]?.int, let phase = w["phase"]?.int else { return nil }
            let days = (w["days"]?.array ?? []).map { d in
                Day(title: d["title"]?.string ?? "", learn: (d["learn"]?.array ?? []).compactMap(\.string), task: d["task"]?.string ?? "")
            }
            return Week(n: n, phase: phase, title: w["title"]?.string ?? "", goal: w["goal"]?.string ?? "", days: days)
        }
    }

    public func week(_ n: Int) -> Week? { n >= 1 && n <= weeks.count ? weeks[n - 1] : nil }

    /// the week as the plan writes it: exam, debug, questions, artifact, project, theory
    public func weekJSON(_ n: Int) -> JSONValue? {
        guard let a = raw["weeks"]?.array, n >= 1, n <= a.count else { return nil }
        return a[n - 1]
    }
}

/// The site's plan and rules, read once from the package resources.
public enum Site {
    static func resource(_ name: String) throws -> Data {
        guard let dir = Bundle.module.url(forResource: "site", withExtension: nil) else {
            throw JSONError(message: "нет папки site в ресурсах ApolloCore", offset: 0)
        }
        return try Data(contentsOf: dir.appendingPathComponent(name))
    }

    public static let rules: SiteRules = {
        do { return SiteRules(try JSONDecoder().decode(SiteRules.Raw.self, from: resource("rules.json"))) }
        catch { fatalError("ApolloCore: rules.json не читается: \(error)") }
    }()

    public static let curriculum: Curriculum = {
        do { return try Curriculum(json: JSONValue(parsing: resource("curriculum.json"))) }
        catch { fatalError("ApolloCore: curriculum.json не читается: \(error)") }
    }()

    /// the texts of «Проекты» and «Правила» from the site's code (projects, hops, before, dod, pulse, schedule, hints,
    /// independence, help)
    public static let pages: JSONValue = {
        do { return try JSONValue(parsing: resource("pages.json")) }
        catch { fatalError("ApolloCore: pages.json не читается: \(error)") }
    }()

    /// initial() of the site: the records of a new learner
    public static let initialPython: JSONValue = {
        do { return try JSONValue(parsing: resource("initial_python.json")) }
        catch { fatalError("ApolloCore: initial_python.json не читается: \(error)") }
    }()

    /// the site's Python runner (pyStart, pyReset, pyRun) with the harness and the Pyodide address
    public static func pythonRunner() throws -> String {
        String(decoding: try resource("py_runner.js"), as: UTF8.self)
    }

    /// the site's own code that unpacks EPUB, FB2 and TXT books into chapters (public/library.js), and its reader styles
    public static func readerBook() throws -> String { String(decoding: try resource("reader_book.js"), as: UTF8.self) }
    public static func readerStyles() throws -> String { String(decoding: try resource("reader_book.css"), as: UTF8.self) }

    public static func pythonHarness() throws -> String {
        String(decoding: try resource("py_harness.py"), as: UTF8.self)
    }
}
