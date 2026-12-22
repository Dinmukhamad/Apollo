import ApolloCore
import SwiftUI

/// examHtml(n), the top: the exam made and graded by the AI mentor — or the button to start (retake) it.
struct ExamCard: View {
    @Environment(AppModel.self) private var model
    let n: Int
    @Binding var open: Bool

    var body: some View {
        let course = model.pythonCourse, rules = model.pythonRules
        let ex = course.exam(n), s = model.pythonState?["scores"]?[String(n)], total = rules.scoreTotal(s)
        let ready = rules.completeCount(n) == 5, graded = !JS.text(ex?["res"]?["graded"]).isEmpty
        VStack(alignment: .leading, spacing: 10) {
            if let ex, !graded {
                Label("Экзамен недели · составлен \(fmtDay(JS.text(ex["made"]))) · без подсказок", systemImage: "flag.2.crossed").font(.subheadline.weight(.semibold))
                Text("Задача, код с ошибкой и три вопроса ждут ответа. Когда всё готово — «Сдать экзамен».").font(.caption).foregroundStyle(Palette.muted)
                Button { open = true } label: { Label("Открыть экзамен", systemImage: "arrow.right") }.buttonStyle(PillButtonStyle(primary: true))
            } else {
                if let ex, graded, total != nil {
                    Label("Экзамен сдан \(fmtDay(JS.text(ex["res"]?["graded"]))) · проверил ИИ-наставник", systemImage: "sparkles").font(.subheadline.weight(.semibold))
                    let tl = ex["task"]?["tests"]?.array?.count ?? 0, bl = ex["bug"]?["tests"]?.array?.count ?? 0
                    Text("Задача: тесты \(Self.tests(ex["res"]?["task"], tl)) · исправление ошибки: тесты \(Self.tests(ex["res"]?["bug"], bl)) · решение: \(JS.text(s?["decision"]))")
                        .font(.caption)
                    let fb = JS.text(ex["res"]?["feedback"])
                    if !fb.isEmpty { MentorText(text: fb) }
                    if !JS.text(s?["next"]).isEmpty { Text(attributed([Inline("Дальше: ", bold: true)] + RichText.markdown(JS.text(s?["next"])))).font(.subheadline) }
                } else {
                    Label("Экзамен недели", systemImage: "flag.2.crossed").font(.subheadline.weight(.semibold))
                    Text("ИИ-наставник проведёт экзамен по темам недели: **новая задача** без подсказок, **код с ошибкой** — найти и исправить, и **три вопроса** на объяснение. Баллы по пяти критериям он поставит сам, с учётом журналов недели, и запишет проверку.")
                        .font(.caption).foregroundStyle(Palette.muted)
                }
                Button {
                    Task {
                        await model.examMake(n)
                        if model.pythonCourse.exam(n).map({ JS.text($0["res"]?["graded"]).isEmpty }) == true { open = true }
                    }
                } label: {
                    Label(model.examBusy ? "ИИ-наставник составляет экзамен…" : graded ? "Пересдать — новый экзамен" : "Начать экзамен", systemImage: "flag.2.crossed")
                }
                .buttonStyle(PillButtonStyle(primary: !graded))
                .disabled(!ready || model.examBusy || !model.aiOn)
                if !ready { Text("Откроется, когда засчитаны все пять занятий недели (\(rules.completeCount(n))/5).").font(.caption).foregroundStyle(Palette.muted) }
            }
            if let say = model.examSay[n] { Text(say).font(.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
        }
    }

    static func tests(_ r: JSONValue?, _ total: Int) -> String {
        let v = JS.number(r)
        return v.isNaN || v < 0 ? "не проверено" : "\(Int(v)) из \(total)"
    }
}

/// The exam itself: the task, the bug hunt and the three questions; the tests run here, the AI grades it.
struct ExamView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let n: Int
    @State private var code = ""
    @State private var fix = ""
    @State private var why = ""
    @State private var q = ["", "", ""]
    @State private var taskOut: String?
    @State private var bugOut: String?
    @State private var loaded = false
    @State private var debounce = Debounce()

    var body: some View {
        let ex = model.pythonCourse.exam(n)
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let ex {
                    Text("Экзамен недели · составлен \(fmtDay(JS.text(ex["made"]))) · без подсказок").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                    part("1. Задача: \(JS.text(ex["task"]?["title"]))") {
                        Paras(text: JS.text(ex["task"]?["text"]))
                        CodeEditor(text: $code).frame(minHeight: 200).onChange(of: code) { _, v in save("code", v) }
                        runRow("task", out: taskOut, total: ex["task"]?["tests"]?.array?.count ?? 0)
                    }
                    part("2. Найди и исправь ошибку") {
                        Paras(text: JS.text(ex["bug"]?["text"]))
                        CodeEditor(text: $fix).frame(minHeight: 180).onChange(of: fix) { _, v in save("fix", v) }
                        runRow("bug", out: bugOut, total: ex["bug"]?["tests"]?.array?.count ?? 0)
                        Text("В чём была ошибка и как ты её нашёл").font(.subheadline.weight(.semibold))
                        TextField("Что было не так, почему, как проверил исправление", text: $why, axis: .vertical)
                            .lineLimit(3...8).textFieldStyle(.roundedBorder).onChange(of: why) { _, v in save("why", v) }
                    }
                    part("3. Объясни своими словами") {
                        ForEach(Array((ex["questions"]?.array ?? []).enumerated()), id: \.offset) { k, x in
                            MDText(text: "\(k + 1). \(JS.text(x))", font: .subheadline.weight(.semibold))
                            TextField("Своими словами, с маленьким примером", text: $q[min(k, 2)], axis: .vertical)
                                .lineLimit(3...8).textFieldStyle(.roundedBorder)
                                .onChange(of: q[min(k, 2)]) { _, v in save("q\(k)", v) }
                        }
                    }
                    Text("Подсказок на экзамене нет. Когда всё готово — «Сдать экзамен»: приложение прогонит тесты, ИИ-наставник поставит баллы и запишет проверку недели.")
                        .font(.caption).foregroundStyle(Palette.muted)
                    if let say = model.examSay[n] { Text(say).font(.subheadline).foregroundStyle(Palette.muted) }
                    Button {
                        flush()
                        Task {
                            await model.examGrade(n)
                            if !JS.text(model.pythonCourse.exam(n)?["res"]?["graded"]).isEmpty { dismiss() }
                        }
                    } label: { Label(model.examBusy ? "Проверка идёт…" : "Сдать экзамен", systemImage: "flag.2.crossed") }
                    .buttonStyle(PillButtonStyle(primary: true))
                    .disabled(model.examBusy || !model.aiOn)
                } else {
                    Text("Экзамена нет.").foregroundStyle(Palette.muted)
                }
            }
            .padding(16)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Palette.bg)
        .navigationTitle("Экзамен недели \(n)")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { load() }
        .task { load() }
        .onDisappear { flush() }
    }

    /// the answers kept with the exam, into the fields (once per opening of the screen)
    func load() {
        let ex = model.pythonCourse.exam(n)
        guard !loaded, let a = ex?["ans"] else { return }
            code = JS.text(a["code"]); fix = JS.text(a["fix"]); why = JS.text(a["why"])
            let qs = a["q"]?.array ?? []
            q = (0..<3).map { $0 < qs.count ? JS.text(qs[$0]) : "" }
            let res = ex?["res"]
            if JS.number(res?["task"]) >= 0 { taskOut = "тесты: \(Int(JS.number(res?["task"]))) из \(ex?["task"]?["tests"]?.array?.count ?? 0)" }
            if JS.number(res?["bug"]) >= 0 { bugOut = "тесты: \(Int(JS.number(res?["bug"]))) из \(ex?["bug"]?["tests"]?.array?.count ?? 0)" }
            loaded = true
    }

    func part<C: View>(_ title: String, @ViewBuilder _ c: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.title3.weight(.bold)).fixedSize(horizontal: false, vertical: true)
            c()
        }
        .padding(14)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    func runRow(_ part: String, out: String?, total: Int) -> some View {
        HStack(spacing: 10) {
            Button {
                flush()
                Task {
                    if part == "task" { taskOut = "Проверяю…" } else { bugOut = "Проверяю…" }
                    let r = await model.examRun(n, part)
                    let text = r?.note ?? "Python не загрузился. Проверь интернет и попробуй ещё раз."
                    if part == "task" { taskOut = text } else { bugOut = text }
                }
            } label: { Label("Проверить тестами", systemImage: "play") }
            .buttonStyle(.bordered)
            .disabled(model.runner.busy || model.examBusy)
            if let out { Text(out).font(.subheadline.monospacedDigit()) }
        }
    }

    func save(_ field: String, _ text: String) {
        guard loaded else { return }
        let week = n
        debounce.run { model.editPython { $0.examAnswer(week, field, text) } }
    }

    /// what is typed goes to the records before the tests and the grade read it
    func flush() {
        guard loaded else { return }
        let (week, c, f, w, qs) = (n, code, fix, why, q)
        model.editPython { e in
            e.examAnswer(week, "code", c); e.examAnswer(week, "fix", f); e.examAnswer(week, "why", w)
            for k in 0..<3 { e.examAnswer(week, "q\(k)", qs[k]) }
        }
    }
}
