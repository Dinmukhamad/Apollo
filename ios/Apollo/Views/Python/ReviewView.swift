import ApolloCore
import SwiftUI

/// «Повторение дня» (#review of the site): every due review becomes up to three cards from its own lesson — a test
/// question, a task with autotests and «объясни своими словами»; by memory, without hints. A topic counts when its task
/// passes and at most one other card is wrong; otherwise it comes back tomorrow.
struct ReviewView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    /// the card whose answer is shown, until «Дальше»
    @State private var showing: String?
    @State private var loading = false

    var body: some View {
        let course = model.pythonCourse
        let s = course.reviewSession(tried: model.reviewTried, lessons: model.courseLessons)
        let st = course.reviewDay()
        let cards = s.list.flatMap { course.reviewCards($0, lessons: model.courseLessons) ?? [] }
        let missing = s.list.filter { course.reviewCards($0, lessons: model.courseLessons) == nil && !model.reviewTried.contains($0.key) }
        let card = cards.first(where: { $0.k == showing && st.res[$0.k] != nil }) ?? cards.first(where: { st.res[$0.k] == nil })
        let all = s.done.reduce(0) { $0 + ($1.record?["cards"]?.array?.count ?? 0) } + cards.count
        let got = s.done.reduce(0) { $0 + ($1.record?["cards"]?.array?.count ?? 0) } + cards.filter { st.res[$0.k] != nil }.count
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Label("\(fmtDay(course.today)) · по памяти, без подсказок", systemImage: "arrow.counterclockwise")
                    .font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                if all > 0 {
                    Meter(value: Double(got) / Double(all), tint: Palette.sun)
                    Text("\(got) из \(all) \(plural(all, "карточки", "карточек", "карточек"))").font(.caption).foregroundStyle(Palette.muted)
                }
                if !missing.isEmpty || loading {
                    HStack(spacing: 8) { ProgressView(); Text("Загружаю вопросы и задачи…").foregroundStyle(Palette.muted) }
                } else if let card, let topic = s.list.first(where: { $0.key == card.topic }) {
                    ReviewCardView(card: card, topic: topic, session: s, cards: course.reviewCards(topic, lessons: model.courseLessons) ?? [],
                                   showing: $showing)
                        .id(card.k)
                } else {
                    summary(s, course: course)
                }
            }
            .padding(16)
        }
        .background(Palette.bg)
        .navigationTitle("Повторение дня")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: missing.map(\.key)) { await load(missing) }
        .onAppear {
            model.place = .review
            let tried = model.reviewTried, lessons = model.courseLessons, shown = showing
            model.editPython { c in c.reviewSweep(tried: tried, lessons: lessons, showing: shown) }
        }
    }

    /// rvLoad(): the material of the topics — the weeks' lessons and, for weeks 1–6, their course lessons
    func load(_ list: [PythonRules.ReviewItem]) async {
        guard !list.isEmpty, !loading else { return }
        loading = true
        defer { loading = false }
        for n in Set(list.map(\.log.week.n)).sorted() where model.weeks[n] == nil { await model.loadWeek(n) }
        var ids = Set<String>()
        for r in list {
            for num in model.pythonCourse.lessonData(r.log.week.n, r.log.index)?["stepik"]?.array ?? [] { ids.insert(LessonsIndex.id(JS.text(num))) }
        }
        for id in ids.sorted() where model.courseLessons[id] == nil { _ = await model.loadLesson(id) }
        for r in list { model.reviewTried.insert(r.key) }
    }

    func summary(_ s: ReviewSession, course: PythonCourse) -> some View {
        let passed = s.done.filter { $0.record?["outcome"] == .string("passed") }.count
        let more = min(PythonCourse.reviewTopics, s.rest)
        return Tile {
            Text(s.done.isEmpty ? "Сегодня повторять нечего" : "Готово: засчитано \(passed) из \(s.done.count)").font(.title3.weight(.bold))
            ForEach(s.done, id: \.key) { r in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(course.reviewTitle(r)).font(.subheadline.weight(.semibold))
                        Text(r.record?["outcome"] == .string("passed") ? "засчитано · +\(Int(Site.rules.xp("review"))) XP" : "вернётся завтра")
                            .font(.caption).foregroundStyle(Palette.muted)
                    }
                    Spacer()
                    ReviewMarks(cards: r.record?["cards"]?.array ?? [])
                }
            }
            Text(s.rest > 0 ? "В очереди ещё \(s.rest) \(plural(s.rest, "тема", "темы", "тем")): их можно повторить сейчас или они придут в следующие дни."
                 : s.next.map { "Следующее повторение — \(fmtDay($0))." } ?? "Новые сроки появятся после следующих занятий.")
                .font(.subheadline).foregroundStyle(Palette.muted)
            if more > 0 {
                Button { model.editPython { $0.reviewMore() } } label: { Label("Ещё \(more) \(plural(more, "тема", "темы", "тем"))", systemImage: "arrow.counterclockwise") }
                    .buttonStyle(PillButtonStyle(primary: true))
            }
            Button { router.path.removeLast() } label: { Text("На «Сегодня»") }.buttonStyle(PillButtonStyle())
        }
    }
}

struct ReviewMarks: View {
    let cards: [JSONValue]
    var body: some View {
        HStack(spacing: 4) {
            ForEach(Array(cards.enumerated()), id: \.offset) { _, c in
                let ok = JS.truthy(c["ok"])
                Image(systemName: ok ? "checkmark.circle.fill" : "xmark.circle.fill").foregroundStyle(ok ? Palette.ok : Palette.bad)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Прошлая попытка: верно \(cards.filter { JS.truthy($0["ok"]) }.count) из \(cards.count)")
    }
}

/// One card: the question, the task or the explanation, then «Дальше».
struct ReviewCardView: View {
    @Environment(AppModel.self) private var model
    let card: ReviewCard
    let topic: PythonRules.ReviewItem
    let session: ReviewSession
    let cards: [ReviewCard]
    @Binding var showing: String?
    @State private var picked: [Int] = []
    @State private var text = ""
    @State private var code = ""
    @State private var output: RunOutput?
    @State private var reveal = false
    @State private var debounce = Debounce()
    @State private var loaded = false
    @State private var aiBusy = false
    @State private var aiNote: String?

    var body: some View {
        let course = model.pythonCourse
        let st = course.reviewDay()
        let res = st.res[card.k]
        let j = cards.firstIndex { $0.k == card.k } ?? 0
        let ti = session.done.count + (session.list.firstIndex { $0.key == topic.key } ?? 0) + 1
        let total = session.done.count + session.list.count
        let last = j == cards.count - 1, lastAll = last && topic.key == session.list.last?.key
        VStack(alignment: .leading, spacing: 14) {
            Text("Тема \(ti) из \(total) · \(course.reviewWhen(topic, format: { fmtDay($0) }))").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
            Text(course.reviewTitle(topic)).font(.title3.weight(.bold))
            HStack(spacing: 6) {
                ForEach(Array(cards.enumerated()), id: \.offset) { k, x in
                    let r = st.res[x.k]
                    Text("\(k + 1). \(PythonCourse.reviewNames[x.kind] ?? "")")
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .foregroundStyle(r == nil ? (k == j ? Palette.onAccent : Palette.ink) : .white)
                        .background(r == nil ? (k == j ? Palette.accent : Palette.fill) : JS.truthy(r?["ok"]) ? Palette.ok : Palette.bad, in: Capsule())
                }
            }
            Label(card.kind == .q ? "Вопрос" : card.kind == .t ? "Задача" : "Объясни своими словами",
                  systemImage: card.kind == .q ? "scope" : card.kind == .t ? "chevron.left.forwardslash.chevron.right" : "lightbulb")
                .font(.caption.weight(.semibold)).foregroundStyle(WorldColor.of(topic.log.week.phase))
            switch card.kind {
            case .q: question(res)
            case .t: task(res, tries: st.tries[card.k] ?? 0)
            case .e: explain(res)
            }
            if res != nil {
                Button { next() } label: {
                    Label(last ? (lastAll ? "Завершить повторение" : "Записать тему и дальше") : "Дальше", systemImage: "arrow.right")
                }
                .buttonStyle(PillButtonStyle(primary: true))
            }
        }
        .onAppear {
            guard !loaded else { return }
            loaded = true
            let x = card.item
            code = st.code[card.k] ?? JS.text(x["starter"])
            text = st.ans[card.k] ?? ""
            if let g = res?["given"] {
                if let a = g.array { picked = a.compactMap { $0.number.map { Int($0) } } } else { text = g.string ?? "" }
            }
        }
    }

    // MARK: a question

    @ViewBuilder
    func question(_ res: JSONValue?) -> some View {
        let x = card.item, done = res != nil
        let ok = JS.truthy(res?["ok"])
        let choosing = card.src == .quiz ? x["t"] != .string("out") : x["type"] == .string("choice")
        if card.src == .quiz {
            MDText(text: JS.text(x["q"]))
            if let c = x["code"]?.string, !c.isEmpty { CodeBlock(code: c) }
        } else if x["type"] == .string("predict") {
            Text("Что выведет программа? Запиши вывод точно, как он появится.").font(.body)
            CodeBlock(code: JS.text(x["code"]))
        } else if let html = x["html"]?.string, !html.isEmpty {
            RichBlocksView(blocks: RichText.html(html))
        } else {
            MDText(text: JS.text(x["question"]))
        }
        Tile {
            if choosing {
                let opts = (card.src == .quiz ? x["opts"] : x["options"])?.array ?? []
                let right = rightOptions(x)
                let multi = card.src == .quiz ? x["t"] == .string("many") : (x["right"]?.array != nil && (JS.truthy(x["multiple"]) || (x["right"]?.array?.count ?? 0) > 1))
                Text(card.src == .quiz ? (multi ? "Выбери все подходящие ответы" : "Выбери один вариант") : multi ? "Верных вариантов может быть несколько." : "Выбери один вариант")
                    .font(.headline)
                ForEach(Array(opts.enumerated()), id: \.offset) { j, o in
                    let on = picked.contains(j)
                    Button {
                        guard !done else { return }
                        if multi { if on { picked.removeAll { $0 == j } } else { picked.append(j) } } else { picked = [j] }
                    } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Image(systemName: multi ? (on ? "checkmark.square.fill" : "square") : (on ? "largecircle.fill.circle" : "circle"))
                                .foregroundStyle(done && right.contains(j) ? Palette.ok : on ? Palette.accent : Palette.muted)
                            if card.src == .quiz { MDText(text: JS.text(o)).multilineTextAlignment(.leading) }
                            else if JS.truthy(x["html"]) { Text(attributed(RichText.inlineHTML(JS.text(o)))) }
                            else { Text(JS.text(o)).font(.system(.body, design: .monospaced)) }
                            Spacer(minLength: 0)
                        }
                        .foregroundStyle(Palette.ink)
                        .padding(10)
                        .background(done && right.contains(j) ? Palette.ok.opacity(0.12) : Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                    .disabled(done)
                }
            } else {
                Text(card.src == .quiz ? "Что выведет программа?" : "Ответ").font(.headline)
                TextField(JS.truthy(x["numeric"]) ? "Число…" : "Напиши ответ здесь…", text: $text, axis: .vertical)
                    .lineLimit(1...8)
                    .font(.system(.body, design: .monospaced))
                    .autocorrectionDisabled().textInputAutocapitalization(.never).textFieldStyle(.roundedBorder)
                    .disabled(done)
            }
            if done {
                let why = card.src == .quiz ? JS.text(x["why"]) : JS.text(x["explain"])
                Note(tint: ok ? Palette.ok : Palette.bad) {
                    Text(ok ? "Верно." : "Неверно.").font(.subheadline.weight(.bold))
                    if !ok && !choosing {
                        let a = card.src == .quiz ? PythonCourse.plain(x["a"]?.array?.first ?? .string("")) : PythonCourse.plain(x["answer"] ?? .string(""))
                        Text("Правильный ответ: \(a)").font(.system(.subheadline, design: .monospaced))
                    } else if !ok { Text("Верные варианты отмечены.") }
                    if !why.isEmpty { MDText(text: why) }
                }
            } else {
                Button("Проверить") {
                    let c = card, p = picked, t = text
                    let r = model.editPython { $0.reviewCheck(c, picked: p, text: t) }
                    if case .refused(let why) = r { model.showToast(why) } else { showing = c.k }
                }
                .buttonStyle(PillButtonStyle(primary: true))
            }
        }
    }

    /// the options that are right
    func rightOptions(_ x: JSONValue) -> Set<Int> {
        if card.src == .quiz {
            if x["t"] == .string("one") { return [Int(JS.number(x["a"]))] }
            return Set((x["a"]?.array ?? []).map { Int(JS.number($0)) })
        }
        let list = x["right"]?.array ?? [x["right"] ?? .null]
        return Set(list.map { Int(JS.number($0)) })
    }

    /// what an example of the task gives and expects
    func example(_ x: JSONValue, t: JSONValue, kind: String) -> (String, String) {
        switch kind {
        case "sql": return (JS.text(x["db_view"]), JS.text(x["out_view"]))
        case "fn": return ("\(JS.text(t["fn"]))(\(JS.text(x["args_repr"])))", JS.text(x["out_repr"]))
        default: return (showIn(JS.text(x["in"])), JS.text(x["out"]))
        }
    }

    // MARK: a task

    @ViewBuilder
    func task(_ res: JSONValue?, tries: Int) -> some View {
        let t = card.item, ls = card.src == .ls, kind = ls ? "io" : (t["kind"]?.string ?? "io"), done = res != nil
        let tests = t["tests"]?.array ?? []
        let shownTests = tests.contains { JS.truthy($0["shown"]) } ? tests.filter { JS.truthy($0["shown"]) } : Array(tests.prefix(2))
        if ls {
            if let html = t["html"]?.string, !html.isEmpty { RichBlocksView(blocks: RichText.html(html)) }
            else { Paras(text: JS.text(t["text"])) }
        } else {
            StepTitle(text: JS.text(t["title"]))
            Paras(text: JS.text(t["text"]))
            if let input = t["input"]?.string, !input.isEmpty { Text(kind == "fn" ? "Аргументы" : "Формат входных данных").font(.headline); MDText(text: input) }
            if let out = t["output"]?.string, !out.isEmpty { Text(kind == "fn" ? "Результат" : "Формат выходных данных").font(.headline); MDText(text: out) }
        }
        ForEach(Array(shownTests.enumerated()), id: \.offset) { k, x in
            VStack(alignment: .leading, spacing: 4) {
                Text("Пример \(k + 1)").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                let pair = example(x, t: t, kind: kind)
                CodeBlock(code: pair.0)
                CodeBlock(code: pair.1)
            }
        }
        Tile {
            Text(kind == "sql" ? "Напиши SQL" : kind == "fn" ? "Напиши функцию \(JS.text(t["fn"]))" : "Напиши программу").font(.headline)
            Text("по памяти, без подсказок").font(.caption).foregroundStyle(Palette.muted)
            CodeEditor(text: $code)
                .frame(minHeight: 200)
                .disabled(done)
                .onChange(of: code) { _, v in
                    guard loaded else { return }
                    let c = card
                    debounce.run { model.editPython { $0.reviewCode(c, v) } }
                }
            if !done {
                HStack(spacing: 8) {
                    Button("Проверить тестами") { run() }.buttonStyle(PillButtonStyle(primary: true))
                    Button("Не помню — показать решение") {
                        let c = card
                        output = nil
                        model.editPython { $0.reviewGiveUp(c) }
                        showing = c.k
                    }
                    .buttonStyle(PillButtonStyle())
                }
                .disabled(model.runner.busy)
            }
            if let output {
                RunOutputView(output: output, tests: tests) { x, r in
                    switch kind {
                    case "sql": return [("ожидалось", JS.text(x["out_view"])), ("получено", r.got.isEmpty ? "—" : r.got)]
                    case "io": return [("ввод", showIn(JS.text(x["in"]))), ("ожидалось", JS.text(x["out"])), ("получено", r.got.isEmpty ? "(пусто)" : r.got)]
                    default: return [("вызов", "\(JS.text(t["fn"]))(\(JS.text(x["args_repr"])))"), ("ожидалось", JS.text(x["out_repr"])), ("получено", r.got.isEmpty ? "—" : r.got)]
                    }
                }
            }
            if done {
                if JS.truthy(res?["ok"]) {
                    Note(tint: Palette.ok) { Text(tries > 1 ? "Решено с \(tries)-й попытки." : "Решено с первой попытки.").font(.subheadline.weight(.semibold)) }
                } else {
                    Note(tint: Palette.bad) { Text("**Задача не решена.** Разбери эталонное решение — тема вернётся завтра, и задачу нужно будет решить самому.") }
                    let sol = ls ? JS.text(t["solution"]) : JS.text(t["solution"]?["code"])
                    if !sol.isEmpty { CodeBlock(code: sol) }
                }
            }
        }
    }

    /// rvRun(): the tests of the task; a try is counted, all passed — the card is answered
    func run() {
        let c = card, src = code, ls = card.src == .ls
        let job = ls ? PyJobs.courseTest(c.item, code: src) : PyJobs.test(c.item, code: src)
        let limit = PyJobs.reviewLimit(c.item, course: ls)
        model.editPython { $0.reviewCode(c, src) }
        Task {
            guard let r = await model.runPython(job, limit: limit, show: { output = $0 }) else { return }
            model.editPython { $0.reviewTaskRun(c, allPassed: r.allPassed) }
            if r.timeout { output = .message("Время вышло: скорее всего, цикл не заканчивается.", ok: false) }
            else if let f = r.fatal { output = .message(f, ok: false) }
            else {
                output = .tests(r, solvedNote: "")
                if r.allPassed == true { showing = c.k }
            }
        }
    }

    // MARK: an explanation

    @ViewBuilder
    func explain(_ res: JSONValue?) -> some View {
        let q = card.item, done = res != nil
        MDText(text: JS.text(q["q"]))
        Text("Ответь своими словами за 1–2 минуты: суть, пример и где это важно. " + (model.aiOn ? "Ответ проверит ИИ-наставник." : "Потом сверишь с ответом курса."))
            .font(.subheadline).foregroundStyle(Palette.muted)
        Tile {
            TextField("Своими словами…", text: $text, axis: .vertical)
                .lineLimit(4...12)
                .textFieldStyle(.roundedBorder)
                .disabled(done || reveal)
                .onChange(of: text) { _, v in
                    guard loaded else { return }
                    let c = card
                    debounce.run { model.editPython { $0.reviewAnswer(c, v) } }
                }
            if done {
                if let v = res?["v"]?.string, let review = AIReview(.object(["v": .string(v), "f": res?["f"] ?? .string(""), "s": res?["s"] ?? .string(""), "d": .string(StudyDate.today())])) {
                    AIReviewCard(review: review)
                } else {
                    Note(tint: JS.truthy(res?["ok"]) ? Palette.ok : Palette.bad) { Text(JS.truthy(res?["ok"]) ? "Верно. Отмечено тобой после сверки." : "Неверно. Отмечено тобой после сверки.") }
                }
                Note { Text("**Ответ курса.** ").font(.subheadline) + Text(JS.text(q["a"])).font(.subheadline) }
            } else if reveal {
                Note { Text("**Ответ курса.** ").font(.subheadline) + Text(JS.text(q["a"])).font(.subheadline) }
                Text("Сверь со своим ответом:").font(.subheadline)
                HStack(spacing: 8) {
                    Button { let c = card; model.editPython { $0.reviewSelf(c, ok: true) }; showing = c.k } label: { Label("Ответил верно", systemImage: "checkmark") }
                        .buttonStyle(PillButtonStyle(primary: true))
                    Button("Не смог") { let c = card; model.editPython { $0.reviewSelf(c, ok: false) }; showing = c.k }
                        .buttonStyle(PillButtonStyle())
                }
            } else {
                if model.aiOn {
                    Button { Task { await checkWithAI() } } label: { Label(aiBusy ? "ИИ проверяет…" : "Проверить ИИ", systemImage: "sparkles") }
                        .buttonStyle(PillButtonStyle(primary: true))
                        .disabled(aiBusy)
                }
                Button(model.aiOn ? "Без ИИ — сверить самому" : "Показать ответ курса") {
                    if text.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count < 15 {
                        model.showToast("Сначала ответь сам — хотя бы одним-двумя предложениями.")
                    } else {
                        let c = card, v = text
                        model.editPython { $0.reviewAnswer(c, v) }
                        reveal = true
                    }
                }
                .buttonStyle(PillButtonStyle(primary: !model.aiOn))
                .disabled(aiBusy)
                if let aiNote { Text(aiNote).font(.caption).foregroundStyle(Palette.muted) }
            }
        }
    }

    /// rvAi(c): the answer goes to the mentor; its verdict answers the card
    func checkWithAI() async {
        let answer = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard answer.utf16.count >= 15 else { model.showToast("Напиши ответ хотя бы одним-двумя предложениями."); return }
        let c = card, v = text
        model.editPython { $0.reviewAnswer(c, v) }
        aiBusy = true
        aiNote = "Первый запрос после паузы может идти до минуты: сервер просыпается."
        defer { aiBusy = false }
        let w = topic.log.week, body = model.pythonCourse.reviewAIBody(c, week: w.n, title: w.days[topic.log.index].title, answer: answer)
        do {
            let d = try await model.aiPost("/api/ai/check", body)
            let verdict = JS.text(d["verdict"]), f = JS.text(d["feedback"]), s = JS.text(d["next_step"])
            model.editPython { $0.reviewAI(c, verdict: verdict, feedback: f, next: s) }
            aiNote = nil
            showing = c.k
        } catch {
            aiNote = "\(error) Можно сверить самому."
        }
    }

    /// rvNext(): the last card of a topic records it
    func next() {
        let k = showing ?? card.k
        showing = nil
        let course = model.pythonCourse
        let st = course.reviewDay()
        guard let r = session.list.first(where: { (course.reviewCards($0, lessons: model.courseLessons) ?? []).contains { $0.k == k } }) else { return }
        let cs = course.reviewCards(r, lessons: model.courseLessons) ?? []
        guard !cs.isEmpty, cs.allSatisfy({ st.res[$0.k] != nil }) else { return }
        let out = model.editPython { $0.reviewRecord(r, cs) }
        model.showToast(out == "passed" ? "Тема засчитана: \(r.log.week.days[r.log.index].title)." : "Тема вернётся завтра: \(r.log.week.days[r.log.index].title).")
    }
}
