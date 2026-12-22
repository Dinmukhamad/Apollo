import ApolloCore
import SwiftUI

/// One step of a day, by its kind.
struct StepContent: View {
    @Environment(AppModel.self) private var model
    let n: Int
    let i: Int
    let step: LessonStep

    var body: some View {
        let L = model.pythonCourse.lessonData(n, i) ?? .emptyObject
        VStack(alignment: .leading, spacing: 16) {
            switch step.key {
            case "warm": WarmStep(n: n, i: i, L: L)
            case "theory": TheoryStep(L: L)
            case "stepik": CourseLessonsStep(n: n, i: i, L: L)
            case "project", "boss": ProjectStep(n: n, i: i, L: L)
            case "iv": InterviewStep(n: n, i: i, L: L)
            case "log": JournalStep(n: n, i: i)
            default:
                if let q = step.question { QuestionStep(n: n, i: i, k: q, L: L) }
                else if let t = step.task { TaskStep(n: n, i: i, t: t, name: step.name) }
                else { Text(step.name).font(.title2.weight(.bold)) }
            }
        }
    }
}

struct StepTitle: View {
    let text: String
    var eyebrow: String? = nil
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let eyebrow { Text(eyebrow).font(.caption.weight(.semibold)).foregroundStyle(Palette.muted) }
            if !text.isEmpty { Text(text).font(.title2.weight(.bold)).fixedSize(horizontal: false, vertical: true) }
        }
    }
}

/// paras() of the site: paragraphs, and lists where a paragraph starts with «- »
struct Paras: View {
    let text: String
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(text.components(separatedBy: "\n\n").enumerated()), id: \.offset) { _, p in
                if p.hasPrefix("- ") {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(p.components(separatedBy: "\n").enumerated()), id: \.offset) { _, x in
                            HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•").foregroundStyle(Palette.muted); MDText(text: String(x.dropFirst(2))) }
                        }
                    }
                } else {
                    MDText(text: p)
                }
            }
        }
    }
}

/// A text field kept with the records while it is typed (warm-up answers, interview answers).
struct NotesEditor: View {
    let title: String
    let initial: String
    var placeholder = ""
    let save: (String) -> Void
    @State private var text = ""
    @State private var loaded = false
    @State private var debounce = Debounce()

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.subheadline.weight(.semibold))
            TextEditor(text: $text)
                .frame(minHeight: 120)
                .padding(8)
                .scrollContentBackground(.hidden)
                .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12))
                .overlay(alignment: .topLeading) {
                    if text.isEmpty { Text(placeholder).foregroundStyle(Palette.muted).padding(16).allowsHitTesting(false) }
                }
                .onChange(of: text) { _, v in if loaded { debounce.run { save(v) } } }
        }
        .onAppear { if !loaded { text = initial; loaded = true } }
        .onDisappear { if loaded && text != initial { save(text) } }
    }
}

// MARK: - warm-up and notes

struct WarmStep: View {
    @Environment(AppModel.self) private var model
    let n: Int, i: Int
    let L: JSONValue

    var body: some View {
        let id = PythonCourse.dkey(n, i)
        StepTitle(text: "Разминка")
        Note {
            if let s = L["subtitle"]?.string, !s.isEmpty { Text(attributed(RichText.markdown(s + "."))).bold() }
            Text(attributed([Inline("Цель дня: ", bold: true)] + RichText.markdown(JS.text(L["goal"]))))
            Text(attributed([Inline("Результат дня: ", bold: true)] + RichText.markdown(JS.text(L["artifact"]))))
        }
        Tile {
            Label("Три вопроса перед началом", systemImage: "arrow.counterclockwise").font(.headline)
            ForEach(Array((L["recall"]?.array ?? []).enumerated()), id: \.offset) { k, q in
                HStack(alignment: .firstTextBaseline, spacing: 8) { Text("\(k + 1).").monospacedDigit(); MDText(text: JS.text(q)) }
            }
            Text("Сначала ответ по памяти. Если ответа нет, запиши вопрос и вернись к нему после практики.").font(.caption).foregroundStyle(Palette.muted)
        }
        NotesEditor(title: "Твои ответы или предположения", initial: JS.text(model.pythonState?["notes"]?["recall"]?[id]),
                    placeholder: "Сначала по памяти…") { v in model.editPython { $0.setRecall(n, i, v) } }
        AICheckBox(key: id + ":warm") { model.pythonCourse.aiWarmBody(n, i) }
    }
}

struct TheoryStep: View {
    let L: JSONValue

    var body: some View {
        StepTitle(text: "Конспект")
        ForEach(Array((L["notes"]?.array ?? []).enumerated()), id: \.offset) { _, b in NoteBlockView(b: b) }
        if let pit = L["pitfalls"]?.array, !pit.isEmpty {
            Tile {
                Label("Частые ошибки", systemImage: "ladybug").font(.headline)
                ForEach(Array(pit.enumerated()), id: \.offset) { _, x in
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Image(systemName: "xmark").foregroundStyle(Palette.bad).font(.caption); MDText(text: JS.text(x)) }
                }
            }
        }
        if let cheat = L["cheat"]?.array, !cheat.isEmpty {
            Tile {
                Label("Шпаргалка", systemImage: "list.bullet.rectangle").font(.headline)
                ForEach(Array(cheat.enumerated()), id: \.offset) { _, row in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(JS.text(row.array?.first)).font(.system(.callout, design: .monospaced))
                        MDText(text: JS.text(row.array?.dropFirst().first), font: .subheadline).foregroundStyle(Palette.muted)
                    }
                    Divider()
                }
            }
        }
        if let res = L["resources"]?.array, !res.isEmpty {
            Text("Что открыть сегодня").font(.headline)
            Text("Выбирай ресурс под конкретный вопрос. Весь справочник читать подряд не нужно.").font(.caption).foregroundStyle(Palette.muted)
            ForEach(Array(res.enumerated()), id: \.offset) { _, r in
                Tile {
                    Chip(text: JS.text(r["kind"]))
                    Text(JS.text(r["title"])).font(.headline)
                    MDText(text: JS.text(r["read"]), font: .subheadline)
                    Text(attributed([Inline("После чтения: ", bold: true)] + RichText.markdown(JS.text(r["action"])))).font(.subheadline)
                    if let u = URL(string: JS.text(r["url"])), u.scheme == "https" {
                        Link(destination: u) { Label("Открыть", systemImage: "arrow.up.right.square") }.font(.subheadline.weight(.semibold))
                    }
                }
            }
        }
    }
}

/// a block of the notes: h, p, ul, code, tip, warn
struct NoteBlockView: View {
    let b: JSONValue
    @State private var shown = false

    var body: some View {
        if let h = b["h"] {
            Text(attributed(RichText.markdown(JS.text(h)))).font(.title3.weight(.bold)).padding(.top, 4)
        } else if let p = b["p"] {
            MDText(text: JS.text(p))
        } else if let code = b["code"] {
            if JS.truthy(b["predict"]) && !shown {
                CodeBlock(code: JS.text(code))
                Button("Сначала предскажи вывод, потом покажи его") { shown = true }.buttonStyle(.bordered).font(.subheadline)
            } else {
                CodeBlock(code: JS.text(code), out: b["out"]?.string, err: b["err"]?.string)
            }
        } else if let ul = b["ul"]?.array {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(ul.enumerated()), id: \.offset) { _, x in
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•").foregroundStyle(Palette.muted); MDText(text: JS.text(x)) }
                }
            }
        } else if let tip = b["tip"] {
            Note { MDText(text: JS.text(tip), font: .subheadline) }
        } else if let warn = b["warn"] {
            Note(tint: Palette.now) { MDText(text: JS.text(warn), font: .subheadline) }
        }
    }
}

// MARK: - test questions

struct QuestionStep: View {
    @Environment(AppModel.self) private var model
    let n: Int, i: Int, k: Int
    let L: JSONValue
    @State private var picked: Set<Int> = []
    @State private var text = ""
    @State private var lastWrong = false

    static let wrongText = "Неверно. Подумай ещё и попробуй снова: правильный ответ и объяснение откроются после верного решения."

    var body: some View {
        let course = model.pythonCourse
        let quiz = L["quiz"]?.array ?? []
        let x = k < quiz.count ? quiz[k] : .emptyObject
        let id = PythonCourse.dkey(n, i)
        let marks = course.quizMarks(n, id)
        let s = k < marks.count ? marks[k] : 0
        let done = s == 1 || s == 2
        let kind = x["t"]?.string ?? "one"
        let answers = x["a"]?.array ?? []
        let right: (Int) -> Bool = { j in kind == "one" ? Double(j) == JS.number(x["a"]) : answers.contains(.number(Double(j))) }
        let multi = PythonCourse.plain(answers.first ?? .string("")).contains("\n")
        StepTitle(text: "", eyebrow: "Тест · вопрос \(k + 1) из \(quiz.count)")
        MDText(text: JS.text(x["q"]))
        if let code = x["code"]?.string, !code.isEmpty { CodeBlock(code: code) }
        Tile {
            Text(kind == "out" ? "Что выведет программа?" : kind == "many" ? "Выбери все подходящие ответы из списка" : "Выбери один вариант из списка")
                .font(.headline)
            if kind == "out" {
                if done {
                    Text(PythonCourse.plain(answers.first ?? .string(""))).font(.system(.body, design: .monospaced))
                } else if multi {
                    TextEditor(text: $text).font(.system(.body, design: .monospaced)).frame(minHeight: 90)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                        .scrollContentBackground(.hidden).padding(6).background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
                } else {
                    TextField("Напиши ответ здесь…", text: $text).font(.system(.body, design: .monospaced))
                        .autocorrectionDisabled().textInputAutocapitalization(.never).textFieldStyle(.roundedBorder)
                }
            } else {
                ForEach(Array((x["opts"]?.array ?? []).enumerated()), id: \.offset) { j, o in
                    let on = done ? right(j) : picked.contains(j)
                    Button {
                        guard !done else { return }
                        if kind == "many" { if picked.contains(j) { picked.remove(j) } else { picked.insert(j) } } else { picked = [j] }
                    } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Image(systemName: kind == "many" ? (on ? "checkmark.square.fill" : "square") : (on ? "largecircle.fill.circle" : "circle"))
                                .foregroundStyle(done && right(j) ? Palette.ok : on ? Palette.accent : Palette.muted)
                            MDText(text: JS.text(o)).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                        }
                        .padding(10)
                        .background(done && right(j) ? Palette.ok.opacity(0.12) : Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                    .disabled(done)
                }
            }
            if done {
                Note(tint: Palette.ok) { Text(attributed([Inline("Верно! ", bold: true)] + RichText.markdown(JS.text(x["why"])))) }
            } else if s == 3 || lastWrong {
                Note(tint: Palette.bad) { Text(Self.wrongText) }
            }
            if !done {
                Button("Отправить на проверку") { check() }.buttonStyle(PillButtonStyle(primary: true))
            }
        }
        let ok = marks.filter { $0 == 1 || $0 == 2 }.count
        let best = JS.number(course.quizRecord(n, i)?["best"])
        HStack {
            Text(done ? "✓ Получен 1 балл" : "1 балл за решение").font(.subheadline).foregroundStyle(done ? Palette.ok : Palette.muted)
            Spacer()
            Text("Тест: верно \(ok) из \(quiz.count) · \((best.isNaN ? 0 : best) >= 80 ? "засчитан" : "засчитывается от 80%")")
                .font(.caption).foregroundStyle(Palette.muted)
        }
    }

    func check() {
        let (wk, dn, di, typed, chosen) = (self.k, self.n, self.i, self.text, Array(self.picked).sorted())
        let r = model.editPython { $0.answerQuestion(dn, di, wk, text: typed, picked: chosen) }
        switch r {
        case .refused(let why): model.notice = why
        case .wrong: lastWrong = true
        case .right: lastWrong = false
        }
    }
}

// MARK: - tasks

struct TaskStep: View {
    @Environment(AppModel.self) private var model
    let n: Int, i: Int
    let t: JSONValue
    let name: String
    @State private var code = ""
    @State private var answer = ""
    @State private var loaded = false
    @State private var verdict: String?
    @State private var debounce = Debounce()
    @State private var stdin = ""
    @State private var output: RunOutput?

    static let levelNames = [1: "Лёгкая", 2: "Средняя", 3: "Сложная"]
    static let hintNames = PythonCourse.hintNames

    var body: some View {
        let course = model.pythonCourse
        let tid = PythonCourse.taskId(n, i, t)
        let rec = course.taskRecord(n, i, t)
        let attempts = Int(JS.number(rec?["attempts"]).isNaN ? 0 : JS.number(rec?["attempts"]))
        let hint = JS.truthy(rec?["hint"]) ? JS.text(rec?["hint"]) : "H0"
        let shown = PythonCourse.hintOrder.firstIndex(of: hint) ?? 0
        let passed = JS.truthy(rec?["passed"])
        let kind = t["kind"]?.string ?? "fn"
        let hints = (t["hints"]?.array ?? []).map { JS.text($0) }
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Text(t["id"] == .string("p") ? "Проверка проекта" : name.components(separatedBy: " · ").first ?? name)
                    .font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                if let l = t["level"]?.int, let lv = Self.levelNames[l] {
                    Text(lv).font(.caption2.weight(.semibold)).padding(.horizontal, 8).padding(.vertical, 3)
                        .background((l == 3 ? Palette.bad : l == 2 ? Palette.now : Palette.ok).opacity(0.15), in: Capsule())
                }
                Spacer()
                if passed {
                    Label("решена \(hint == "H0" ? "без подсказок" : "с " + hint)", systemImage: "checkmark").font(.caption.weight(.semibold)).foregroundStyle(Palette.ok)
                } else if attempts > 0 {
                    Text("попыток: \(attempts)").font(.caption).foregroundStyle(Palette.muted)
                }
            }
            StepTitle(text: JS.text(t["title"]))
            Paras(text: JS.text(t["text"]))
            if let input = t["input"]?.string, !input.isEmpty {
                Text(kind == "fn" ? "Аргументы" : "Формат входных данных").font(.headline); MDText(text: input)
            }
            if let output = t["output"]?.string, !output.isEmpty {
                Text(kind == "fn" ? "Результат" : "Формат выходных данных").font(.headline); MDText(text: output)
            }
            if kind == "answer" {
                ForEach(Array((t["snippets"]?.array ?? []).enumerated()), id: \.offset) { _, s in CodeBlock(code: JS.text(s["code"])) }
                Tile {
                    Text(JS.text(t["field"]).isEmpty ? "Напиши ответ" : JS.text(t["field"])).font(.headline)
                    TextEditor(text: $answer).font(.system(.body, design: .monospaced)).frame(minHeight: 100)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                        .scrollContentBackground(.hidden).padding(6).background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
                        .onChange(of: answer) { _, v in if loaded { saveCode(v) } }
                    Button("Отправить на проверку") { checkAnswer() }.buttonStyle(PillButtonStyle(primary: true))
                    if let verdict { Note(tint: passed ? Palette.ok : Palette.bad) { Text(verdict) } }
                }
            } else {
                testsTable(kind: kind)
                VStack(alignment: .leading, spacing: 8) {
                    Text(kind == "sql" ? "Напиши SQL" : "Напиши программу").font(.headline)
                    Text(kind == "sql" ? "Для каждого теста создаётся новая база SQLite с таблицами из примера, затем выполняется твой SQL."
                         : kind == "fn" ? "Проверка сама вызывает функцию \(JS.text(t["fn"])) с разными аргументами: вызывать её и читать input() не нужно."
                         : "Тестируется через stdin → stdout: читай данные через input() без текста-подсказки, результат выводи через print().")
                        .font(.caption).foregroundStyle(Palette.muted)
                    CodeEditor(text: $code)
                        .frame(minHeight: 220)
                        .onChange(of: code) { _, v in if loaded { saveCode(v) } }
                    if kind == "io" {
                        DisclosureGroup("Свой ввод для кнопки «Запустить»") {
                            TextField("Каждая строка — один вызов input()", text: $stdin, axis: .vertical)
                                .lineLimit(2...6).font(.system(.body, design: .monospaced))
                                .autocorrectionDisabled().textInputAutocapitalization(.never).textFieldStyle(.roundedBorder)
                                .padding(.top, 6)
                        }
                        .font(.subheadline)
                    }
                    HStack(spacing: 8) {
                        Button("Отправить на проверку") { checkTask() }.buttonStyle(PillButtonStyle(primary: true))
                        Button { runTask() } label: { Label("Запустить", systemImage: "play") }.buttonStyle(PillButtonStyle())
                    }
                    .disabled(model.runner.busy)
                    if let output {
                        RunOutputView(output: output, tests: t["tests"]?.array ?? []) { x, res in describe(kind: kind, x, res) }
                    }
                }
            }
            hintsView(hints: hints, shown: shown, attempts: attempts, passed: passed)
            aiHintsView(tid: tid, shown: shown, attempts: attempts, passed: passed)
            solutionView(hint: hint, attempts: attempts)
            AICheckBox(key: tid, project: t["id"] == .string("p")) {
                model.pythonCourse.aiTaskBody(n, i, t, current: kind == "answer" ? answer : code)
            }
            Text(passed ? "✓ Получен 1 балл" : "1 балл за решение").font(.subheadline).foregroundStyle(passed ? Palette.ok : Palette.muted)
        }
        .onAppear {
            guard !loaded else { return }
            let c = model.pythonCourse.code(n, i, t)
            code = c
            answer = model.pythonState?["notes"]?["code"]?[tid]?.string ?? rec?["code"]?.string ?? ""
            stdin = JS.text(t["tests"]?.array?.first?["in"])
            loaded = true
            #if DEBUG
            // simulator screenshots: the reference solution, checked as the learner would check it
            if model.demo, ProcessInfo.processInfo.arguments.contains("-ApolloDemoCheck"), let sol = t["solution"]?["code"]?.string {
                code = sol
                checkTask()
            }
            #endif
        }
        .id(tid)
    }

    func saveCode(_ v: String) {
        let tid = PythonCourse.taskId(n, i, t)
        debounce.run { model.editPython { $0.setCode(tid, v) } }
    }

    /// checkTask(): the tests run with the site's harness; the attempt is recorded as the site records it
    func checkTask() {
        let (dn, di, task, src) = (n, i, t, code)
        let tid = PythonCourse.taskId(n, i, t)
        model.editPython { $0.setCode(tid, src) }
        Task {
            guard let r = await model.runPython(PyJobs.test(task, code: src), limit: PyJobs.testLimit(task), show: { output = $0 }) else { return }
            model.editPython { $0.recordTaskRun(dn, di, task, code: src, allPassed: r.allPassed) }
            if r.allPassed == true { model.projectPassed(dn, di, task, code: src) }
            if r.timeout {
                output = .message("Время вышло: код работает дольше 8 секунд на всех тестах. Скорее всего, цикл не заканчивается.", ok: false)
            } else if let f = r.fatal {
                output = .message(f, ok: false)
            } else {
                output = .tests(r, solvedNote: task["id"] == .string("p")
                    ? "Тесты пройдены. Шаг проекта засчитается, когда ИИ-наставник скажет «верно»."
                    : "Задача решена!")
            }
        }
    }

    /// runTask(): the code with the learner's own input
    func runTask() {
        let (task, src, input) = (t, code, stdin)
        let tid = PythonCourse.taskId(n, i, t)
        model.editPython { $0.setCode(tid, src) }
        Task {
            guard let r = await model.runPython(PyJobs.run(task, code: src, stdin: input), limit: PyJobs.runLimit(task), show: { output = $0 }) else { return }
            if r.timeout { output = .message("Время вышло: код работает дольше 6 секунд. Скорее всего, цикл не заканчивается.", ok: false) }
            else if let f = r.fatal { output = .message(f, ok: false) }
            else { output = .run(r, want: nil) }
        }
    }

    /// what the first failed test shows, by the kind of task
    func describe(kind: String, _ x: JSONValue, _ r: PyResult.Test) -> [(String, String)] {
        switch kind {
        case "sql": return [("ожидалось", JS.text(x["out_view"])), ("получено", r.got.isEmpty ? "—" : r.got)]
        case "io": return [("ввод", showIn(JS.text(x["in"]))), ("ожидалось", JS.text(x["out"])), ("получено", r.got.isEmpty ? "(пусто)" : r.got)]
        default: return [("вызов", "\(JS.text(t["fn"]))(\(JS.text(x["args_repr"])))"), ("ожидалось", JS.text(x["out_repr"])), ("получено", r.got.isEmpty ? "—" : r.got)]
        }
    }

    func checkAnswer() {
        let (dn, di, task, typed) = (self.n, self.i, self.t, self.answer)
        let r = model.editPython { $0.answerTask(dn, di, task, typed) }
        switch r {
        case .refused(let why): model.notice = why
        case .right: verdict = "Верно. Объяснение запиши в журнал."
        case .wrong: verdict = t["mode"]?.string == "keywords"
            ? "Пока не совпало. По одной строке на выражение, в том же порядке; имя ошибки — из последней строки traceback."
            : "Пока не совпало. Сравни ответ построчно: каждая строка вывода — отдельный print."
        }
    }

    @ViewBuilder
    func testsTable(kind: String) -> some View {
        let all = t["tests"]?.array ?? []
        let shownTests = all.contains { JS.truthy($0["shown"]) } ? all.filter { JS.truthy($0["shown"]) } : Array(all.prefix(2))
        let hidden = all.filter { !JS.truthy($0["shown"]) }.count
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(shownTests.enumerated()), id: \.offset) { k, x in
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Тест \(k + 1)").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                        let call = kind == "sql" ? JS.text(x["db_view"]) : kind == "io" ? JS.text(x["in"]) : "\(JS.text(t["fn"]))(\(JS.text(x["args_repr"])))"
                        let want = kind == "sql" ? JS.text(x["out_view"]) : kind == "io" ? JS.text(x["out"]) : JS.text(x["out_repr"])
                        Text(kind == "sql" ? "База" : kind == "io" ? "Входные данные" : "Вызов").font(.caption2).foregroundStyle(Palette.muted)
                        ScrollView(.horizontal, showsIndicators: false) { Text(call.isEmpty ? "(пустая строка)" : call).font(.system(.footnote, design: .monospaced)) }
                        Text(kind == "sql" ? "Ожидаемый результат" : kind == "io" ? "Выходные данные" : "Результат").font(.caption2).foregroundStyle(Palette.muted)
                        ScrollView(.horizontal, showsIndicators: false) { Text(want).font(.system(.footnote, design: .monospaced)) }
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
                }
                if hidden > 0 { Text("Ещё скрытых тестов: \(hidden). Они проверяют граничные случаи.").font(.caption).foregroundStyle(Palette.muted) }
            }
            .padding(.top, 8)
        } label: {
            Text(t["id"] == .string("p") ? "Проверки контракта" : "Тестовые данные").font(.headline)
        }
        .padding(12)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14))
    }

    @ViewBuilder
    func hintsView(hints: [String], shown: Int, attempts: Int, passed: Bool) -> some View {
        if !hints.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    ForEach(Array(hints.prefix(3).enumerated()), id: \.offset) { k, _ in
                        Button("H\(k + 1)") { openHint(k + 1) }
                            .buttonStyle(.bordered)
                            .disabled(attempts == 0 || k + 1 != shown + 1)
                            .accessibilityLabel("Подсказка H\(k + 1): \(Self.hintNames[min(k, 2)])")
                    }
                }
                if attempts == 0 { Text("Подсказки откроются после первой проверки.").font(.caption).foregroundStyle(Palette.muted) }
                ForEach(Array(hints.prefix(min(shown, 3)).enumerated()), id: \.offset) { k, h in
                    Note { Text(attributed([Inline("H\(k + 1) · \(Self.hintNames[min(k, 2)]). ", bold: true)] + RichText.markdown(h))) }
                }
            }
        }
    }

    /// the AI hints of this task (notes.hints) and the hint of the next level (hcHtml), until the task is solved
    @ViewBuilder
    func aiHintsView(tid: String, shown: Int, attempts: Int, passed: Bool) -> some View {
        let ah = model.pythonCourse.aiHints(tid)
        ForEach(Array(ah.prefix(shown).enumerated()), id: \.offset) { k, h in AIHintNote(level: k + 1, text: h) }
        if model.aiOn && !passed && shown < 4 {
            let (dn, di, task) = (n, i, t)
            HintChat(level: shown + 1, locked: attempts == 0, request: {
                model.pythonCourse.taskHintBody(dn, di, task, level: shown + 1, code: task["kind"] == .string("answer") ? answer : code, output: output?.plainText ?? "")
            }, done: { text, level in
                let typed = task["kind"] == .string("answer") ? answer : code
                model.editPython { $0.recordTaskHint(dn, di, task, level: level, text: text, code: typed) }
            })
            .id("\(tid)-\(shown)")
        }
    }

    @ViewBuilder
    func solutionView(hint: String, attempts: Int) -> some View {
        if let sol = t["solution"], JS.truthy(sol) {
            if hint != "H4" {
                let ready = attempts > 0 && (PythonCourse.hintOrder.firstIndex(of: hint) ?? 0) >= 3
                Button("H4 · Решение и разбор") { openHint(4) }.buttonStyle(.bordered).disabled(!ready)
                Text("Разбор откроется после своей проверки и подсказок H1–H3. Просмотр записывается как H4 и не засчитывает решение.")
                    .font(.caption).foregroundStyle(Palette.muted)
            } else {
                DisclosureGroup("H4 · Решение и разбор") {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(Array((sol["steps"]?.array ?? []).enumerated()), id: \.offset) { k, s in
                            HStack(alignment: .firstTextBaseline, spacing: 8) { Text("\(k + 1).").monospacedDigit(); MDText(text: JS.text(s)) }
                        }
                        if let c = sol["code"]?.string { CodeBlock(code: c) }
                        if let a = sol["answer"] { Text("Ответ: " + (a.string ?? a.serialized())).font(.system(.body, design: .monospaced)) }
                        if let c = sol["complexity"]?.string { MDText(text: c, font: .subheadline) }
                        if let r = sol["retry"]?.string { Note(tint: Palette.now) { MDText(text: r, font: .subheadline) } }
                    }
                    .padding(.top, 8)
                }
                .padding(12)
                .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14))
            }
        }
    }

    func openHint(_ level: Int) {
        let (dn, di, task) = (self.n, self.i, self.t)
        let typed = task["kind"] == .string("answer") ? self.answer : self.code
        if case .refused(let why) = model.editPython({ $0.openHint(dn, di, task, level: level, code: typed) }) { model.notice = why }
    }
}

// MARK: - project, interview

struct ProjectStep: View {
    @Environment(AppModel.self) private var model
    let n: Int, i: Int
    let L: JSONValue

    var body: some View {
        let course = model.pythonCourse
        let p = L["project"] ?? .emptyObject
        let id = PythonCourse.dkey(n, i)
        let ticks = model.pythonState?["notes"]?["steps"]?[id]?.array ?? []
        let recovery = PythonCourse.lessonTasks(L).contains { (PythonCourse.hintOrder.firstIndex(of: JS.text(course.taskRecord(n, i, $0)?["hint"])) ?? 0) >= 3 }
        let steps = (p["steps"]?.array ?? []).map { JS.text($0) } + (recovery ? PythonCourse.recoverySteps : [])
        StepTitle(text: JS.text(p["title"]), eyebrow: "Pulse Lite · " + (i == 4 ? "итоговый мини-проект недели" : "шаг проекта, день \(i + 1)"))
        MDText(text: JS.text(p["brief"]))
        Tile {
            Text("Порядок работы").font(.headline)
            ForEach(Array(steps.enumerated()), id: \.offset) { k, s in
                let on = k < ticks.count && JS.truthy(ticks[k])
                Button {
                    model.editPython { $0.setProjectStep(n, i, k, !on) }
                } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: on ? "checkmark.square.fill" : "square").foregroundStyle(on ? Palette.ok : Palette.muted)
                        MDText(text: s).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                    }
                }
                .buttonStyle(.plain)
                .disabled(k >= 12)
            }
            if let deliver = p["deliver"]?.array, !deliver.isEmpty {
                DisclosureGroup("Что положить в папку сдачи") {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(deliver.enumerated()), id: \.offset) { _, x in
                            HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•"); MDText(text: JS.text(x)) }
                        }
                    }
                    .padding(.top, 6)
                }
            }
        }
        if let task = p["task"], JS.truthy(task) {
            TaskStep(n: n, i: i, t: task, name: "Проверка проекта")
        }
    }
}

struct InterviewStep: View {
    @Environment(AppModel.self) private var model
    let n: Int, i: Int
    let L: JSONValue

    var body: some View {
        StepTitle(text: "Собеседование")
        InterviewList(n: n, i: i, L: L)
    }
}

/// the interview questions of the day: answer aloud or in writing first, then open the answer
struct InterviewList: View {
    @Environment(AppModel.self) private var model
    let n: Int, i: Int
    let L: JSONValue

    var body: some View {
        let id = PythonCourse.dkey(n, i)
        Text("Так тему спрашивают на собеседовании junior-разработчика. Сначала ответь сам, потом открывай ответ.")
            .font(.subheadline).foregroundStyle(Palette.muted)
        ForEach(Array((L["interview"]?.array ?? []).enumerated()), id: \.offset) { k, x in
            Tile {
                MDText(text: "\(k + 1). \(JS.text(x["q"]))", font: .headline)
                DisclosureGroup("Ответ") { MDText(text: JS.text(x["a"])).padding(.top, 6) }
            }
        }
        NotesEditor(title: "Твои ответы — коротко, своими словами", initial: JS.text(model.pythonState?["notes"]?["iv"]?[id]),
                    placeholder: "1. …\n2. …") { v in model.editPython { $0.setInterview(n, i, v) } }
        Text("Ответы сохраняются вместе с записями. ИИ-наставник сверит их с ответами курса и скажет, чего не хватает.")
            .font(.caption).foregroundStyle(Palette.muted)
        AICheckBox(key: id + ":iv") { model.pythonCourse.aiInterviewBody(n, i) }
    }
}

// MARK: - the course lessons of weeks 1–6

struct CourseLessonsStep: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    let n: Int, i: Int
    let L: JSONValue

    var body: some View {
        let course = model.pythonCourse
        let nums = (L["stepik"]?.array ?? []).compactMap(\.string)
        let c = course.courseCount(nums)
        let id = PythonCourse.dkey(n, i)
        let day = model.pythonState?["days"]?[id]
        StepTitle(text: "Курс Stepik", eyebrow: "Уроки курса этого дня")
        if model.lessonsIndex == nil { HStack { ProgressView(); Text("Загружаю список уроков…").foregroundStyle(Palette.muted) } }
        ForEach(nums, id: \.self) { num in
            let lid = LessonsIndex.id(num)
            let meta = model.lessonsIndex?.meta[lid]
            let s = course.courseStats([lid])
            Button { router.open(.lesson(lid, 0)) } label: {
                Tile {
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Урок \(num)").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                            Text(meta?.title ?? "").font(.headline).multilineTextAlignment(.leading)
                            Text("задачи \(s.t)\(s.known ? " из \(s.tt)" : "") · вопросы \(s.q)\(s.known ? " из \(s.qt)" : "")")
                                .font(.caption).foregroundStyle(Palette.muted)
                        }
                        Spacer()
                        Image(systemName: s.known && s.solved >= s.total && s.total > 0 ? "checkmark.circle.fill" : "chevron.right")
                            .foregroundStyle(s.known && s.solved >= s.total && s.total > 0 ? Palette.ok : Palette.muted)
                    }
                    if s.known && s.total > 0 { Meter(value: Double(s.solved) / Double(s.total), tint: Palette.ok) }
                }
            }
            .buttonStyle(.plain)
            .disabled(meta == nil)
        }
        if n <= 6, let iv = L["interview"]?.array, !iv.isEmpty {
            Text("Вопросы собеседования").font(.title3.weight(.bold)).padding(.top, 8)
            if !JS.truthy(day?["completed"]) && (!c.known || c.t + c.q < c.tt + c.qt) {
                Note {
                    Label("Вопросы откроются, когда решишь уроки курса этого дня (\(nums.joined(separator: ", "))): \(c.known ? "решено \(c.solved) из \(c.total)" : "загружаю…").", systemImage: "lock")
                }
            } else {
                InterviewList(n: n, i: i, L: L)
            }
        }
    }
}
