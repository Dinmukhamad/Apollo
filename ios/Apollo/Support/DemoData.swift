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
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        func n(_ x: Int) -> JSONValue { .number(Double(x)) }
        func tries(_ list: [(Int, Int, Bool, Int)]) -> JSONValue {
            .array(list.map { .object(["at": .string(day($0.0)), "score": n($0.1), "passed": .bool($0.2), "xp": n($0.3)]) })
        }
        var steps: [String: JSONValue] = [:]
        let days: [(String, Int, [(String, Int)])] = [
            ("m1d1", 9, [("W1D1-T1", 10), ("W1D1-T2", 20), ("W1D1-T3", 30), ("W1D1-T4", 10), ("W1D1-B", 30)]),
            ("m1d2", 8, [("W1D2-T1", 10), ("W1D2-T2", 20), ("W1D2-T3", 30), ("W1D2-T4", 10)]),
            ("m1d3", 6, [("W1D3-T1", 10), ("W1D3-T2", 20), ("W1D3-T3", 30), ("W1D3-T4", 10), ("W1D3-B", 30)]),
            ("m1d4", 5, [("W1D4-T1", 10), ("W1D4-T2", 20), ("W1D4-T3", 30), ("W1D4-T4", 10)]),
            ("m1d5", 3, [("W1D5-BOSS1", 100), ("W1D5-TEST", 20)]),
            ("m1d6", 1, [("W2D6-T1", 10), ("W2D6-T2", 20), ("W2D6-T4", 10), ("W2D6-B", 30)]),
        ]
        for (id, ago, tasks) in days {
            for (t, xp) in tasks {
                steps["m1:\(t)"] = .object(["tries": tries([(ago, 8, true, xp)]), "passed": .bool(true), "xp": n(xp), "at": .string(day(ago)),
                                           "answer": .string("I’m from Almaty. I work in sales."), "upd": .number(now),
                                           "result": .object(["score": n(8), "passed": .bool(true), "words": n(7)])])
            }
            steps["\(id):complete"] = .object(["done": .bool(true), "at": .string(day(ago)), "upd": .number(now)])
        }
        steps["m1d5:reward"] = .object(["done": .bool(true), "at": .string(day(3)), "upd": .number(now)])
        // a task not passed yesterday: today it is a debt
        steps["m1:W2D6-T3"] = .object(["tries": tries([(1, 5, false, 0)]), "answer": .string("I can write code. I am work with databases."), "upd": .number(now),
                                      "draft": .string("I can write code. I am work with databases."),
                                      "result": .object(["score": n(5), "passed": .bool(false), "words": n(9),
                                                         "criteria": .array([.object(["name": .string("не меньше 40 слов"), "met": .bool(false)])]),
                                                         "mistakes": .array([.object(["wrong": .string("I am work"), "right": .string("I work"), "why_ru": .string("С глаголом **to be** не нужен.")])])])])
        // today: day 7 started
        steps["m1:W2D7-T1"] = .object(["tries": tries([(0, 9, true, 10)]), "passed": .bool(true), "xp": n(10), "at": .string(day(0)), "upd": .number(now),
                                      "items": .array(["I like watching films.", "I love Formula 1.", "My favourite film is Harry Potter.", "", ""].map(JSONValue.string)),
                                      "answer": .string("1) I like watching films.\n2) I love Formula 1."),
                                      "result": .object(["task_id": .string("W2D7-T1"), "score": n(9), "passed": .bool(true), "xp": n(10), "words": n(14),
                                                         "counts": .object(["phrases": n(5)]),
                                                         "criteria": .array([.object(["name": .string("5 переводов"), "met": .bool(true)]),
                                                                             .object(["name": .string("Present Simple"), "met": .bool(true)])]),
                                                         "mistakes": .array([.object(["wrong": .string("I like watch films"), "right": .string("I like watching films"), "why_ru": .string("После **like** — глагол с -ing.")])]),
                                                         "pronunciation": .array([.string("favourite → /ˈfeɪvərɪt/")]),
                                                         "good_ru": .string("Все пять фраз понятны."), "tip_ru": .string("Скажи их вслух ещё раз завтра утром.")])])
        steps["m1:W2D7-T3"] = .object(["draft": .string("I like watching films. My favourite film is Harry Potter. I watch Formula 1 on Sundays with my friends."), "upd": .number(now)])
        steps["m1:W2D7-B"] = .object(["upd": .number(now), "log": .array([
            .object(["who": .string("me"), "text": .string("Hi! Nice to meet you.")]),
            .object(["who": .string("ai"), "text": .string("Nice to meet you too! What films do you like?"), "ru": .string("Мне тоже приятно! Какие фильмы тебе нравятся?")]),
            .object(["who": .string("me"), "text": .string("I like Harry Potter and Marvel films.")]),
            .object(["who": .string("ai"), "text": .string("Great choice! Who is your favourite Formula 1 driver?"), "ru": .string("Отличный выбор! Кто твой любимый пилот Формулы-1?")]),
        ])])
        var cards: [String: JSONValue] = [:]
        let phrases = [("My name is Dinmukhamad.", "Меня зовут Динмухамад.", 0), ("I’m from Almaty.", "Я из Алматы.", 0), ("I work in sales.", "Я работаю в продажах.", 0),
                       ("Is it a good time to talk?", "Удобно сейчас говорить?", 0), ("I work", "Исправь: I am work", 0), ("I wake up at 7.", "Я просыпаюсь в 7.", 2),
                       ("I call clients every day.", "Я звоню клиентам каждый день.", -3)]
        for (en, ru, due) in phrases {
            cards["c" + EnglishCourse.hash(en.lowercased())] = .object(["en": .string(en), "ru": .string(ru), "from": .string("m1d1"), "step": n(1),
                                                                       "due": .string(day(due)), "upd": .number(now)])
        }
        var time: [String: JSONValue] = [:], flames: [String: JSONValue] = [:]
        for k in [0, 1, 2, 4, 6, 7, 8, 9] { time[day(k)] = n(k == 0 ? 18 : 32) }
        for k in [1, 2, 4, 6, 7, 8, 9, 10, 11] { flames[day(k)] = n(1) }
        let errors: JSONValue = .object(["e" + EnglishCourse.hash("I am work>I work"): .object(["said": .string("I am work"), "better": .string("I work"),
            "why": .string("С глаголом **to be** не нужен."), "from": .string("m1:W2D6-T3"), "at": .string(day(1)), "upd": .number(now)])])
        return .object(["version": .number(1), "start": .string(day(12)), "steps": .object(steps), "cards": .object(cards),
                        "errors": errors, "time": .object(time), "days": .object(flames),
                        "settings": .object(["rate": .number(0.9), "goal": n(30), "upd": .number(now)])])
    }
}
#endif
