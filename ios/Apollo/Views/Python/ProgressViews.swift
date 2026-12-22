import ApolloCore
import SwiftUI

/// The windows of the course screens: the week check, a world check, the streak calendar.
enum PySheet: Identifiable, Hashable {
    case week(Int)
    case score(Int)
    case gate(Int)
    case streak
    var id: String {
        switch self {
        case .week(let n): return "w\(n)"
        case .score(let n): return "s\(n)"
        case .gate(let p): return "g\(p)"
        case .streak: return "streak"
        }
    }
}

/// SF Symbols for the site's icon names of achievements
func achievementSymbol(_ icon: String) -> String {
    switch icon {
    case "play": return "play.fill"
    case "code": return "chevron.left.forwardslash.chevron.right"
    case "cal": return "calendar"
    case "swords": return "shield.lefthalf.filled"
    case "crown": return "crown.fill"
    case "shield": return "checkmark.shield"
    case "target": return "scope"
    case "recall": return "arrow.counterclockwise"
    case "flame": return "flame.fill"
    case "clock": return "clock"
    case "bug": return "ladybug"
    case "book": return "book"
    case "flag": return "flag.fill"
    case "trophy": return "trophy.fill"
    case "w1", "w2", "w9": return "globe.europe.africa.fill"
    default: return "star.fill"
    }
}

func hm(_ m: Int) -> String { m < 60 ? "\(m) мин" : m % 60 != 0 ? "\(m / 60) ч \(m % 60) мин" : "\(m / 60) ч" }

func scoreColor(_ n: Double?) -> Color { guard let n else { return Palette.muted }; return n >= 80 ? Palette.ok : n >= 60 ? Palette.now : Palette.bad }

// MARK: - the hero card of «Сегодня»

struct HeroCard: View {
    @Environment(AppModel.self) private var model
    @Binding var sheet: PySheet?

    var body: some View {
        let rules = model.pythonRules
        let x = rules.xpParts(), lv = PythonRules.levelInfo(Int(x.total)), st = rules.streaks()
        let done = rules.completed().count
        let assessed = Site.curriculum.weeks.filter { rules.scoreTotal(model.pythonState?["scores"]?[String($0.n)]) != nil }.count
        Tile {
            HStack(spacing: 12) {
                LevelGem(level: lv.level)
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.login ?? "Ученик").font(.headline)
                    Text("\(rules.rank) · уровень \(lv.level)").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.now)
                    Text("\(Int(x.total)) XP всего · лучшая серия \(st.best) \(plural(st.best, "день", "дня", "дней"))").font(.caption).foregroundStyle(Palette.muted)
                }
                Spacer()
                Button { sheet = .streak } label: {
                    VStack(spacing: 2) {
                        Image(systemName: "flame.fill").font(.title2).foregroundStyle(st.current > 0 ? Palette.sun : Palette.muted)
                        Text("\(st.current)").font(.headline.monospacedDigit())
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Серия: \(st.current) \(plural(st.current, "день", "дня", "дней")) подряд. Открыть календарь")
            }
            Meter(value: Double(lv.into) / Double(max(1, lv.need)), tint: Palette.sun)
                .accessibilityLabel("До следующего уровня \(lv.need - lv.into) XP")
            Text("До уровня \(lv.level + 1): \(lv.need - lv.into) XP").font(.caption).foregroundStyle(Palette.muted)
            HStack(spacing: 8) {
                Stat(icon: AnyView(Image(systemName: "checkmark.seal").font(.title3)), title: "\(done)/220", caption: "занятий")
                Stat(icon: AnyView(Image(systemName: "clock").font(.title3)), title: "\(Int(rules.hours().rounded()))", caption: "часов")
                Stat(icon: AnyView(Image(systemName: "shield.lefthalf.filled").font(.title3)), title: "\(assessed)/44", caption: "проверок недель")
            }
            Text("Маршрут · \(rules.passedCount)/9 миров").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
            HStack(spacing: 4) {
                ForEach(Site.curriculum.phases, id: \.id) { p in
                    let tot = (p.lastWeek - p.firstWeek + 1) * 5
                    let c = rules.completed().filter { $0.week.phase == p.id }.count
                    Button { sheet = .gate(p.id) } label: {
                        GeometryReader { g in
                            ZStack(alignment: .leading) {
                                Capsule().fill(WorldColor.of(p.id).opacity(0.18))
                                Capsule().fill(WorldColor.of(p.id)).frame(width: g.size.width * Double(c) / Double(max(1, tot)))
                                if rules.isPassed(p.id) { Capsule().stroke(WorldColor.of(p.id), lineWidth: 2) }
                            }
                        }
                        .frame(height: 10)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Мир \(p.id): \(realm(p.id)), \(c) из \(tot) занятий")
                }
            }
            Text(rules.nextRankLine()).font(.caption).foregroundStyle(Palette.muted)
        }
    }
}

// MARK: - achievements

struct AchievementCard: View {
    let a: Achievement
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: achievementSymbol(a.icon))
                .font(.title3)
                .frame(width: 36, height: 36)
                .foregroundStyle(a.got ? Palette.onAccent : Palette.muted)
                .background(a.got ? Palette.sun : Palette.fill, in: RoundedRectangle(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 4) {
                Text(a.name).font(.subheadline.weight(.semibold))
                Text(a.desc).font(.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
                if !a.got {
                    Meter(value: a.pct, tint: Palette.sun)
                    Text("\(Int(min(a.value, a.goal).rounded(.down))) / \(Int(a.goal))").font(.caption2.monospacedDigit()).foregroundStyle(Palette.muted)
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

struct AchievementsStrip: View {
    @Environment(AppModel.self) private var model
    var all = false

    var body: some View {
        let ach = model.pythonRules.achievements()
        let got = ach.filter(\.got), next = ach.filter { !$0.got }.stableSorted { $0.pct > $1.pct }
        let shown = all ? ach : Array((Array(got.suffix(3).reversed()) + next).prefix(8))
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("\(got.count)/\(ach.count) получено", systemImage: "trophy").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                Spacer()
                Text("\(Int(model.pythonRules.xpParts().total)) XP").font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
            }
            Text("Достижения").font(.title3.weight(.bold))
            ForEach(shown) { AchievementCard(a: $0) }
        }
    }
}

// MARK: - «Повторение дня» on «Сегодня»

struct ReviewTodayCard: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    var body: some View {
        let course = model.pythonCourse
        let s = course.reviewSession(tried: model.reviewTried, lessons: model.courseLessons)
        let st = course.reviewDay()
        let passed = s.done.filter { $0.record?["outcome"] == .string("passed") }.count
        let started = !st.res.isEmpty
        Tile {
            HStack {
                Label("Ежедневный квест", systemImage: "arrow.counterclockwise").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                Spacer()
                Text("+\(Int(Site.rules.xp("review"))) XP за тему").font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
            }
            Text("Повторение дня").font(.title3.weight(.bold))
            if !s.list.isEmpty {
                if !s.done.isEmpty { Text("Готово \(s.done.count) из \(s.done.count + s.list.count): засчитано \(passed).").font(.subheadline) }
                ForEach(s.list, id: \.key) { r in
                    HStack(spacing: 10) {
                        Image(systemName: "arrow.counterclockwise.circle.fill").foregroundStyle(WorldColor.of(r.log.week.phase))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(course.reviewTitle(r)).font(.subheadline.weight(.semibold))
                            Text(course.reviewWhen(r, format: { fmtDay($0) })).font(.caption).foregroundStyle(JS.less(r.due, course.today) ? Palette.bad : Palette.muted)
                        }
                    }
                }
                Button { router.open(.review) } label: {
                    Label(started || !s.done.isEmpty ? "Продолжить повторение" : "Начать повторение", systemImage: "play.fill")
                }
                .buttonStyle(PillButtonStyle(primary: true))
                Text("\(s.list.count) \(plural(s.list.count, "тема", "темы", "тем")) · около \(s.list.count * 8) мин\(s.rest > 0 ? " · в очереди ещё \(s.rest)" : "")")
                    .font(.caption).foregroundStyle(Palette.muted)
            } else if !s.done.isEmpty {
                Text("Повторение дня готово: засчитано \(passed) из \(s.done.count).\(s.rest > 0 ? " В очереди ещё \(s.rest) \(plural(s.rest, "тема", "темы", "тем"))." : s.next.map { " Следующее — \(fmtDay($0))." } ?? "")")
                    .font(.subheadline)
                if s.rest > 0 {
                    let more = min(PythonCourse.reviewTopics, s.rest)
                    Button { model.editPython { $0.reviewMore() }; router.open(.review) } label: {
                        Label("Ещё \(more) \(plural(more, "тема", "темы", "тем"))", systemImage: "arrow.counterclockwise")
                    }
                    .buttonStyle(PillButtonStyle())
                }
            } else {
                Text(s.next.map { "На сегодня всё. Следующее повторение — \(fmtDay($0))." } ?? "Сроков повторения пока нет. После выполнения занятия появятся даты +1, +3, +7 и +14 дней.")
                    .font(.subheadline).foregroundStyle(Palette.muted)
            }
            Text("В каждой теме — вопрос, задача и «объясни своими словами» из самого занятия; ответы проверяет приложение. Тема засчитана, если задача решена и ошибок не больше одной, иначе она вернётся завтра.")
                .font(.caption).foregroundStyle(Palette.muted)
        }
    }
}

// MARK: - the streak calendar

struct StreakSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var month = String(StudyDate.today().prefix(7))
    @State private var selected: String?

    var body: some View {
        let rules = model.pythonRules, today = StudyDate.today(), by = rules.solvedDays(), sk = rules.streaks(), goal = Site.rules.streakGoal
        let pz = rules.pauseDates()
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("\(sk.current) \(plural(sk.current, "день", "дня", "дней")) подряд").font(.title2.weight(.bold))
                    HStack(spacing: 8) {
                        Stat(icon: AnyView(Image(systemName: "flame.fill").foregroundStyle(Palette.sun)), title: "\(sk.current)", caption: "текущая серия")
                        Stat(icon: AnyView(Image(systemName: "trophy")), title: "\(sk.best)", caption: "лучшая серия")
                        Stat(icon: AnyView(Image(systemName: "calendar")), title: "\(rules.goalDays())", caption: "дней с целью")
                        Stat(icon: AnyView(Image(systemName: "chevron.left.forwardslash.chevron.right")), title: "\(min(sk.today, 99))/\(goal)", caption: "задач сегодня")
                    }
                    HStack {
                        Button { step(-1) } label: { Image(systemName: "chevron.left") }.accessibilityLabel("Предыдущий месяц")
                        Spacer()
                        Text(monthName(month)).font(.headline)
                        Spacer()
                        Button { step(1) } label: { Image(systemName: "chevron.right") }
                            .disabled(month >= String(today.prefix(7)))
                            .accessibilityLabel("Следующий месяц")
                    }
                    let cells = monthCells(month)
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 7), spacing: 6) {
                        ForEach(["пн", "вт", "ср", "чт", "пт", "сб", "вс"], id: \.self) { Text($0).font(.caption2).foregroundStyle(Palette.muted) }
                        ForEach(Array(cells.enumerated()), id: \.offset) { _, d in
                            if let d {
                                let n = by[d] ?? 0, hit = n >= goal, future = JS.less(today, d)
                                let wd = StudyDate.weekday(d) ?? 1
                                Button { selected = d } label: {
                                    VStack(spacing: 2) {
                                        ZStack {
                                            Circle().fill(hit ? Palette.sun : n > 0 ? Palette.sun.opacity(0.25) : Color.clear).frame(width: 30, height: 30)
                                            if hit { Image(systemName: "flame.fill").font(.caption).foregroundStyle(.white) }
                                            else if n > 0 { Text("\(n)").font(.caption2.weight(.bold)) }
                                            if d == today { Circle().stroke(Palette.ink, lineWidth: 1.5).frame(width: 32, height: 32) }
                                            if d == selected { Circle().stroke(Palette.now, lineWidth: 2).frame(width: 34, height: 34) }
                                        }
                                        Text(String(Int(d.suffix(2)) ?? 0)).font(.caption2)
                                            .foregroundStyle(wd == 0 || wd == 6 || pz.contains(d) ? Palette.muted : Palette.ink)
                                    }
                                    .frame(maxWidth: .infinity)
                                    .opacity(future ? 0.35 : 1)
                                }
                                .buttonStyle(.plain)
                                .disabled(future)
                                .accessibilityLabel("\(fmtDay(d)): решено задач на код \(n)\(hit ? ", цель выполнена" : "")")
                            } else {
                                Color.clear.frame(height: 30)
                            }
                        }
                    }
                    if let sel = selected, sel.hasPrefix(month) { detail(sel, rules: rules, by: by) }
                    else { Text("Нажми на день — покажу, что в нём решено.").font(.caption).foregroundStyle(Palette.muted) }
                    Text("День засчитывается, когда решено \(goal) задач на код — в уроках курса и задачах недель; тестовые вопросы не считаются. Выходные, сегодняшний ещё не набранный день и паузы серию не прерывают. Задачи, засчитанные со Stepik, в серию не идут.")
                        .font(.caption).foregroundStyle(Palette.muted)
                }
                .padding(16)
            }
            .background(Palette.bg)
            .navigationTitle("Серия")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Готово") { dismiss() } } }
        }
    }

    func detail(_ d: String, rules: PythonRules, by: [String: Int]) -> some View {
        let n = by[d] ?? 0, goal = Site.rules.streakGoal
        let list = rules.streakDayTasks(d, content: model.weeks, index: model.lessonsIndex, lessons: model.courseLessons)
        let site = rules.minutesOnSite(d), plan = rules.planHours(d)
        let fb = model.focus.engine.done(d).count, fx = model.focus.engine.broken(d)
        var line = "\(fmtDay(d)) · решено задач на код: \(n)" + (n >= goal ? " — цель выполнена" : " из \(goal)")
        if site > 0 { line += " · в приложении и на сайте \(hm(site))" }
        if plan > 0 { line += " · план \(plan) ч" }
        if fb > 0 || fx > 0 { line += " · фокус-блоков \(fb)" + (fb > 0 ? " (\(hm(model.focus.engine.doneMinutes(d))))" : "") + (fx > 0 ? ", сорвано \(fx)" : "") }
        return Tile {
            Text(line).font(.subheadline.weight(.semibold))
            if list.isEmpty { Text("В этот день задач на код не решено.").font(.caption).foregroundStyle(Palette.muted) }
            ForEach(Array(list.prefix(12).enumerated()), id: \.offset) { _, x in Text("• " + x).font(.caption) }
            if list.count > 12 { Text("…и ещё \(list.count - 12)").font(.caption).foregroundStyle(Palette.muted) }
        }
    }

    func step(_ k: Int) {
        let y = Int(month.prefix(4)) ?? 2026, m = Int(month.suffix(2)) ?? 1
        var mm = m + k, yy = y
        if mm < 1 { mm = 12; yy -= 1 }
        if mm > 12 { mm = 1; yy += 1 }
        let next = String(format: "%04d-%02d", yy, mm)
        month = min(next, String(StudyDate.today().prefix(7)))
        selected = nil
    }

    func monthCells(_ mon: String) -> [String?] {
        let y = Int(mon.prefix(4)) ?? 2026, m = Int(mon.suffix(2)) ?? 1
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let first = cal.date(from: DateComponents(year: y, month: m, day: 1))!
        let len = cal.range(of: .day, in: .month, for: first)?.count ?? 30
        let lead = ((StudyDate.weekday(mon + "-01") ?? 1) + 6) % 7
        return Array(repeating: nil, count: lead) + (1...len).map { String(format: "%@-%02d", mon, $0) }
    }

    func monthName(_ mon: String) -> String {
        let names = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"]
        let m = (Int(mon.suffix(2)) ?? 1) - 1
        return "\(names[max(0, min(11, m))].capitalized) \(mon.prefix(4))"
    }
}

// MARK: - the week check

struct WeekCheckSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let n: Int
    @State private var form: [String: String] = [:]
    @State private var error: String?
    @State private var date = Date()
    @State private var examOpen = false

    var body: some View {
        let w = Site.curriculum.week(n)!
        let raw = Site.curriculum.weekJSON(n)
        let total = model.pythonRules.scoreTotal(.object(form.mapValues { .string($0) }))
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Проверка недели \(n) · босс недели").font(.caption.weight(.semibold)).foregroundStyle(WorldColor.of(w.phase))
                        Text(w.title).font(.title3.weight(.bold))
                    }
                    gauge(total)
                }
                Section { ExamCard(n: n, open: $examOpen) }
                Section("Задачи проверки") {
                    Text("Сначала код, самостоятельная задача, отладка и объяснение. Проверяющий вручную ставит баллы.").font(.caption).foregroundStyle(Palette.muted)
                    LabeledContent("Задача") { Text(JS.text(raw?["exam"])).font(.subheadline).multilineTextAlignment(.trailing) }
                    LabeledContent("Поиск ошибки") { Text(JS.text(raw?["debug"])).font(.subheadline).multilineTextAlignment(.trailing) }
                }
                Section("Проверка") {
                    DatePicker("Дата проверки", selection: $date, in: ...Date(), displayedComponents: .date)
                        .environment(\.timeZone, TimeZone(identifier: "Asia/Qyzylorda")!)
                        .onChange(of: date) { _, d in form["date"] = StudyDate.today(d) }
                    TextField("Кто проверил", text: bind("reviewer"), prompt: Text("Наставник / преподаватель / самопроверка"))
                    ForEach(Site.rules.weights, id: \.key) { wt in
                        HStack {
                            Text(wt.title).font(.subheadline)
                            Spacer()
                            TextField("—", text: bind(wt.key)).keyboardType(.numberPad).multilineTextAlignment(.trailing).frame(width: 56)
                            Text("/ \(Int(wt.max))").font(.subheadline).foregroundStyle(Palette.muted)
                        }
                    }
                }
                Section("Доказательства по критериям") {
                    TextField("Ссылки/файлы и факты: задача, код, проверки, отладка, объяснение, помощь, документация.", text: bind("evidence"), axis: .vertical)
                        .lineLimit(3...8)
                }
                Section("Отзыв ИИ на проверку") {
                    AICheckBox(key: "w\(n)d5:week") { model.pythonCourse.aiWeekBody(n, form) }
                }
                Section("Решение по результату") {
                    Picker("Решение", selection: bind("decision")) {
                        ForEach(PythonCourse.scoreDecisions, id: \.self) { Text($0).tag($0) }
                    }
                    TextField("Повторяющаяся ошибка и план пяти следующих занятий", text: bind("next"), axis: .vertical).lineLimit(2...6)
                }
                Section {
                    if let error { Text(error).foregroundStyle(Palette.bad) }
                    Button { save() } label: { Text("Сохранить проверку").frame(maxWidth: .infinity) }
                        .buttonStyle(PillButtonStyle(primary: true))
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                } footer: {
                    Text("Неполные поля сохраняются как черновик без итоговой оценки. При красном результате решение «двигаться дальше» недопустимо. Жёлтый результат требует адресного повторения.")
                }
            }
            .navigationTitle("Проверка недели")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Закрыть") { dismiss() } } }
            .navigationDestination(isPresented: $examOpen) { ExamView(n: n) }
            .onChange(of: model.pythonState?["scores"]?[String(n)]) { _, _ in form = model.pythonCourse.score(n) }
            .onAppear {
                #if DEBUG
                if model.demo, ProcessInfo.processInfo.arguments.contains("-ApolloDemoExam") { examOpen = true }
                #endif
                form = model.pythonCourse.score(n)
                if let d = StudyDate.noon(form["date"] ?? "") { date = d }
            }
        }
    }

    func bind(_ k: String) -> Binding<String> { Binding(get: { form[k] ?? "" }, set: { form[k] = $0; error = nil }) }

    func gauge(_ total: Double?) -> some View {
        HStack(spacing: 12) {
            ZStack {
                Circle().trim(from: 0.5, to: 1).stroke(Palette.fill, style: StrokeStyle(lineWidth: 8, lineCap: .round))
                Circle().trim(from: 0.5, to: 0.5 + 0.5 * (total ?? 0) / 100).stroke(scoreColor(total), style: StrokeStyle(lineWidth: 8, lineCap: .round))
            }
            .frame(width: 64, height: 64)
            .rotationEffect(.degrees(0))
            VStack(alignment: .leading, spacing: 2) {
                Text(total.map { "\(Int($0))/100" } ?? "—/100").font(.title3.weight(.bold).monospacedDigit())
                Text(total == nil ? "Неполные поля — черновик без итоговой оценки" : total! >= 80 ? "Зелёный · босс недели повержен" : total! >= 60 ? "Жёлтый · адресное повторение" : "Красный · повторить тему")
                    .font(.caption).foregroundStyle(Palette.muted)
            }
        }
        .accessibilityElement(children: .combine)
    }

    func save() {
        let f = form, week = n
        let r = model.editPython { $0.saveScore(week, f) }
        if case .refused(let why) = r { error = why; return }
        let total = model.pythonRules.scoreTotal(.object(f.mapValues { .string($0) }))
        model.showToast(total == nil ? "Черновик сохранён без итоговой оценки." : "Результат проверки сохранён.")
        dismiss()
    }
}

// MARK: - a world check

struct GateSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let id: Int
    @State private var error: String?

    var body: some View {
        let p = Site.curriculum.phases.first { $0.id == id }!
        let rules = model.pythonRules, ticks = rules.gateTicks(id), won = rules.isPassed(id)
        let raw = Site.curriculum.raw["phases"]?.array?.first { $0["id"] == .number(Double(id)) }
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Испытание мира \(id) · \(fmtDay(rules.scheduled(p.firstWeek))) – \(fmtDay(rules.scheduled(p.lastWeek, 6)))")
                            .font(.caption.weight(.semibold)).foregroundStyle(WorldColor.of(id))
                        Text("\(Site.rules.worlds[id - 1].boss) · \(p.title)").font(.title2.weight(.bold))
                    }
                    Text(p.goal)
                    Note { Text("**Результат этапа:** \(JS.text(raw?["artifact"]))") }
                    Tile {
                        Label("Чек-лист испытания", systemImage: "list.bullet").font(.headline)
                        ForEach(Array(p.gate.enumerated()), id: \.offset) { i, t in
                            Toggle(isOn: Binding(get: { ticks[i] }, set: { on in let ph = id; model.editPython { $0.setGate(ph, i, on) } })) {
                                Text(t).font(.subheadline)
                            }
                            .toggleStyle(CheckToggle())
                        }
                    }
                    Tile {
                        Label("Условия фиксации", systemImage: "shield").font(.headline)
                        ForEach(Array(rules.gateRequirements(id).enumerated()), id: \.offset) { _, r in
                            Label(r.text, systemImage: r.ok ? "checkmark.circle.fill" : "xmark.circle")
                                .font(.subheadline).foregroundStyle(r.ok ? Palette.ok : Palette.muted)
                        }
                    }
                    Text(id == 1 ? "Предпосылки: уже знакомые ввод, переменные и условия; текущие слабые места проверяем заново."
                                 : "Предпосылки: проверенные ключевые знания этапа «\(Site.curriculum.phases[id - 2].title)». Открытые недели можно читать заранее, но это не подтверждает готовность.")
                        .font(.caption).foregroundStyle(Palette.muted)
                    Text("Для отметки нужны все пункты, итог этапа ≥80, средняя самостоятельность ≥2 и выполненные задачи минимум на двух разных датах. Это твоя запись результатов проверки.")
                        .font(.caption).foregroundStyle(Palette.muted)
                    if let error { Text(error).font(.subheadline).foregroundStyle(Palette.bad) }
                    Button {
                        let ph = id
                        let r = model.editPython { $0.togglePass(ph) }
                        if case .refused(let why) = r { error = why } else if !won { model.showToast("Результат проверки этапа записан."); dismiss() }
                    } label: {
                        Label(won ? "Снять отметку проверки" : "Зафиксировать проверку этапа", systemImage: won ? "xmark" : "crown")
                    }
                    .buttonStyle(PillButtonStyle(primary: !won))
                }
                .padding(16)
            }
            .background(Palette.bg)
            .navigationTitle("Испытание мира \(id)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Готово") { dismiss() } } }
        }
    }
}

/// A checkbox line, as the site's check lists.
struct CheckToggle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: configuration.isOn ? "checkmark.square.fill" : "square")
                    .font(.title3)
                    .foregroundStyle(configuration.isOn ? Palette.ok : Palette.muted)
                configuration.label.frame(maxWidth: .infinity, alignment: .leading)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(configuration.isOn ? [.isSelected] : [])
    }
}
