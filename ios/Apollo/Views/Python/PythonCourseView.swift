import ApolloCore
import SwiftUI

/// Where the course screens lead: a day of the plan, one of its steps, a course lesson of weeks 1–6.
enum PyRoute: Hashable {
    case day(Int, Int)
    case step(Int, Int, Int)
    case lesson(String, Int)
    case review
    case rules
}

/// The navigation of «Мои курсы», shared by the course screens and the week window.
@Observable
final class Router {
    var path = NavigationPath()
    func open(_ r: PyRoute) { path.append(r) }
}

enum PySection: String, CaseIterable, Identifiable {
    case today, map, log, projects
    var id: String { rawValue }
    var title: String {
        switch self {
        case .today: return "Сегодня"
        case .map: return "Карта"
        case .log: return "Журнал"
        case .projects: return "Проекты"
        }
    }
}

/// The Python Backend course: «Сегодня», the map of 9 worlds and 44 weeks, the journal.
struct PythonCourseView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State var section: PySection
    @State private var sheet: PySheet?

    var weekSheet: Binding<Int?> {
        Binding(get: { if case .week(let n) = sheet { return n }; return nil }, set: { sheet = $0.map(PySheet.week) })
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Picker("Раздел", selection: $section) {
                    ForEach(PySection.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                switch section {
                case .today: TodaySection(sheet: $sheet)
                case .map: MapSection(weekSheet: weekSheet)
                case .log: JournalSection(sheet: $sheet)
                case .projects: ProjectsSection()
                }
            }
            .padding(16)
        }
        .background(Palette.bg)
        .navigationTitle(Site.rules.course.title)
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.refresh() }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { router.open(.rules) } label: { Label("Правила", systemImage: "book") }
            }
        }
        .task {
            await model.loadIndex()
            await model.loadWeek(model.pythonRules.activeWeek)
        }
        .onAppear {
            model.place = .python
            openDemoSheet()
        }
        .sheet(item: $sheet) { s in
            Group {
                switch s {
                case .week(let n): WeekSheet(n: n)
                case .score(let n): WeekCheckSheet(n: n)
                case .gate(let p): GateSheet(id: p)
                case .streak: StreakSheet()
                }
            }
            .environment(model)
            .environment(router)
        }
        .alert("Apollo", isPresented: Binding(get: { model.recorded != nil }, set: { if !$0 { model.recorded = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(model.recorded ?? "") }
    }
}

struct WeekID: Identifiable { let n: Int; var id: Int { n } }

extension PythonCourseView {
    /// Debug: -ApolloDemoSheet streak|score:7|gate:1|week:7|focus opens that window (simulator screenshots)
    func openDemoSheet() {
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        guard sheet == nil, let k = args.firstIndex(of: "-ApolloDemoSheet"), k + 1 < args.count else { return }
        let parts = args[k + 1].split(separator: ":").map(String.init)
        let n = parts.count > 1 ? Int(parts[1]) ?? 1 : 1
        switch parts[0] {
        case "streak": sheet = .streak
        case "score": sheet = .score(n)
        case "gate": sheet = .gate(n)
        case "week": sheet = .week(n)
        case "focus": model.focus.panel = true
        default: break
        }
        #endif
    }
}

/// colours of the nine worlds, as --w1…--w9 of the site
enum WorldColor {
    static let all: [Color] = [
        Palette.dynamic(0x0A7A35, 0x30D158), Palette.dynamic(0x0057B8, 0x64B5FF), Palette.dynamic(0xA05A00, 0xFFB340),
        Palette.dynamic(0x7A3EC8, 0xBF8BFF), Palette.dynamic(0x00796B, 0x40C8B5), Palette.dynamic(0xB3261E, 0xFF6961),
        Palette.dynamic(0x3A5BC7, 0x7D9BFF), Palette.dynamic(0x8E4B00, 0xFF9F0A), Palette.dynamic(0x1D1D1F, 0xF5F5F7),
    ]
    static func of(_ p: Int) -> Color { p >= 1 && p <= all.count ? all[p - 1] : Palette.accent }
}

func realm(_ p: Int) -> String { p >= 1 && p <= Site.rules.worlds.count ? Site.rules.worlds[p - 1].realm : "" }

// MARK: - Сегодня

struct TodaySection: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Binding var sheet: PySheet?
    @State private var editPlan = false
    @State private var ownHours = ""

    var body: some View {
        let rules = model.pythonRules
        let q = rules.nextQuest()
        let w = q.week, i = q.day
        let course = model.pythonCourse
        let score = rules.scoreTotal(model.pythonState?["scores"]?[String(w.n)])
        VStack(alignment: .leading, spacing: 16) {
            Tile {
                Label("Мир \(w.phase) · \(realm(w.phase)) · неделя \(String(format: "%02d", w.n))", systemImage: "globe.europe.africa")
                    .font(.caption.weight(.semibold)).foregroundStyle(WorldColor.of(w.phase))
                if !q.allDone {
                    let d = w.days[i]
                    Label("Текущий квест · день \(i + 1) из 5", systemImage: "scope").font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
                    Text(d.title).font(.title2.weight(.bold)).fixedSize(horizontal: false, vertical: true)
                    FlowLayout { ForEach(d.learn, id: \.self) { Chip(text: $0, code: true) } }
                    Text(d.task).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
                    questMeta(rules: rules, course: course, n: w.n, i: i)
                    planBox(course: course)
                    if course.planHours() > 0 {
                        Button { router.open(.day(w.n, i)) } label: {
                            Label(model.pythonState?["days"]?[PythonCourse.dkey(w.n, i)] != nil ? "Продолжить квест" : "Начать квест", systemImage: "play.fill")
                        }
                        .buttonStyle(PillButtonStyle(primary: true))
                    }
                } else if score == nil {
                    Label("Босс недели", systemImage: "shield.lefthalf.filled").font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
                    Text("Пять занятий записаны. Пора на экзамен недели").font(.title2.weight(.bold))
                    Text(JS.text(Site.curriculum.weekJSON(w.n)?["exam"])).foregroundStyle(Palette.muted)
                    Label("до +\(Int(Site.rules.xp("boss"))) XP за 80+ баллов", systemImage: "star").font(.subheadline).foregroundStyle(Palette.muted)
                    Button { sheet = .score(w.n) } label: { Label("Записать проверку недели", systemImage: "shield.lefthalf.filled") }
                        .buttonStyle(PillButtonStyle(primary: true))
                    Text("Экзамен недели с ИИ-наставником появится в приложении на следующем этапе; его можно сдать и на сайте — записи общие.")
                        .font(.caption).foregroundStyle(Palette.muted)
                } else if let score, score >= 80 {
                    Label("Неделя пройдена · \(Int(score))/100", systemImage: "crown").font(.caption.weight(.semibold)).foregroundStyle(Palette.ok)
                    Text("Босс недели \(w.n) повержен").font(.title2.weight(.bold))
                    if w.n < 44 {
                        Text("Следующая неделя: «\(Site.curriculum.week(w.n + 1)?.title ?? "")». Переход делаешь сам — дата не переводит тебя на следующий уровень.")
                            .foregroundStyle(Palette.muted)
                        Button { let n = w.n + 1; model.editPython { $0.setActiveWeek(n) } } label: {
                            Label("Перейти к неделе \(w.n + 1)", systemImage: "arrow.right")
                        }
                        .buttonStyle(PillButtonStyle(primary: true))
                    } else {
                        Text("Это была последняя неделя маршрута. Осталось испытание финального мира.").foregroundStyle(Palette.muted)
                        Button { sheet = .gate(9) } label: { Label("Испытание финального мира", systemImage: "crown") }
                            .buttonStyle(PillButtonStyle(primary: true))
                    }
                } else if let score {
                    Label("Нужно повторение · \(Int(score))/100", systemImage: "arrow.counterclockwise").font(.caption.weight(.semibold)).foregroundStyle(Palette.bad)
                    Text("Тему недели \(w.n) закрепляем").font(.title2.weight(.bold))
                    Text((score >= 60 ? "При 60–79 — адресное повторение и новая задача." : "При результате ниже 60 — повторить тему до движения дальше.")
                         + (JS.text(model.pythonState?["scores"]?[String(w.n)]?["next"]).isEmpty ? "" : " План: " + JS.text(model.pythonState?["scores"]?[String(w.n)]?["next"])))
                        .foregroundStyle(Palette.muted)
                    Button { sheet = .score(w.n) } label: { Label("Новая попытка проверки", systemImage: "shield.lefthalf.filled") }
                        .buttonStyle(PillButtonStyle(primary: true))
                }
                if q.allDone { planBox(course: course) }
                focusRow()
                Button { sheet = .week(w.n) } label: { Label("Вся неделя \(w.n)", systemImage: "calendar") }
                    .buttonStyle(PillButtonStyle())
            }
            weekPips(rules: rules, w: w, current: q.allDone ? nil : i)
            Text("Неделя выбирается вручную. Дата не переводит тебя на следующий уровень.").font(.caption).foregroundStyle(Palette.muted)
            ReviewTodayCard()
            HeroCard(sheet: $sheet)
            AchievementsStrip()
            Button { router.path.append(CourseRoute.pythonLog) } label: {
                Label("Все достижения и журнал", systemImage: "chevron.right")
            }
            .buttonStyle(PillButtonStyle())
        }
        .task(id: w.n) { await model.loadWeek(w.n) }
    }

    func questMeta(rules: PythonRules, course: PythonCourse, n: Int, i: Int) -> some View {
        let p = course.progress(n, i), pts = course.points(n, i)
        let xp = Int(Site.rules.xp(i == 4 ? "exam" : "lesson"))
        return VStack(alignment: .leading, spacing: 6) {
            Label(fmtDay(rules.scheduled(n, i)), systemImage: "calendar")
            Label("+\(xp) XP", systemImage: "star")
            if course.lessonData(n, i) != nil && p.done > 0 {
                Label("шагов пройдено: \(p.done) из \(p.total)" + (pts.max > 0 ? " · баллов: \(pts.got) из \(pts.max)" : ""), systemImage: "list.bullet")
            }
            if model.loadingWeeks.contains(n) && course.lessonData(n, i) == nil {
                Label("Загружаю материал недели…", systemImage: "arrow.down.circle")
            }
        }
        .font(.subheadline)
        .foregroundStyle(Palette.muted)
    }

    @ViewBuilder
    func planBox(course: PythonCourse) -> some View {
        let h = course.planHours()
        let plan = Site.rules.plan
        if h > 0 && !editPlan {
            let rules = model.pythonRules, today = StudyDate.today()
            let fm = model.focus.engine.doneMinutes(today), f = rules.journalMinutes(today)
            HStack(alignment: .firstTextBaseline) {
                Label("План на сегодня: \(h) ч" + (fm > 0 ? " · фокус \(hm(fm))\(fm >= h * 60 ? " ✓" : "")" : "") + (f > 0 ? " · в журнале \(hm(f))\(f >= h * 60 ? " ✓" : "")" : ""),
                      systemImage: "clock")
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Button("Изменить") { editPlan = true }.font(.subheadline)
            }
        } else {
            VStack(alignment: .leading, spacing: 8) {
                Label("Сколько часов учишься сегодня?", systemImage: "clock").font(.subheadline.weight(.semibold))
                Text("Обязательно до начала квеста. Не меньше \(plan.min) часов — сколько больше, решаешь сам. Фактическое время записываешь в журнале дня.")
                    .font(.caption).foregroundStyle(Palette.muted)
                FlowLayout(spacing: 8) {
                    ForEach(plan.pick, id: \.self) { n in
                        Button("\(n) ч") { setPlan(n) }
                            .buttonStyle(.bordered)
                            .tint(n == h ? Palette.now : Palette.accent)
                    }
                }
                HStack {
                    TextField("\(plan.min)–\(plan.max)", text: $ownHours).keyboardType(.numberPad).textFieldStyle(.roundedBorder).frame(maxWidth: 120)
                    Button("Сохранить") { if let n = Int(ownHours) { setPlan(n) } }.buttonStyle(.bordered)
                }
            }
            .padding(12)
            .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 12))
        }
    }

    func focusRow() -> some View {
        let t = StudyDate.today(), e = model.focus.engine
        let done = e.done(t).count, broken = e.broken(t)
        return Button { model.focus.panel = true } label: {
            Label(done > 0 || broken > 0
                  ? "Сегодня \(done) \(plural(done, "блок", "блока", "блоков"))" + (done > 0 ? " · \(hm(e.doneMinutes(t)))" : "") + (broken > 0 ? " · сорвано \(broken)" : "")
                  : "Фокус-блок на \(FocusEngine.minutes) минут — кружок в углу → «Начать»",
                  systemImage: "timer")
                .font(.subheadline)
                .foregroundStyle(Palette.muted)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.plain)
    }

    func setPlan(_ n: Int) {
        let r = model.editPython { $0.setPlan(n) }
        if case .refused(let why) = r { model.notice = why } else { editPlan = false; ownHours = "" }
    }

    func weekPips(rules: PythonRules, w: Curriculum.Week, current: Int?) -> some View {
        HStack(spacing: 8) {
            ForEach(0..<5, id: \.self) { k in
                let done = JS.truthy(model.pythonState?["days"]?[PythonCourse.dkey(w.n, k)]?["completed"])
                Button { router.open(.day(w.n, k)) } label: {
                    VStack(spacing: 4) {
                        ZStack {
                            Circle().fill(done ? Palette.ok : k == current ? Palette.now : Palette.fill).frame(width: 40, height: 40)
                            if done { Image(systemName: "checkmark").font(.headline).foregroundStyle(.white) }
                            else if k == 4 { Image(systemName: "shield.lefthalf.filled").foregroundStyle(k == current ? .white : Palette.ink) }
                            else { Text("\(k + 1)").font(.headline).foregroundStyle(k == current ? .white : Palette.ink) }
                        }
                        Text(k == 4 ? "Босс" : "Д\(k + 1)").font(.caption2).foregroundStyle(Palette.muted)
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("День \(k + 1): \(w.days[k].title)\(done ? ", выполнено" : "")")
            }
        }
        .padding(12)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

// MARK: - Карта

struct MapSection: View {
    @Environment(AppModel.self) private var model
    @Binding var weekSheet: Int?
    @State private var open: Set<Int> = []

    var body: some View {
        let rules = model.pythonRules
        let plan = Site.curriculum
        let current = plan.week(rules.activeWeek)?.phase ?? 1
        let done = Set(rules.completed().map(\.id))
        VStack(alignment: .leading, spacing: 12) {
            Text("Девять миров · один связный путь").font(.headline)
            ForEach(plan.phases, id: \.id) { p in
                let total = (p.lastWeek - p.firstWeek + 1) * 5
                let got = (p.firstWeek...p.lastWeek).reduce(0) { a, n in a + (0..<5).filter { done.contains(PythonCourse.dkey(n, $0)) }.count }
                let passed = rules.passedWorlds.contains(p.id)
                Tile {
                    DisclosureGroup(isExpanded: Binding(get: { open.contains(p.id) || p.id == current && !open.contains(-p.id) },
                                                        set: { on in
                                                            if on { open.insert(p.id); open.remove(-p.id) } else { open.remove(p.id); if p.id == current { open.insert(-p.id) } }
                                                        })) {
                        VStack(spacing: 0) {
                            ForEach(p.firstWeek...p.lastWeek, id: \.self) { n in
                                WeekRow(n: n, current: n == rules.activeWeek, done: done) { weekSheet = n }
                                if n < p.lastWeek { Divider() }
                            }
                        }
                        .padding(.top, 8)
                    } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Image(systemName: passed ? "crown.fill" : "globe.europe.africa.fill").font(.title2).foregroundStyle(WorldColor.of(p.id))
                                .frame(width: 32)
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Мир \(p.id) · \(realm(p.id))").font(.headline)
                                Text("\(p.title) · недели \(p.firstWeek)–\(p.lastWeek)").font(.caption).foregroundStyle(Palette.muted)
                                Meter(value: Double(got) / Double(total), tint: WorldColor.of(p.id))
                                Text("\(got) из \(total) занятий\(passed ? " · испытание пройдено" : "")").font(.caption2).foregroundStyle(Palette.muted)
                            }
                        }
                    }
                    .tint(Palette.ink)
                }
            }
        }
    }
}

struct WeekRow: View {
    let n: Int
    let current: Bool
    let done: Set<String>
    let action: () -> Void

    var body: some View {
        let w = Site.curriculum.week(n)
        Button(action: action) {
            HStack(spacing: 10) {
                Text(String(format: "%02d", n)).font(.subheadline.monospacedDigit().weight(.semibold)).frame(width: 28, alignment: .leading)
                VStack(alignment: .leading, spacing: 4) {
                    Text(w?.title ?? "").font(.subheadline).multilineTextAlignment(.leading).foregroundStyle(Palette.ink)
                    HStack(spacing: 4) {
                        ForEach(0..<5, id: \.self) { k in
                            Circle().fill(done.contains(PythonCourse.dkey(n, k)) ? Palette.ok : Palette.fill).frame(width: 8, height: 8)
                        }
                        if current { Text("сейчас").font(.caption2.weight(.semibold)).foregroundStyle(Palette.now).padding(.leading, 4) }
                    }
                }
                Spacer()
                Image(systemName: "chevron.right").font(.caption).foregroundStyle(Palette.muted)
            }
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Неделя \(n): \(w?.title ?? "")\(current ? ", текущая" : "")")
    }
}

// MARK: - the week window

struct WeekSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss
    let n: Int
    @State private var scoreOpen = false

    var body: some View {
        let w = Site.curriculum.week(n)!
        let raw = Site.curriculum.weekJSON(n)
        let rules = model.pythonRules
        let course = model.pythonCourse
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Неделя \(String(format: "%02d", n)) · мир \(w.phase) · \(realm(w.phase))").font(.caption.weight(.semibold)).foregroundStyle(WorldColor.of(w.phase))
                        Text(w.title).font(.title2.weight(.bold))
                        let cc = (0..<5).filter { JS.truthy(model.pythonState?["days"]?[PythonCourse.dkey(n, $0)]?["completed"]) }.count
                        Text("\(fmtDay(rules.scheduled(n, 0))) – \(fmtDay(rules.scheduled(n, 4))) · \(cc)/5 занятий").font(.subheadline).foregroundStyle(Palette.muted)
                    }
                    Text(w.goal).font(.body)
                    Tile {
                        Text("Что показать").font(.subheadline.weight(.semibold))
                        Text(JS.text(raw?["artifact"])).font(.subheadline).foregroundStyle(Palette.muted)
                        Text("Практика для проекта").font(.subheadline.weight(.semibold))
                        Text(JS.text(raw?["project"])).font(.subheadline).foregroundStyle(Palette.muted)
                    }
                    Text("Квесты недели").font(.headline)
                    VStack(spacing: 0) {
                        ForEach(0..<5, id: \.self) { i in
                            let id = PythonCourse.dkey(n, i)
                            let done = JS.truthy(model.pythonState?["days"]?[id]?["completed"])
                            let nums = (course.lessonData(n, i)?["stepik"]?.array ?? []).compactMap(\.string)
                            Button {
                                dismiss()
                                router.open(.day(n, i))
                            } label: {
                                HStack(spacing: 12) {
                                    ZStack {
                                        Circle().fill(done ? Palette.ok : Palette.fill).frame(width: 32, height: 32)
                                        if done { Image(systemName: "checkmark").foregroundStyle(.white) }
                                        else if i == 4 { Image(systemName: "shield.lefthalf.filled") }
                                        else { Text("\(i + 1)") }
                                    }
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(w.days[i].title).font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading)
                                        if nums.isEmpty {
                                            Text(fmtDay(rules.scheduled(n, i))).font(.caption).foregroundStyle(Palette.muted)
                                        } else {
                                            let c = course.courseCount(nums)
                                            Text("\(fmtDay(rules.scheduled(n, i))) · уроки курса \(nums.joined(separator: ", ")) · решено \(c.solved)\(c.known ? " из \(c.total)" : "")")
                                                .font(.caption).foregroundStyle(Palette.muted)
                                        }
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.caption).foregroundStyle(Palette.muted)
                                }
                                .padding(.vertical, 10)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            if i < 4 { Divider() }
                        }
                    }
                    .padding(.horizontal, 12)
                    .background(Palette.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    Tile {
                        Label("Босс недели · проверка", systemImage: "shield.lefthalf.filled").font(.headline)
                        Text("Самостоятельная задача").font(.subheadline.weight(.semibold))
                        Text(JS.text(raw?["exam"])).font(.subheadline)
                        Text("Поиск ошибки").font(.subheadline.weight(.semibold))
                        Text(JS.text(raw?["debug"])).font(.subheadline)
                        Text("Объясни своими словами").font(.subheadline.weight(.semibold))
                        ForEach(Array((raw?["questions"]?.array ?? []).enumerated()), id: \.offset) { k, q in
                            Text("\(k + 1). \(JS.text(q))").font(.subheadline)
                        }
                        Text("Критерий перехода").font(.subheadline.weight(.semibold))
                        Text("Результат ≥80 и нет красного пробела в ключевой теме. При 60–79 — адресное повторение и новая задача. При <60 — повторить тему до движения дальше.")
                            .font(.subheadline).foregroundStyle(Palette.muted)
                        let t = rules.scoreTotal(model.pythonState?["scores"]?[String(n)])
                        if let t { Text("Проверка: \(Int(t))/100").font(.subheadline.weight(.semibold)).foregroundStyle(scoreColor(t)) }
                        Button { scoreOpen = true } label: { Label(t == nil ? "Записать проверку недели" : "Открыть проверку недели", systemImage: "shield.lefthalf.filled") }
                            .buttonStyle(PillButtonStyle())
                    }
                    if rules.activeWeek == n {
                        Label("Текущая учебная неделя", systemImage: "pin.fill").font(.subheadline).foregroundStyle(Palette.muted)
                    } else {
                        Button { let week = n; model.editPython { $0.setActiveWeek(week) }; dismiss() } label: { Label("Сделать текущей", systemImage: "pin") }
                            .buttonStyle(PillButtonStyle())
                    }
                }
                .padding(16)
            }
            .background(Palette.bg)
            .navigationTitle("Неделя \(n)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Готово") { dismiss() } } }
            .task { await model.loadWeek(n) }
            .sheet(isPresented: $scoreOpen) { WeekCheckSheet(n: n).environment(model) }
        }
    }
}

// MARK: - Журнал

struct JournalSection: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Binding var sheet: PySheet?

    var body: some View {
        let rules = model.pythonRules
        let course = model.pythonCourse
        let logs = rules.allLogs().stableSorted { JS.less(JS.text($1.log["date"]), JS.text($0.log["date"])) }
        let done = rules.completed().count
        let today = StudyDate.today()
        let pending = rules.reviewItems().filter { !$0.passed }
        let now = pending.filter { !JS.less(today, $0.due) }
        let assessed = Site.curriculum.weeks.filter { rules.scoreTotal(model.pythonState?["scores"]?[String($0.n)]) != nil }
        VStack(alignment: .leading, spacing: 12) {
            Text("Журнал героя").font(.title2.weight(.bold))
            Text("План показывает объём, журнал — фактически выполненную работу. Отметка занятия и освоение темы считаются отдельно.")
                .font(.subheadline).foregroundStyle(Palette.muted)
            HStack(spacing: 8) {
                Stat(icon: AnyView(Image(systemName: "checkmark.seal").font(.title3)), title: "\(done)/220", caption: "занятий с доказательствами")
                Stat(icon: AnyView(Image(systemName: "clock").font(.title3)), title: "\(Int(rules.hours().rounded())) ч", caption: "фактической работы")
            }
            HStack(spacing: 8) {
                Stat(icon: AnyView(Image(systemName: "arrow.counterclockwise").font(.title3)), title: "\(now.count)", caption: "повторений на сегодня")
                Stat(icon: AnyView(Image(systemName: "shield.lefthalf.filled").font(.title3)), title: "\(assessed.count)/44", caption: "недель с оценкой")
            }
            Tile {
                Text("Повторить сейчас").font(.headline)
                if now.isEmpty {
                    Text("Сроков повторения пока нет. После выполнения занятия появятся даты +1, +3, +7 и +14 дней.").font(.subheadline).foregroundStyle(Palette.muted)
                }
                ForEach(now.prefix(30), id: \.key) { r in reviewRow(r, course: course, due: true) }
                if now.count > 30 { Text("Показаны первые 30 из \(now.count); после выполнения появятся следующие.").font(.caption).foregroundStyle(Palette.muted) }
                if !now.isEmpty {
                    Button { router.open(.review) } label: { Label("Повторение дня", systemImage: "play.fill") }.buttonStyle(PillButtonStyle(primary: true))
                }
            }
            Tile {
                Text("Ближайшие повторения").font(.headline)
                let future = pending.filter { JS.less(today, $0.due) }.prefix(8)
                if future.isEmpty { Text("Пока нет будущих повторений.").font(.subheadline).foregroundStyle(Palette.muted) }
                ForEach(Array(future), id: \.key) { r in reviewRow(r, course: course, due: false) }
                Note { Text("Повторение — «Повторение дня» на «Сегодня»: вопрос, задача и «объясни своими словами» из самого занятия, по памяти. Тема засчитана, если задача решена и ошибок не больше одной, иначе она вернётся на следующий день.") }
            }
            Text("Записи занятий").font(.title3.weight(.bold)).padding(.top, 4)
            if logs.isEmpty {
                Note { Text("Записей пока нет. Журнал дня заполняется на последнем шаге занятия.") }
            }
            ForEach(logs, id: \.id) { x in
                Button { router.open(.day(x.week.n, x.index)) } label: {
                    Tile {
                        HStack {
                            Text("Н\(x.week.n) · Д\(x.index + 1)").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                            Spacer()
                            Text(JS.truthy(x.log["completed"]) ? "выполнено" : "в работе")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(JS.truthy(x.log["completed"]) ? Palette.ok : Palette.now)
                        }
                        Text(x.week.days[x.index].title).font(.headline).multilineTextAlignment(.leading)
                        let date = JS.text(x.log["date"])
                        let m = JS.number(x.log["minutes"])
                        let ind = x.log["independence"].map(PythonCourse.plain) ?? ""
                        Text("\(StudyDate.isValid(date) ? fmtDay(date) : "Дата не указана") · \(m.isNaN ? 0 : Int(m)) мин · помощь \(JS.text(x.log["hint"]).isEmpty ? "не указана" : JS.text(x.log["hint"])) · \(ind.isEmpty ? "нет оценки" : ind + "/4")")
                            .font(.caption).foregroundStyle(Palette.muted)
                        Text(JS.text(x.log["outcome"]).isEmpty ? "Нет результата" : JS.text(x.log["outcome"]))
                            .font(.subheadline).lineLimit(3).multilineTextAlignment(.leading)
                        if !JS.text(x.log["error"]).isEmpty { Text(JS.text(x.log["error"])).font(.caption).foregroundStyle(Palette.muted).lineLimit(2) }
                        if !JS.text(x.log["commit"]).isEmpty { Text("Commit: " + JS.text(x.log["commit"])).font(.caption) }
                    }
                }
                .buttonStyle(.plain)
            }
            Tile {
                Text("Проверки недель").font(.headline)
                if assessed.isEmpty {
                    Text("Оценки не выставлены. Записывай проверку после задачи, отладки и объяснения.").font(.subheadline).foregroundStyle(Palette.muted)
                }
                ForEach(assessed, id: \.n) { w in
                    let s = model.pythonState?["scores"]?[String(w.n)]
                    let t = rules.scoreTotal(s)
                    Button { sheet = .score(w.n) } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Неделя \(w.n) · \(w.title)").font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading)
                                Text("\(fmtDay(JS.text(s?["date"]))) · \(JS.text(s?["decision"]).isEmpty ? "Решение не записано" : JS.text(s?["decision"]))")
                                    .font(.caption).foregroundStyle(Palette.muted)
                            }
                            Spacer()
                            Text(t.map { "\(Int($0))/100" } ?? "—").font(.subheadline.weight(.bold).monospacedDigit()).foregroundStyle(scoreColor(t))
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
            AchievementsStrip(all: true)
        }
    }

    func reviewRow(_ r: PythonRules.ReviewItem, course: PythonCourse, due: Bool) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text("Н\(r.log.week.n) · \(r.log.week.days[r.log.index].title)").font(.subheadline.weight(.semibold))
                Text("\(fmtDay(r.due)) · " + (r.record?["outcome"] == .string("repeat") ? "повтор после ошибки" : "интервал +\(r.interval) \(plural(r.interval, "день", "дня", "дней"))") + (r.stepik ? " · пройдено на Stepik" : ""))
                    .font(.caption).foregroundStyle(due && JS.less(r.due, course.today) ? Palette.bad : Palette.muted)
            }
            Spacer()
            if let cards = r.record?["cards"]?.array { ReviewMarks(cards: cards) }
        }
    }
}
