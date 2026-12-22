import ApolloCore
import SwiftUI

/// One day of the plan: its steps (warm-up, notes, test questions, tasks, project, interview, journal) with their
/// states, as the lesson page of the site; weeks 1–6 — the course lessons of the day.
struct DayView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    let n: Int
    let i: Int

    var body: some View {
        let course = model.pythonCourse
        let w = Site.curriculum.week(n)!
        let d = w.days[i]
        let L = course.lessonData(n, i)
        let steps = course.steps(n, i)
        let p = course.progress(n, i), pts = course.points(n, i)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Неделя \(n) · \(i == 4 ? "босс недели" : "день \(i + 1)") · мир \(w.phase)").font(.caption.weight(.semibold)).foregroundStyle(WorldColor.of(w.phase))
                    Text(d.title).font(.title2.weight(.bold)).fixedSize(horizontal: false, vertical: true)
                    if let L, let sub = L["subtitle"]?.string, !sub.isEmpty { MDText(text: sub).foregroundStyle(Palette.muted) }
                }
                if L == nil {
                    if let err = model.weekErrors[n] {
                        Note(tint: Palette.bad) {
                            Text(err)
                            Button("Попробовать ещё раз") { Task { await model.loadWeek(n) } }.buttonStyle(.bordered)
                        }
                    } else {
                        HStack(spacing: 10) { ProgressView(); Text("Загружаю материал недели…").foregroundStyle(Palette.muted) }
                    }
                } else {
                    Tile {
                        Meter(value: p.total > 0 ? Double(p.done) / Double(p.total) : 0, tint: p.state == .done ? Palette.ok : Palette.accent)
                        Text("Шагов пройдено: \(p.done) из \(p.total)" + (pts.max > 0 ? " · баллов: \(pts.got) из \(pts.max)" : "")
                             + (p.state == .done ? " · занятие записано" : ""))
                            .font(.subheadline).foregroundStyle(Palette.muted)
                        let resume = course.resume(n, i)
                        Button { router.open(.step(n, i, resume)) } label: {
                            Label(p.done == 0 ? "Начать с первого шага" : p.state == .done ? "Открыть занятие" : "Продолжить: \(steps[resume].name)", systemImage: "play.fill")
                        }
                        .buttonStyle(PillButtonStyle(primary: true))
                    }
                    VStack(spacing: 0) {
                        ForEach(Array(steps.enumerated()), id: \.offset) { k, s in
                            Button { router.open(.step(n, i, k)) } label: {
                                StepRow(name: s.name, kind: s.kind, state: course.stepState(n, i, s.key))
                            }
                            .buttonStyle(.plain)
                            if k < steps.count - 1 { Divider().padding(.leading, 44) }
                        }
                    }
                    .padding(.horizontal, 12)
                    .background(Palette.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                }
            }
            .padding(16)
        }
        .background(Palette.bg)
        .navigationTitle("\(n).\(i + 1)")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.loadWeek(n) }
        .task { if n <= 6 { await model.loadIndex() } }
        .onAppear { model.place = .day(n, i) }
    }
}

struct StepRow: View {
    let name: String
    let kind: StepKind
    let state: StepState

    var icon: String {
        switch kind {
        case .text: return "book"
        case .quiz: return "questionmark.circle"
        case .code: return "chevron.left.forwardslash.chevron.right"
        case .log: return "square.and.pencil"
        }
    }

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: state == .done ? "checkmark.circle.fill" : state == .part ? "circle.lefthalf.filled" : "circle")
                .foregroundStyle(state == .done ? Palette.ok : state == .part ? Palette.now : Palette.muted)
                .font(.title3)
                .frame(width: 32)
            Text(name).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
            Spacer()
            Image(systemName: icon).font(.caption).foregroundStyle(Palette.muted)
        }
        .padding(.vertical, 12)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(state == .done ? "пройден" : state == .part ? "в работе" : "не начат")
    }
}

/// The steps of a day one at a time, with «Назад» and «Далее», as the lesson page of the site.
struct StepPager: View {
    @Environment(AppModel.self) private var model
    let n: Int
    let i: Int
    @State var index: Int

    var body: some View {
        let course = model.pythonCourse
        let steps = course.steps(n, i)
        let k = min(max(0, index), max(0, steps.count - 1))
        VStack(spacing: 0) {
            if steps.isEmpty || course.lessonData(n, i) == nil {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        StepContent(n: n, i: i, step: steps[k])
                            .id(steps[k].key)
                            .padding(16)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Color.clear.frame(height: 1).id("bottom")
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .onChange(of: k) { _, _ in proxy.scrollTo(steps[k].key, anchor: .top) }
                    #if DEBUG
                    // simulator screenshots: the end of the step (the AI's review under a task)
                    .task {
                        guard model.demo, ProcessInfo.processInfo.arguments.contains("-ApolloDemoBottom") else { return }
                        try? await Task.sleep(nanoseconds: 2_500_000_000)
                        proxy.scrollTo("bottom", anchor: .bottom)
                    }
                    #endif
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
        .navigationTitle(steps.isEmpty ? "" : "Шаг \(k + 1) из \(steps.count)")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    ForEach(Array(steps.enumerated()), id: \.offset) { j, s in
                        let st = course.stepState(n, i, s.key)
                        Button { index = j } label: {
                            Label(s.name, systemImage: st == .done ? "checkmark.circle.fill" : st == .part ? "circle.lefthalf.filled" : "circle")
                        }
                    }
                } label: { Image(systemName: "list.bullet") }
                .accessibilityLabel("Шаги занятия")
            }
        }
        .task(id: k) {
            guard k < steps.count else { return }
            let key = steps[k].key
            // an opened step counts as seen, as on the site
            model.editPython { $0.markSeen(n, i, key) }
            tellTutor(steps[k])
        }
        .onDisappear { model.screen = TutorContext(); model.screenWork = { "" } }
        .task { await model.loadWeek(n) }
        .task { if n <= 6 { await model.loadIndex() } }
        .onAppear { model.place = .day(n, i) }
    }
}

extension StepPager {
    /// the mentor sees this step: where it is, its text and what was typed in it (tutorContext of the site)
    func tellTutor(_ st: LessonStep) {
        let course = model.pythonCourse, title = Site.curriculum.week(n)?.days[i].title ?? ""
        let L = course.lessonData(n, i) ?? .emptyObject, id = PythonCourse.dkey(n, i)
        var page = "Неделя \(n), занятие \(n).\(i + 1). Шаг: \(st.name)\n\n"
        switch st.key {
        case "warm": page += PythonCourse.numberedText(L["recall"])
        case "iv": page += (L["interview"]?.array ?? []).enumerated().map { "\($0 + 1). \(JS.text($1["q"]))" }.joined(separator: "\n")
        case "log": page += "Журнал занятия: результат, доказательство, проверки, ошибка, самостоятельность."
        default:
            if let t = st.task {
                page += [JS.text(t["title"]), JS.text(t["text"]), JS.text(t["input"]), JS.text(t["output"])].filter { !$0.isEmpty }.joined(separator: "\n\n")
            } else if let q = st.question, let x = L["quiz"]?.array?[safe: q] {
                page += JS.text(x["q"]) + (x["code"].map { "\n\n" + JS.text($0) } ?? "")
                    + (x["o"]?.array.map { "\n" + $0.map { "• " + JS.text($0) }.joined(separator: "\n") } ?? "")
            } else if let p = L["project"], st.key == "project" || st.key == "boss" {
                page += [JS.text(p["title"]), JS.text(p["brief"])].joined(separator: "\n\n")
            } else {
                page += (Site.curriculum.week(n)?.days[i].learn ?? []).joined(separator: "; ")
            }
        }
        model.screen = TutorContext(course: "py", place: "Занятие \(n).\(i + 1) «\(title)» · \(st.name)", kind: "step", page: page.jsPrefix(7700))
        let task = st.task, key = st.key
        let app = model
        model.screenWork = { [weak app] in
            guard let s = app?.pythonState else { return "" }
            if let task {
                let tid = PythonCourse.taskId(n, i, task)
                let code = s["notes"]?["code"]?[tid]?.string ?? s["tasks"]?[tid]?["code"]?.string ?? ""
                return code.isEmpty ? "" : (task["kind"] == .string("answer") ? "Мой ответ:\n" : "Мой код:\n") + code
            }
            let text = key == "warm" ? JS.text(s["notes"]?["recall"]?[id]) : key == "iv" ? JS.text(s["notes"]?["iv"]?[id]) : ""
            return text.isEmpty ? "" : "Мой ответ:\n" + text
        }
    }
}

extension PythonCourse {
    static func numberedText(_ v: JSONValue?) -> String {
        (v?.array ?? []).enumerated().map { "\($0 + 1). \(JS.text($1))" }.joined(separator: "\n")
    }
}
