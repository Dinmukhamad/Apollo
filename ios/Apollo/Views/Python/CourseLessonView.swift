import ApolloCore
import SwiftUI

/// A course lesson of weeks 1–6, step by step as on the site (#u9-2/3): reading, questions of every kind, tasks.
struct CourseLessonView: View {
    @Environment(AppModel.self) private var model
    let id: String
    @State var index: Int
    @State private var error: String?

    var body: some View {
        let L = model.courseLessons[id]
        let steps = L?["steps"]?.array ?? []
        let k = min(max(0, index), max(0, steps.count - 1))
        let course = model.pythonCourse
        VStack(spacing: 0) {
            if steps.isEmpty {
                VStack(spacing: 12) {
                    if let error { Text(error).foregroundStyle(Palette.bad); Button("Попробовать ещё раз") { Task { self.error = await model.loadLesson(id) } } }
                    else { ProgressView(); Text("Загружаю урок…").foregroundStyle(Palette.muted) }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                // the steps as dots: green — solved, orange — tried
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(Array(steps.enumerated()), id: \.offset) { j, s in
                            let rec = course.courseRecord(id, JS.text(s["id"]))
                            let ok = JS.truthy(rec["ok"]), tried = JS.truthy(rec["n"])
                            Button { index = j } label: {
                                Circle()
                                    .fill(ok ? Palette.ok : tried ? Palette.now : Palette.fill)
                                    .frame(width: j == k ? 14 : 10, height: j == k ? 14 : 10)
                                    .overlay(Circle().stroke(Palette.ink, lineWidth: j == k ? 1.5 : 0))
                                    .frame(width: 22, height: 28)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Шаг \(j + 1): \(JS.text(s["title"]))\(ok ? ", решён" : "")")
                        }
                    }
                    .padding(.horizontal, 16)
                }
                .padding(.vertical, 6)
                ScrollViewReader { proxy in
                    ScrollView {
                        CourseStepView(lesson: id, s: steps[k])
                            .id("\(id):\(k)")
                            .padding(16)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .onChange(of: k) { _, _ in proxy.scrollTo("\(id):\(k)", anchor: .top) }
                }
                HStack(spacing: 10) {
                    Button { index = k - 1 } label: { Label("Назад", systemImage: "chevron.left") }
                        .buttonStyle(PillButtonStyle()).disabled(k == 0)
                    Button { index = k + 1 } label: { Label("Далее", systemImage: "chevron.right") }
                        .buttonStyle(PillButtonStyle(primary: true)).disabled(k >= steps.count - 1)
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
                .background(.bar)
            }
        }
        .background(Palette.bg)
        .navigationTitle(L.map { "\(JS.text($0["num"])) · шаг \(k + 1) из \(steps.count)" } ?? "Урок курса")
        .navigationBarTitleDisplayMode(.inline)
        .task { error = await model.loadLesson(id); await model.loadIndex() }
        .onAppear { model.place = .lesson(id) }
        .task(id: "\(k)-\(steps.count)") {
            guard k < steps.count, let L else { return }
            let lesson = id, step = steps[k]
            // reading steps count as read when opened (lsMarkRead)
            model.editPython { $0.markCourseRead(lesson, step) }
            // the mentor sees the lesson's step and what was typed in it
            let html = step["html"]?.string ?? ""
            let text = html.isEmpty ? [JS.text(step["text"]), JS.text(step["input"]), JS.text(step["output"])].filter { !$0.isEmpty }.joined(separator: "\n\n")
                : RichText.textContent(html)
            model.screen = TutorContext(course: "py", place: "Урок \(JS.text(L["num"])) «\(JS.text(L["title"]))» · шаг \(k + 1) из \(steps.count)", kind: "step",
                                        page: "Курс «Поколение Python», раздел «\(JS.text(L["section"]))». Шаг: \(JS.text(step["title"]))\n\n\(text)".jsPrefix(7700))
            let sid = JS.text(step["id"])
            let app = model
            model.screenWork = { [weak app] in
                guard let c = app?.pythonCourse else { return "" }
                let code = JS.text(c.courseRecord(lesson, sid)["code"])
                return code.isEmpty ? "" : "Мой код:\n" + code
            }
        }
        .onDisappear { model.screen = TutorContext(); model.screenWork = { "" } }
    }
}

/// One step of a course lesson.
struct CourseStepView: View {
    @Environment(AppModel.self) private var model
    let lesson: String
    let s: JSONValue
    @State private var picked: [Int] = []
    @State private var order: [Int] = []
    @State private var pairs: [Int?] = []
    @State private var blanks: [String] = []
    @State private var table: [[Int]] = []
    @State private var text = ""
    @State private var code = ""
    @State private var loaded = false
    @State private var debounce = Debounce()
    @State private var ownIn = ""
    @State private var ownOut = ""
    @State private var output: RunOutput?

    var type: String { s["type"]?.string ?? "" }
    var sid: String { JS.text(s["id"]) }

    var body: some View {
        let rec = model.pythonCourse.courseRecord(lesson, sid)
        VStack(alignment: .leading, spacing: 14) {
            Text(JS.text(s["title"])).font(.title2.weight(.bold)).fixedSize(horizontal: false, vertical: true)
            content(rec: rec)
            if let link = s["link"]?.string, let u = URL(string: link), u.scheme == "https", type != "html" {
                Link(destination: u) { Label("Этот вопрос на Stepik", systemImage: "arrow.up.right.square") }.font(.caption)
            }
        }
        .onAppear { load(rec) }
    }

    func load(_ rec: JSONValue) {
        guard !loaded else { return }
        let saved = model.pythonCourse.courseSaved(lesson, sid)
        let items = s["items"]?.array?.count ?? 0
        let savedInts = saved?.array?.compactMap { $0.int } ?? []
        picked = type == "choice" && !JS.truthy(s["html"]) ? (Int(JS.text(rec["code"])).map { [$0] } ?? []) : savedInts
        order = savedInts.count == items && items > 0 ? savedInts : Array(0..<items)
        let first = s["first"]?.array?.count ?? 0
        pairs = saved?.array?.count == first ? saved!.array!.map { $0.int } : Array(repeating: nil, count: first)
        let nb = s["blanks"]?.array?.count ?? 0
        blanks = saved?.array?.count == nb ? saved!.array!.map { JS.text($0) } : Array(repeating: "", count: nb)
        let rows = s["rows"]?.array?.count ?? 0
        table = saved?.array?.count == rows ? saved!.array!.map { ($0.array ?? []).compactMap(\.int) } : Array(repeating: [], count: rows)
        text = type == "input" || type == "predict" ? JS.text(rec["code"]) : ""
        code = rec["code"]?.string ?? JS.text(s["starter"])
        let tests = s["tests"]?.array ?? []
        ownIn = JS.text((tests.first { JS.truthy($0["shown"]) } ?? tests.first)?["in"])
        loaded = true
    }

    @ViewBuilder
    func content(rec: JSONValue) -> some View {
        let html = s["html"]?.string ?? ""
        switch type {
        case "html", "theory":
            RichBlocksView(blocks: RichText.html(html))
            if let t = s["text"]?.string { Paras(text: t) }
        case "playground":
            Note { Text("Песочница для срезов строк появится вместе с запуском Python на телефоне. Шаг засчитан как прочитанный.") }
        case "predict":
            Text("Что выведет программа? Запиши вывод точно, как он появится.")
            CodeBlock(code: JS.text(s["code"]))
            answerField(rec: rec, placeholder: "Вывод программы…")
            verdict(rec: rec, explain: JS.text(s["explain"]), right: nil)
        case "input":
            RichBlocksView(blocks: RichText.html(html))
            answerField(rec: rec, placeholder: JS.truthy(s["numeric"]) ? "Число…" : "Ответ…")
            verdict(rec: rec, explain: "", right: JS.truthy(rec["ok"]) ? "Ответ: " + PythonCourse.plain(s["answer"] ?? .string("")) : nil)
        case "task":
            courseTask(rec: rec, html: html)
        case "choice" where html.isEmpty:
            MDText(text: JS.text(s["question"]))
            options(code: true)
            checkButton
            verdict(rec: rec, explain: JS.text(s["explain"]), right: nil)
        default:
            if !html.isEmpty { RichBlocksView(blocks: RichText.html(html)) }
            quiz
            checkButton
            if type == "survey" {
                if JS.truthy(rec["n"]) { Note(tint: Palette.ok) { Text("Ответ сохранён. Это опрос: верного ответа нет.") } }
            } else {
                verdict(rec: rec, explain: "", right: type == "fill-blanks" && JS.truthy(rec["ok"])
                        ? "Ответы: " + (s["blanks"]?.array ?? []).map { PythonCourse.plain($0.array?.first ?? .string("")) }.joined(separator: ", ") + "." : nil)
            }
        }
    }

    var checkButton: some View {
        Button(type == "survey" ? "Ответить" : "Проверить") { check() }.buttonStyle(PillButtonStyle(primary: true))
    }

    func answerField(rec: JSONValue, placeholder: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField(placeholder, text: $text, axis: .vertical)
                .lineLimit(1...8)
                .font(.system(.body, design: .monospaced))
                .autocorrectionDisabled().textInputAutocapitalization(.never)
                .textFieldStyle(.roundedBorder)
            checkButton
        }
    }

    @ViewBuilder
    func verdict(rec: JSONValue, explain: String, right: String?) -> some View {
        if JS.truthy(rec["n"]) {
            if JS.truthy(rec["ok"]) {
                Note(tint: Palette.ok) {
                    Text(attributed([Inline("Верно. ", bold: true)] + RichText.markdown(explain)))
                    if let right { Text(right).font(.system(.body, design: .monospaced)) }
                }
            } else {
                Note(tint: Palette.bad) { Text(QuestionStep.wrongText) }
            }
        }
    }

    @ViewBuilder
    var quiz: some View {
        switch type {
        case "choice", "survey":
            if JS.truthy(s["multiple"]) { Text("Верных вариантов может быть несколько.").font(.caption).foregroundStyle(Palette.muted) }
            options(code: false)
        case "sorting":
            Text("Расставь по порядку кнопками ↑ и ↓.").font(.caption).foregroundStyle(Palette.muted)
            let items = s["items"]?.array ?? []
            ForEach(Array(order.enumerated()), id: \.offset) { pos, item in
                HStack {
                    Text(attributed(RichText.inlineHTML(item < items.count ? JS.text(items[item]) : ""))).frame(maxWidth: .infinity, alignment: .leading)
                    Button { move(pos, -1) } label: { Image(systemName: "arrow.up") }.buttonStyle(.bordered).disabled(pos == 0).accessibilityLabel("Выше")
                    Button { move(pos, 1) } label: { Image(systemName: "arrow.down") }.buttonStyle(.bordered).disabled(pos == order.count - 1).accessibilityLabel("Ниже")
                }
                .padding(10)
                .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
            }
        case "matching":
            Text("Для каждого элемента слева выбери пару справа.").font(.caption).foregroundStyle(Palette.muted)
            let first = s["first"]?.array ?? [], second = (s["second_text"]?.array ?? []).map { JS.text($0) }
            ForEach(Array(first.enumerated()), id: \.offset) { k, f in
                VStack(alignment: .leading, spacing: 6) {
                    Text(attributed(RichText.inlineHTML(JS.text(f))))
                    Picker("Пара", selection: Binding(get: { k < pairs.count ? pairs[k] ?? -1 : -1 }, set: { v in if k < pairs.count { pairs[k] = v < 0 ? nil : v } })) {
                        Text("—").tag(-1)
                        ForEach(Array(second.enumerated()), id: \.offset) { j, t in Text(t).tag(j) }
                    }
                    .pickerStyle(.menu)
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
            }
        case "fill-blanks":
            let parts = s["parts"]?.array ?? []
            let inputs = parts.enumerated().filter { $0.element["t"]?.string != "text" }.map { $0.offset }
            ForEach(Array(parts.enumerated()), id: \.offset) { j, p in
                if p["t"]?.string == "text" {
                    RichBlocksView(blocks: RichText.html(JS.text(p["html"])))
                } else {
                    let b = inputs.firstIndex(of: j) ?? 0
                    let opts = (p["options"]?.array ?? []).map { JS.text($0) }
                    let binding = Binding(get: { b < blanks.count ? blanks[b] : "" }, set: { v in if b < blanks.count { blanks[b] = v } })
                    if opts.isEmpty {
                        TextField("пропуск \(b + 1)", text: binding).textFieldStyle(.roundedBorder)
                            .font(.system(.body, design: .monospaced)).autocorrectionDisabled().textInputAutocapitalization(.never)
                    } else {
                        Picker("Пропуск \(b + 1)", selection: binding) {
                            Text("—").tag("")
                            ForEach(opts, id: \.self) { Text($0).tag($0) }
                        }
                        .pickerStyle(.menu)
                    }
                }
            }
        case "table":
            let cols = (s["cols"]?.array ?? []).map { JS.text($0) }, rows = s["rows"]?.array ?? []
            let multi = JS.truthy(s["checkbox"])
            ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
                VStack(alignment: .leading, spacing: 6) {
                    Text(attributed(RichText.inlineHTML(JS.text(row)))).font(.subheadline.weight(.semibold))
                    FlowLayout(spacing: 8) {
                        ForEach(Array(cols.enumerated()), id: \.offset) { c, col in
                            let on = r < table.count && table[r].contains(c)
                            Button {
                                guard r < table.count else { return }
                                if multi { if on { table[r].removeAll { $0 == c } } else { table[r].append(c) } } else { table[r] = [c] }
                            } label: {
                                Label(RichText.plain(RichText.html(col)), systemImage: multi ? (on ? "checkmark.square.fill" : "square") : (on ? "largecircle.fill.circle" : "circle"))
                                    .font(.subheadline)
                            }
                            .buttonStyle(.bordered)
                            .tint(on ? Palette.ok : Palette.accent)
                        }
                    }
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
            }
        default:
            EmptyView()
        }
    }

    func options(code: Bool) -> some View {
        let opts = s["options"]?.array ?? []
        let multi = JS.truthy(s["multiple"])
        return VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(opts.enumerated()), id: \.offset) { j, o in
                let on = picked.contains(j)
                Button {
                    if multi { if on { picked.removeAll { $0 == j } } else { picked.append(j) } } else { picked = [j] }
                } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: multi ? (on ? "checkmark.square.fill" : "square") : (on ? "largecircle.fill.circle" : "circle"))
                            .foregroundStyle(on ? Palette.accent : Palette.muted)
                        if code { Text(JS.text(o)).font(.system(.body, design: .monospaced)) }
                        else { Text(attributed(RichText.inlineHTML(JS.text(o)))) }
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(Palette.ink)
                    .padding(10)
                    .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
        }
    }

    func move(_ pos: Int, _ dir: Int) {
        let j = pos + dir
        guard j >= 0, j < order.count else { return }
        order.swapAt(pos, j)
    }

    func check() {
        let answer: PythonCourse.CourseAnswer
        switch type {
        case "sorting": answer = .order(order)
        case "matching": answer = .pairs(pairs)
        case "fill-blanks": answer = .blanks(blanks)
        case "table": answer = .table(table)
        case "input", "predict": answer = .text(text)
        default: answer = .options(picked.sorted())
        }
        let (l, step) = (lesson, s)
        if case .refused(let why) = model.editPython({ $0.answerCourse(l, step, answer) }) { model.notice = why }
    }

    // MARK: a task of the course

    /// lsCheck(): the tests with the site's harness; the try is recorded as the site records it
    func checkCourseTask() {
        let (l, step, src) = (lesson, s, code)
        let id = sid
        model.editPython { $0.setCourseCode(l, id, src) }
        Task {
            guard let r = await model.runPython(PyJobs.courseTest(step, code: src), limit: PyJobs.courseLimit(step), show: { output = $0 }) else { return }
            model.editPython { $0.recordCourseRun(l, id, code: src, allPassed: r.allPassed) }
            if r.timeout { output = .message("Время вышло: скорее всего, бесконечный цикл или лишний input().", ok: false) }
            else if let f = r.fatal { output = .message(f, ok: false) }
            else { output = .tests(r, solvedNote: "Задача решена!") }
        }
    }

    /// lsRun(): the code with the learner's own input, compared with the expected output when it is given
    func runCourseTask() {
        let (l, id, src, input, want) = (lesson, sid, code, ownIn, ownOut)
        model.editPython { $0.setCourseCode(l, id, src) }
        Task {
            guard let r = await model.runPython(PyJobs.courseRun(code: src, stdin: input), limit: PyJobs.courseRunLimit, show: { output = $0 }) else { return }
            if r.timeout { output = .message("Время вышло: код работает дольше 6 секунд. Возможно, бесконечный цикл или input() ждёт строку, которой нет в своём вводе.", ok: false) }
            else if let f = r.fatal { output = .message(f, ok: false) }
            else { output = .run(r, want: want) }
        }
    }

    @ViewBuilder
    func courseTask(rec: JSONValue, html: String) -> some View {
        let hints = (s["hints"]?.array ?? []).map { JS.text($0) }
        let h = Int(JS.number(rec["h"]).isNaN ? 0 : JS.number(rec["h"]))
        HStack {
            if JS.truthy(rec["ok"]) { Label("решена", systemImage: "checkmark").font(.caption.weight(.semibold)).foregroundStyle(Palette.ok) }
            else if JS.truthy(rec["n"]) { Text("попыток: \(Int(JS.number(rec["n"])))").font(.caption).foregroundStyle(Palette.muted) }
        }
        if html.isEmpty { Paras(text: JS.text(s["text"])) } else { RichBlocksView(blocks: RichText.html(html)) }
        Text("Напиши программу").font(.headline)
        CodeEditor(text: $code)
            .frame(minHeight: 220)
            .onChange(of: code) { _, v in
                guard loaded else { return }
                let (l, sid) = (lesson, self.sid)
                debounce.run { model.editPython { $0.setCourseCode(l, sid, v) } }
            }
        let tests = s["tests"]?.array ?? []
        if !(html.range(of: "<table", options: .caseInsensitive) != nil) {
            ForEach(Array(tests.filter { JS.truthy($0["shown"]) }.enumerated()), id: \.offset) { k, x in
                VStack(alignment: .leading, spacing: 4) {
                    Text("Тест \(k + 1)").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                    Text("Ввод").font(.caption2).foregroundStyle(Palette.muted)
                    Text(showIn(JS.text(x["in"]))).font(.system(.footnote, design: .monospaced))
                    Text("Вывод").font(.caption2).foregroundStyle(Palette.muted)
                    Text(JS.text(x["out"])).font(.system(.footnote, design: .monospaced))
                }
                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
            }
        }
        if rec["sp"] == .bool(true) && rec["code"] == nil {
            Note(tint: Palette.ok) { Text("Засчитано: пройдено на Stepik. Можно решить здесь ещё раз — для практики.") }
        }
        DisclosureGroup("Свой ввод для кнопки «Запустить»") {
            VStack(alignment: .leading, spacing: 6) {
                TextField("Ввод", text: $ownIn, axis: .vertical).lineLimit(1...6)
                TextField("Ожидаемый вывод (если заполнить, сравню)", text: $ownOut, axis: .vertical).lineLimit(1...6)
            }
            .font(.system(.body, design: .monospaced))
            .autocorrectionDisabled().textInputAutocapitalization(.never).textFieldStyle(.roundedBorder)
            .padding(.top, 6)
        }
        .font(.subheadline)
        HStack(spacing: 8) {
            Button("Отправить на проверку") { checkCourseTask() }.buttonStyle(PillButtonStyle(primary: true))
            Button { runCourseTask() } label: { Label("Запустить", systemImage: "play") }.buttonStyle(PillButtonStyle())
        }
        .disabled(model.runner.busy)
        if let output {
            RunOutputView(output: output, tests: tests) { x, r in
                [("ввод", showIn(JS.text(x["in"]))), ("ожидалось", JS.text(x["out"])), ("получено", r.got.isEmpty ? "(пусто)" : r.got)]
            }
        }
        let tried = JS.truthy(rec["n"])
        // lsTaskHtml(): a lesson's own hints, or — without them — H1–H4 from the AI mentor; H4 opens the solution
        let ai = hints.isEmpty && model.aiOn && !JS.truthy(rec["ok"])
        let aiH = model.pythonCourse.courseAIHints(lesson, sid)
        ForEach(Array(hints.prefix(min(h, 3)).enumerated()), id: \.offset) { k, t in
            Note { Text(attributed([Inline("Подсказка \(k + 1). ", bold: true)] + RichText.markdown(t))) }
        }
        if hints.isEmpty { ForEach(Array(aiH.prefix(min(h, 4)).enumerated()), id: \.offset) { k, t in AIHintNote(level: k + 1, text: t) } }
        if h < 4 && !ai && (!hints.isEmpty || tried) {
            Button(h < hints.count ? "Подсказка · H\(h + 1)" : "H4 · Решение") {
                let (l, step) = (lesson, s)
                if case .refused(let why) = model.editPython({ $0.courseHint(l, step) }) { model.notice = why }
            }
            .buttonStyle(.bordered)
            .disabled(!tried)
            if !tried { Text("Подсказки откроются после своей попытки.").font(.caption).foregroundStyle(Palette.muted) }
        }
        if ai && h < 4, let L = model.courseLessons[lesson] {
            let (l, step, sid) = (lesson, s, self.sid)
            HintChat(level: h + 1, locked: !tried, request: {
                model.pythonCourse.courseHintBody(L, step, level: h + 1, code: code, output: output?.plainText ?? "")
            }, done: { text, level in model.editPython { $0.recordCourseHint(l, sid, level: level, text: text) } })
            .id("\(lesson):\(sid)-\(h)")
        }
        if h >= 4, let sol = s["solution"]?.string, !sol.isEmpty {
            SolutionBox(title: aiH.count >= 4 ? "Эталонное решение" : "H4 · Решение", code: sol, open: aiH.count < 4,
                        warn: aiH.count >= 4 ? "Сначала собери решение сам по разбору H4. Подглядел — закрой и напиши заново своими словами."
                            : "Закрой решение и напиши заново своими словами.")
        }
        if let L = model.courseLessons[lesson] {
            AICheckBox(key: PythonCourse.courseAIKey(lesson, sid)) { model.pythonCourse.aiCourseBody(L, s, current: code) }
        }
    }
}

/// the solution of a course task, under its heading (open at once when there was no AI walkthrough)
struct SolutionBox: View {
    let title: String
    let code: String
    let open: Bool
    let warn: String
    @State private var shown: Bool?

    var body: some View {
        DisclosureGroup(title, isExpanded: Binding(get: { shown ?? open }, set: { shown = $0 })) {
            VStack(alignment: .leading, spacing: 8) {
                CodeBlock(code: code)
                Note(tint: Palette.now) { Text(warn) }
            }
            .padding(.top, 8)
        }
        .padding(12)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14))
    }
}
