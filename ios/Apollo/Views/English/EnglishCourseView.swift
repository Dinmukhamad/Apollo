import ApolloCore
import SwiftUI

/// Where the English screens lead: a day of a month.
enum EnRoute: Hashable {
    case day(Int, Int)
}

enum EnSection: String, CaseIterable, Identifiable {
    case today, month, cards, progress
    var id: String { rawValue }
    var title: String {
        switch self {
        case .today: return "Сегодня"
        case .month: return "Месяц"
        case .cards: return "Карточки"
        case .progress: return "Прогресс"
        }
    }
    var place: String { "Английский · \(title)" }
}

/// The English course (public/english.js): «Сегодня», the month, the cards and the progress.
struct EnglishCourseView: View {
    @Environment(AppModel.self) private var model
    @State var section: EnSection
    @State private var streakOpen = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Picker("Раздел", selection: $section) {
                    ForEach(EnSection.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                if model.enMonths.isEmpty {
                    if let e = model.enMonthsError {
                        Note(tint: Palette.bad) { Text(e) }
                        Button("Попробовать ещё раз") { Task { await model.loadEnglish() } }.buttonStyle(PillButtonStyle())
                    } else {
                        ProgressView("Загружаю уроки…").frame(maxWidth: .infinity).padding(.top, 40)
                    }
                } else {
                    switch section {
                    case .today: EnTodaySection(section: $section, streakOpen: $streakOpen)
                    case .month: EnMonthSection()
                    case .cards: EnCardsSection()
                    case .progress: EnProgressSection(streakOpen: $streakOpen)
                    }
                }
            }
            .padding(16)
        }
        .background(Palette.bg)
        .navigationTitle("English")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.refresh(); await model.loadEnglish() }
        .task { await model.loadEnglish() }
        .onAppear { enter() }
        .onChange(of: section) { enter() }
        .onDisappear { model.speech.stop() }
        .sheet(isPresented: $streakOpen) { EnStreakSheet().presentationDetents([.large]) }
    }

    func enter() {
        model.place = .english
        model.screen = TutorContext(course: "en", place: section.place, kind: "page")
        model.screenWork = { "" }
        model.speech.stop()
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-ApolloDemoStreak") { streakOpen = true }
        #endif
    }
}

// MARK: - Сегодня

struct EnTodaySection: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Binding var section: EnSection
    @Binding var streakOpen: Bool

    var body: some View {
        let c = model.englishCourse, today = StudyDate.today(), w = c.whereAmI(today: today)
        let xp = c.xpTotal(), lv = EnglishCourse.rank(xp), due = c.dueCards(today: today).count
        VStack(alignment: .leading, spacing: 16) {
            Text(verbatim: "Сегодня \(c.minutes(on: today)) мин. Урок — 30 минут: фразы дня и четыре задания с проверкой Claude.")
                .foregroundStyle(Palette.muted)
            if !w.debts.isEmpty {
                Tile {
                    Label("Сначала — повтор", systemImage: "arrow.counterclockwise").font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
                    Text("\(w.debts.count) \(plural(w.debts.count, "задание", "задания", "заданий")) переделать").font(.title3.weight(.bold))
                    Text("Не сдано с первого раза: переделай перед новым уроком. За зачёт с повтора — половина XP.")
                        .font(.subheadline).foregroundStyle(Palette.muted)
                    ForEach(w.debts, id: \.task!.id) { x in
                        Button { router.path.append(EnRoute.day(x.m, x.day.n)) } label: {
                            EnDayRow(n: x.task!.isLessonSlot ? x.task!.slot : "!", title: "\(x.task!.id) · \(x.task!.typeName)",
                                     caption: "День \(x.day.n) «\(x.day.title)» · было \(EnglishCourse.int(x.state!.tries.last?["score"]))/10",
                                     side: "+\(x.state!.xpNext) XP")
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            nextTile(c, w, today)
            EnStreakTile(s: c.streak(today: today)) { streakOpen = true }
            if !w.later.isEmpty {
                Note { Label("Повтор завтра: \(w.later.map { $0.task!.id }.joined(separator: ", ")).", systemImage: "arrow.counterclockwise") }
            }
            Tile {
                HStack { Text(lv.name).font(.title3.weight(.bold)); Spacer(); Chip(text: "\(xp) XP") }
                Meter(value: lv.pct, tint: Palette.sun)
                Text(lv.next.map { "До звания «\($0.name)» — \($0.xp - xp) XP. XP дают только сданные задания." } ?? "Высшее звание курса. XP дают только сданные задания.")
                    .font(.caption).foregroundStyle(Palette.muted)
                Button { section = .progress } label: { Label("Таблица XP", systemImage: "chart.bar") }.buttonStyle(PillButtonStyle())
            }
            Tile {
                HStack {
                    Text("Карточки").font(.title3.weight(.bold)); Spacer()
                    Text(due > 0 ? "\(due) на сегодня" : "всё повторено").font(.caption.weight(.semibold))
                        .foregroundStyle(due > 0 ? Palette.now : Palette.ok)
                }
                Text("Фразы сделанных уроков и твои ошибки из проверки возвращаются через 1, 3, 7, 14 и 30 дней.")
                    .font(.caption).foregroundStyle(Palette.muted)
                Button { section = .cards } label: { Label("Повторить", systemImage: "rectangle.stack") }.buttonStyle(PillButtonStyle())
            }
        }
    }

    @ViewBuilder
    func nextTile(_ c: EnglishCourse, _ w: EnglishCourse.Where, _ today: String) -> some View {
        if let at = w.at {
            // the pace: a new lesson a calendar day; the next one can be opened, but «Сегодня» suggests rest
            let rested = !c.tried(at.m, at.day) && c.lessonOn(today)
            Tile {
                if rested {
                    Text("Урок дня сделан").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                    Text("Завтра: день \(at.day.n) · \(at.day.title)").font(.title3.weight(.bold))
                    Text("Новое лучше ложится после сна. Сегодня — карточки и бонус-разговор, если он не сделан.").foregroundStyle(Palette.muted)
                    Button { section = .cards } label: { Label("Карточки", systemImage: "rectangle.stack") }.buttonStyle(PillButtonStyle(primary: true))
                    Button("Всё равно открыть день \(at.day.n)") { router.path.append(EnRoute.day(at.m, at.day.n)) }.font(.subheadline)
                } else {
                    let month = c.month(at.m)
                    Text("Месяц \(at.m) · неделя \(at.day.week) · день \(at.day.n) из \(month?.days.count ?? 20) · \(at.day.kindName)")
                        .font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
                    Text(at.day.title).font(.title2.weight(.bold))
                    if !at.day.grammar.isEmpty {
                        MDText(text: "Грамматика дня: " + at.day.grammar, font: .subheadline).foregroundStyle(Palette.muted)
                    } else if let g = month?.week(of: at.day)?.goal, !g.isEmpty {
                        MDText(text: g, font: .subheadline).foregroundStyle(Palette.muted)
                    }
                    EnTaskBar(m: at.m, day: at.day)
                    Text(at.day.tasks.map { t in
                        let s = c.taskState(at.m, t, today: today)
                        return (s.passed ? "✓ " : s.failed ? "✗ " : "") + (t.isLessonSlot ? t.slot + " " : "") + t.typeName
                    }.joined(separator: " · ")).font(.caption).foregroundStyle(Palette.muted)
                    Button { router.path.append(EnRoute.day(at.m, at.day.n)) } label: {
                        Text("\(c.tried(at.m, at.day) ? "Продолжить" : "Начать") · \(at.day.minutes)")
                    }
                    .buttonStyle(PillButtonStyle(primary: true))
                }
            }
        } else {
            Tile {
                Text("Месяц \(w.last?.m ?? 1) пройден").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                Text("Все уроки сданы").font(.title2.weight(.bold))
                if let r = w.last?.month.reward { MDText(text: "**Награда месяца:** " + r) }
                Text("Пока — карточки и повторы. Следующий месяц появится, когда будет готов.").font(.subheadline).foregroundStyle(Palette.muted)
            }
        }
    }
}

/// a row of a day or a task: a number, a title with a caption, something on the right
struct EnDayRow: View {
    let n: String
    let title: String
    let caption: String
    var side: String = ""
    var done = false
    var now = false

    var body: some View {
        HStack(spacing: 12) {
            Group {
                if done { Image(systemName: "checkmark") } else { Text(n) }
            }
            .font(.subheadline.weight(.bold))
            .frame(width: 34, height: 34)
            .foregroundStyle(done ? Palette.ok : now ? Palette.onAccent : Palette.ink)
            .background(done ? Palette.ok.opacity(0.14) : now ? Palette.accent : Palette.fill, in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading)
                if !caption.isEmpty { MDText(text: caption, font: .caption).foregroundStyle(Palette.muted).multilineTextAlignment(.leading) }
            }
            Spacer(minLength: 4)
            if !side.isEmpty { Text(side).font(.caption).foregroundStyle(Palette.muted).lineLimit(1) }
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(Palette.muted)
        }
        .contentShape(Rectangle())
        .padding(.vertical, 4)
    }
}

/// the strip of the day's tasks: green — passed, red — not passed, grey — not handed in yet (barHtml)
struct EnTaskBar: View {
    @Environment(AppModel.self) private var model
    let m: Int
    let day: EnDay
    var body: some View {
        let c = model.englishCourse, today = StudyDate.today()
        HStack(spacing: 4) {
            ForEach(day.tasks) { t in
                let s = c.taskState(m, t, today: today)
                Capsule().fill(s.passed ? Palette.ok : s.failed ? Palette.bad : Palette.fill)
                    .opacity(t.type == "bonus" && !s.tried ? 0.5 : 1)
                    .frame(height: 6)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Задания дня: сдано \(day.tasks.filter { c.taskState(m, $0, today: today).passed }.count) из \(day.tasks.count)")
    }
}

// MARK: - Месяц

struct EnMonthSection: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    var body: some View {
        let c = model.englishCourse, today = StudyDate.today(), w = c.whereAmI(today: today)
        VStack(alignment: .leading, spacing: 16) {
            ForEach(c.months, id: \.n) { month in
                let m = month.n
                let got = month.days.reduce(0) { $0 + c.dayXP(m, $1) }, max = month.days.reduce(0) { $0 + $1.maxXP }
                let done = month.days.filter { c.dayDone(m, $0, today: today) }.count
                VStack(alignment: .leading, spacing: 6) {
                    Text("Месяц \(m) · \(month.days.count) уроков · \(month.weeks.count) недели").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                    Text(month.title).font(.largeTitle.weight(.bold))
                    ForEach(Array(month.intro.enumerated()), id: \.offset) { _, p in MDText(text: p).foregroundStyle(Palette.muted) }
                }
                Tile {
                    HStack { Text("Прогресс месяца").font(.title3.weight(.bold)); Spacer(); Chip(text: "\(got) из \(max) XP") }
                    Meter(value: max > 0 ? Double(got) / Double(max) : 0)
                    Text("Сделано уроков: \(done) из \(month.days.count). Задание сдаётся кнопкой «Сдать на проверку» — критерии приложение подставляет само, XP записывается в «Прогресс».")
                        .font(.caption).foregroundStyle(Palette.muted)
                    ForEach(Array(month.guide.enumerated()), id: \.offset) { _, g in
                        DisclosureGroup { EnBlocksView(blocks: g.blocks).padding(.top, 8) } label: { Text(g.title).font(.subheadline.weight(.semibold)) }
                            .tint(Palette.ink)
                    }
                }
                ForEach(month.weeks, id: \.n) { wk in
                    Tile {
                        Text("Неделя \(wk.n)").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                        Text(wk.title).font(.title3.weight(.bold))
                        if !wk.goal.isEmpty { MDText(text: wk.goal, font: .subheadline).foregroundStyle(Palette.muted) }
                        ForEach(month.days.filter { $0.week == wk.n }) { d in
                            let done = c.dayDone(m, d, today: today), passed = c.dayPassed(m, d, today: today), tried = c.tried(m, d)
                            Button { router.path.append(EnRoute.day(m, d.n)) } label: {
                                EnDayRow(n: "\(d.n)", title: (d.isBoss ? "⚔︎ " : "") + d.title,
                                         caption: d.isBoss ? d.tasks.map(\.typeName).joined(separator: " · ") : d.grammar,
                                         side: (tried ? "\(c.dayXP(m, d))/\(d.maxXP) XP" : "\(d.maxXP) XP") + (done && !passed ? " · есть повтор" : ""),
                                         done: passed, now: w.at?.day.id == d.id)
                            }
                            .buttonStyle(.plain)
                        }
                        if let r = wk.reward { MDText(text: "**Награда за босса:** " + r, font: .subheadline) }
                    }
                }
                if let r = month.reward {
                    Tile {
                        Label("Награда месяца", systemImage: "crown").font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
                        MDText(text: r)
                    }
                }
            }
        }
    }
}

/// the blocks of the month's guide: paragraphs, lists, tables, code (blocksHtml)
struct EnBlocksView: View {
    let blocks: [EnBlock]
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                switch b {
                case .paragraph(let t): MDText(text: t, font: .subheadline)
                case .heading(let t): MDText(text: t, font: .headline)
                case .code(let t): CodeBlock(code: t)
                case .list(let ordered, let items):
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(items.enumerated()), id: \.offset) { i, x in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text(ordered ? "\(i + 1)." : "•").font(.subheadline).foregroundStyle(Palette.muted)
                                MDText(text: x, font: .subheadline)
                            }
                        }
                    }
                case .table(let t): EnTableView(table: t)
                }
            }
        }
    }
}

/// a table of the material; with `sayColumn` its cells can be heard
struct EnTableView: View {
    @Environment(AppModel.self) private var model
    let table: EnTable
    var sayColumn: Int? = nil

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 8) {
                GridRow { ForEach(Array(table.head.enumerated()), id: \.offset) { _, h in Text(h).font(.caption.weight(.semibold)).foregroundStyle(Palette.muted) } }
                Divider()
                ForEach(Array(table.rows.enumerated()), id: \.offset) { _, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { i, cell in
                            HStack(spacing: 6) {
                                if i == sayColumn { SayButton(text: cell) }
                                MDText(text: cell, font: .subheadline)
                            }
                            .frame(maxWidth: 260, alignment: .leading)
                        }
                    }
                }
            }
            .padding(12)
        }
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// the speaker button of a phrase (sayBtn)
struct SayButton: View {
    @Environment(AppModel.self) private var model
    let text: String
    var slow = false
    var body: some View {
        Button { model.speech.say(text, slow: slow, rate: model.englishCourse.rate) } label: {
            Image(systemName: model.speech.speaking == text ? "speaker.wave.3.fill" : "speaker.wave.2")
                .font(.subheadline)
                .frame(width: 30, height: 30)
                .background(Palette.fill, in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Прослушать")
    }
}

// MARK: - Карточки

struct EnCardsSection: View {
    @Environment(AppModel.self) private var model
    @State private var queue: [String]?
    @State private var shown = false
    @State private var done = 0
    @State private var again: Set<String> = []
    @State private var en = ""
    @State private var ru = ""

    var body: some View {
        let c = model.englishCourse
        VStack(alignment: .leading, spacing: 16) {
            Text("Сначала скажи вслух по-английски, потом проверь себя.").foregroundStyle(Palette.muted)
            Tile { flash(c) }
            Tile {
                Text("Своя фраза").font(.title3.weight(.bold))
                Text("То, что захотелось сказать по-английски, но не получилось.").font(.caption).foregroundStyle(Palette.muted)
                TextField("По-английски", text: $en).textInputAutocapitalization(.sentences).autocorrectionDisabled()
                    .padding(10).background(Palette.fill, in: RoundedRectangle(cornerRadius: 10))
                TextField("По-русски", text: $ru).padding(10).background(Palette.fill, in: RoundedRectangle(cornerRadius: 10))
                    .onSubmit(addOwn)
                Button("Добавить", action: addOwn).buttonStyle(PillButtonStyle())
            }
            let all = c.cards.sorted { JS.less(JS.text($0.value["due"]), JS.text($1.value["due"])) }
            Tile {
                Text("Все карточки · \(all.count)").font(.title3.weight(.bold))
                if all.isEmpty {
                    Text("Карточки появятся после первого урока: фразы дня и ошибки из проверки.").foregroundStyle(Palette.muted)
                }
                ForEach(all.prefix(100), id: \.key) { _, card in
                    HStack(spacing: 8) {
                        SayButton(text: JS.text(card["en"]))
                        (Text(JS.text(card["en"])) + Text(" — " + JS.text(card["ru"])).foregroundColor(Palette.muted)).font(.subheadline)
                        Spacer(minLength: 4)
                        Text(fmtDay(card["due"]?.string)).font(.caption).foregroundStyle(Palette.muted)
                    }
                }
            }
        }
        .onAppear { if queue == nil { queue = c.dueCards(today: StudyDate.today()).prefix(30).map(\.id) } }
    }

    @ViewBuilder
    func flash(_ c: EnglishCourse) -> some View {
        if let id = queue?.first, let card = c.cards[id] {
            VStack(spacing: 14) {
                Text("Осталось \(queue!.count)").font(.caption).foregroundStyle(Palette.muted)
                Text(JS.text(card["ru"])).font(.title2.weight(.semibold)).multilineTextAlignment(.center)
                if shown {
                    Text(JS.text(card["en"])).font(.title2.weight(.bold)).multilineTextAlignment(.center)
                    SayButton(text: JS.text(card["en"]))
                    HStack {
                        Button("Ещё раз") { answer(id, knew: false) }.buttonStyle(PillButtonStyle())
                        Button("Знаю") { answer(id, knew: true) }.buttonStyle(PillButtonStyle(primary: true))
                    }
                } else {
                    Text("Скажи вслух по-английски и проверь себя.").font(.caption).foregroundStyle(Palette.muted)
                    Button("Показать") {
                        shown = true
                        model.speech.say(JS.text(card["en"]), rate: c.rate)
                    }
                    .buttonStyle(PillButtonStyle(primary: true))
                }
            }
            .frame(maxWidth: .infinity)
        } else {
            Note(tint: Palette.ok) { Text(done > 0 ? "Повторено карточек: \(done)." : "Сегодня повторять нечего.") }
        }
    }

    /// answerFlash(): a forgotten card shown again stays for tomorrow, it does not go 3 days ahead
    func answer(_ id: String, knew: Bool) {
        guard var q = queue, !q.isEmpty else { return }
        q.removeFirst()
        if !again.contains(id) { model.editEnglish { c, now in c.answerCard(id, knew: knew, now: now) } }
        if !knew && !again.contains(id) { again.insert(id); q.append(id) }
        done += 1
        shown = false
        queue = q
    }

    func addOwn() {
        let e = en.jsTrimmed, r = ru.jsTrimmed
        guard !e.isEmpty, !r.isEmpty else { model.showToast("Нужны обе строки."); return }
        let added = model.editEnglish { c, now in c.addCard(e, r, from: "own", now: now) }
        if !added { model.showToast("Такая карточка уже есть."); return }
        model.showToast("Добавлено. Вернётся завтра.")
        en = ""; ru = ""
    }
}
