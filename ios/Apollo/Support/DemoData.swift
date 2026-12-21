#if DEBUG
import ApolloCore
import Foundation

/// /api/content/<path> answered from a folder (the demo in the simulator reads protected/ of the repository).
struct FolderTransport: Transport {
    let root: URL
    func send(_ request: HTTPExchange) async throws -> HTTPReply {
        let path = request.url.path.replacingOccurrences(of: "/api/content/", with: "")
        guard let data = try? Data(contentsOf: root.appendingPathComponent(path)) else { return HTTPReply(status: 404) }
        return HTTPReply(status: 200, headers: ["etag": "\"demo\""], body: data)
    }
}

/// Made-up records for the -ApolloDemo launch (screenshots in the simulator): never sent anywhere.
enum DemoData {
    static func day(_ back: Int) -> String { StudyDate.add(StudyDate.today(), -back) ?? StudyDate.today() }

    static func python() -> JSONValue {
        var days: [String: JSONValue] = [:]
        var back = 40
        for w in 1...6 {
            for d in 1...5 {
                days["w\(w)d\(d)"] = .object(["date": .string(day(back)), "outcome": .string("Уроки курса Stepik решены"),
                                             "auto": .bool(true), "completed": .bool(true)])
                back -= 1
            }
        }
        days["w7d1"] = .object(["date": .string(day(3)), "minutes": .string("240"), "independence": .string("3"), "hint": .string("H1"),
                               "outcome": .string("Окружение, модули и первый коммит"), "evidence": .string("commit 1a2b"),
                               "tests": .string("pytest 9 passed"), "completed": .bool(true)])
        var st: [String: JSONValue] = [:]
        let tasks: [String: JSONValue] = [
            "w7d2t01": .object(["passed": .bool(true), "attempts": .number(1), "hint": .string("H0"), "code": .string("def f():\n    return 1\n"), "date": .string(day(0)), "lvl": .number(1)]),
            "w7d2t02": .object(["passed": .bool(false), "attempts": .number(2), "hint": .string("H1"), "code": .string(""), "date": .string(day(0))]),
        ]
        for b in 0..<4 { for t in 1...5 { st["\(10 + b)-1:t\(t)"] = .object(["ok": .bool(true), "n": .number(1), "h": .number(0), "d": .string(day(b))]) } }
        return .object(["version": .number(1), "start": .string("2026-10-26"), "activeWeek": .number(7), "theme": .string("light"),
                        "pauses": .array([]), "plan": .object([StudyDate.today(): .number(6)]), "days": .object(days), "reviews": .emptyObject, "scores": .emptyObject,
                        "gates": .emptyObject, "passed": .emptyObject, "quiz": .emptyObject, "tasks": .object(tasks),
                        "notes": .object(["st": .object(st), "seen": .object(["w7d2:warm": .bool(true), "w7d2:theory": .bool(true)])])])
    }

    static func english() -> JSONValue {
        var steps: [String: JSONValue] = [:]
        for d in 1...6 { steps["m1d\(d):complete"] = .object(["done": .bool(true), "at": .string(day(6 - d)), "upd": .number(1)]) }
        var cards: [String: JSONValue] = [:]
        for c in 1...7 { cards["c\(c)"] = .object(["en": .string("phrase \(c)"), "ru": .string("фраза"), "due": .string(day(c % 3)), "upd": .number(1)]) }
        return .object(["version": .number(1), "start": .string(day(10)), "steps": .object(steps), "cards": .object(cards),
                        "errors": .emptyObject, "time": .emptyObject, "days": .emptyObject,
                        "summary": .object(["xp": .number(610), "rank": .string("Стажёр"), "level": .number(1), "done": .number(6), "total": .number(20),
                                            "debts": .number(1), "next": .object(["month": .number(1), "week": .number(2), "day": .number(7),
                                                                                    "title": .string("What I can do"), "kind": .string("урок")])])])
    }
}
#endif
