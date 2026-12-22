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
                days["w\(w)d\(d)"] = .object(["date": .string(day(back)), "minutes": .string(String(180 + (w * 7 + d) % 5 * 30)),
                                             "independence": .string(String(2 + (w + d) % 3)), "hint": .string(["H0", "H1", "H0", "H2"][(w + d) % 4]),
                                             "outcome": .string("Уроки курса Stepik решены"), "evidence": .string("solution.py"),
                                             "tests": .string("Автопроверка на сайте"), "error": .string(d % 2 == 0 ? "Разобрал ошибку: индекс выходил за границу списка." : ""),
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
        for b in 0..<9 { for t in 1...(b == 0 ? 3 : 5) { st["\(10 + b % 4)-\(1 + b / 4):t\(t)"] = .object(["ok": .bool(true), "n": .number(1), "h": .number(0), "d": .string(day(b))]) } }
        // reviews already done, with the cards of the session
        var reviews: [String: JSONValue] = [:]
        for w in 1...2 {
            for d in 1...5 {
                let date = JS.text(days["w\(w)d\(d)"]?["date"])
                for iv in [1, 3, 7] {
                    let key = "w\(w)d\(d)@\(date)+\(iv)", when = StudyDate.add(date, iv) ?? date
                    let ok = (w + d + iv) % 5 != 0
                    reviews[key] = .object(["date": .string(when), "outcome": .string(ok ? "passed" : "repeat"), "note": .string("Повторение дня"),
                                            "attempts": .array([]), "cards": .array([.object(["t": .string("q"), "ok": .bool(true)]), .object(["t": .string("t"), "ok": .bool(ok)])])])
                }
            }
        }
        let score: (Int, Int, Int, Int, Int) -> JSONValue = { a, b, c, d, e in
            .object(["date": .string(day(12)), "reviewer": .string("самопроверка"), "theory": .string(String(a)), "practice": .string(String(b)),
                     "independent": .string(String(c)), "debug": .string(String(d)), "explain": .string(String(e)),
                     "evidence": .string("Новая задача без подсказок, поиск ошибки и объяснение записаны."), "decision": .string("двигаться дальше"), "next": .string("")])
        }
        var gates: [String: JSONValue] = [:], passed: [String: JSONValue] = [:]
        for p in 1...9 {
            gates[String(p)] = .object(Dictionary(uniqueKeysWithValues: (0..<4).map { (String($0), JSONValue.bool(p == 1 || (p == 2 && $0 < 2))) }))
            passed[String(p)] = .bool(p == 1)
        }
        var tday: [String: JSONValue] = [:]
        for b in 0..<9 { tday[day(b)] = .number(Double(60 + b * 23 % 200)) }
        return .object(["version": .number(1), "start": .string("2026-10-26"), "activeWeek": .number(7), "theme": .string("light"),
                        "pauses": .array([]), "plan": .object([StudyDate.today(): .number(6)]), "days": .object(days), "reviews": .object(reviews),
                        "scores": .object(["5": score(15, 18, 17, 11, 11), "6": score(18, 22, 21, 13, 14)]),
                        "gates": .object(gates), "passed": .object(passed), "quiz": .emptyObject, "tasks": .object(tasks),
                        "notes": .object(["st": .object(st), "tday": .object(tday), "seen": .object(["w7d2:warm": .bool(true), "w7d2:theory": .bool(true)]),
                                          "ai": .object(["w7d2t02": .object(["v": .string("частично"), "f": .string("Программа верно делит строку на слова, но на пустом вводе `max()` падает с ValueError.\n\nПроверь, что функция возвращает значение, а не печатает его: вызывающий код складывает результат с числом."),
                                                                             "s": .string("Добавь проверку пустого списка и тест на строку из одного слова."), "d": .string(day(0)), "a": .string("demo")])]),
                                          "hints": .object(["w7d2t02": .array([.string("Что вернёт твоя функция, если в ней нет `return`? Попробуй вызвать её и напечатать результат.")])]),
                                          "exam": .object(["6": demoExam()])])])
    }

    /// a week exam the AI made, half answered (simulator screenshots)
    static func demoExam() -> JSONValue {
        .object([
            "made": .string(day(1)),
            "task": .object(["title": .string("Самое длинное слово"), "text": .string("В строке через пробел записаны слова. Выведи самое длинное слово; если таких несколько — первое из них."),
                             "solution": .string("words = input().split()\nprint(max(words, key=len))"),
                             "tests": .array([.object(["in": .string("кот собака ёж"), "out": .string("собака")]), .object(["in": .string("a bb cc"), "out": .string("bb")]),
                                              .object(["in": .string("one"), "out": .string("one")]), .object(["in": .string("x yy zzz yy"), "out": .string("zzz")])])]),
            "bug": .object(["text": .string("Функция должна вернуть сумму чисел строки, но вызывающий код получает None. Найди и исправь ошибку."),
                            "code": .string("def total(line):\n    s = sum(map(int, line.split()))\n    print(s)\n\nprint(total(input()) + 0)"),
                            "solution": .string("def total(line):\n    return sum(map(int, line.split()))\n\nprint(total(input()) + 0)"),
                            "note": .string("print вместо return."),
                            "tests": .array([.object(["in": .string("1 2 3"), "out": .string("6")]), .object(["in": .string("10"), "out": .string("10")])])]),
            "questions": .array([.string("Чем `return` отличается от `print`?"), .string("Что делает аргумент `key` у `max`?"), .string("Что вернёт функция без `return`?")]),
            "answers": .array([.string("return отдаёт значение"), .string("задаёт, по чему сравнивать"), .string("None")]),
            "ans": .object(["code": .string("words = input().split()\nprint(max(words, key=len))"), "fix": .string("def total(line):\n    s = sum(map(int, line.split()))\n    print(s)\n\nprint(total(input()) + 0)"),
                            "why": .string(""), "q": .array([.string("return возвращает значение вызывающему коду, print только показывает его."), .string(""), .string("")])]),
            "res": .object(["task": .number(4), "bug": .number(-1), "feedback": .string(""), "graded": .string("")]),
        ])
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
