import ApolloCore
import SwiftUI

/// The streak tile (streakTileHtml): the flame, the days, today's minutes against the goal, the week.
struct EnStreakTile: View {
    let s: EnglishCourse.Streak
    let open: () -> Void

    var status: String {
        let left = max(0, s.goal - s.minutes), next = EnglishCourse.milestones.first { $0 > s.current }
        func days(_ n: Int) -> String { "\(n) \(plural(n, "день", "дня", "дней"))" }
        if s.doneToday { return "Огонёк дня горит." + (next.map { " До отметки «\(days($0))» — \(days($0 - s.current))." } ?? "") }
        if s.current == 0 { return "Сделай урок или набери \(s.goal) минут английского — и начнётся серия." }
        if s.risk { return "Сегодня без пропуска: урок или ещё \(left) мин, иначе серия начнётся с нуля — выходной на этой неделе уже был." }
        return "Урок или ещё \(left) мин — и огонёк дня зажжётся. Пропуск сегодня станет выходным недели — серия сохранится."
    }

    var body: some View {
        Button(action: open) {
            Tile {
                HStack(alignment: .center, spacing: 12) {
                    Image(systemName: "flame.fill").font(.system(size: 34)).foregroundStyle(s.doneToday ? Palette.sun : Palette.muted)
                    VStack(alignment: .leading, spacing: 0) {
                        Text("\(s.current)").font(.system(size: 34, weight: .bold, design: .rounded))
                        Text("\(plural(s.current, "день", "дня", "дней")) подряд").font(.caption).foregroundStyle(Palette.muted)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text("рекорд \(s.best)")
                        Text("\(min(s.minutes, 999)) / \(s.goal) мин")
                    }
                    .font(.caption).foregroundStyle(Palette.muted)
                }
                Meter(value: s.doneToday ? 1 : min(1, Double(s.minutes) / Double(max(1, s.goal))), tint: Palette.sun)
                Text(status).font(.subheadline).foregroundStyle(s.risk ? Palette.bad : Palette.ink).multilineTextAlignment(.leading)
                EnWeekStrip(s: s)
            }
        }
        .buttonStyle(.plain)
        .accessibilityHint("Открывает календарь серии")
    }
}

enum EnDays {
    static let names = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]
    /// monday(d)
    static func monday(_ d: String) -> String { StudyDate.add(d, -(((StudyDate.weekday(d) ?? 1) + 6) % 7)) ?? d }

    static func color(_ mark: String) -> Color {
        switch mark {
        case "done": return Palette.sun
        case "rest": return Palette.ok.opacity(0.5)
        case "miss": return Palette.bad.opacity(0.35)
        default: return Palette.fill
        }
    }
}

/// the week of the streak tile (weekStrip)
struct EnWeekStrip: View {
    let s: EnglishCourse.Streak
    var body: some View {
        let start = EnDays.monday(s.now)
        HStack {
            ForEach(0..<7, id: \.self) { i in
                let d = StudyDate.add(start, i) ?? start, m = s.mark(d)
                VStack(spacing: 4) {
                    Text(EnDays.names[i]).font(.caption2).foregroundStyle(Palette.muted)
                    ZStack {
                        Circle().fill(EnDays.color(m)).frame(width: 26, height: 26)
                        if d == s.now { Circle().stroke(Palette.ink, lineWidth: 1.5).frame(width: 26, height: 26) }
                        if m == "done" { Image(systemName: "flame.fill").font(.caption2).foregroundStyle(.white) }
                    }
                }
                .frame(maxWidth: .infinity)
            }
        }
    }
}

/// The streak's calendar (streakDialogHtml): a month by days, the goal of the day.
struct EnStreakSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var month = String(StudyDate.today().prefix(7))

    var body: some View {
        let c = model.englishCourse, s = c.streak(today: StudyDate.today())
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Grid(horizontalSpacing: 12, verticalSpacing: 12) {
                        GridRow {
                            stat("\(s.current)", "текущая серия"); stat("\(s.best)", "лучшая серия")
                        }
                        GridRow {
                            stat("\(s.total)", "дней с огоньком"); stat("\(min(s.minutes, 999))/\(s.goal)", "минут сегодня")
                        }
                    }
                    HStack {
                        Button { shift(-1) } label: { Image(systemName: "chevron.left") }.accessibilityLabel("Предыдущий месяц")
                        Spacer()
                        Text(monthName).font(.headline)
                        Spacer()
                        Button { shift(1) } label: { Image(systemName: "chevron.right") }.disabled(month >= String(s.now.prefix(7))).accessibilityLabel("Следующий месяц")
                    }
                    calendar(c, s)
                    VStack(alignment: .leading, spacing: 4) {
                        Label("урок или \(s.goal) мин", systemImage: "flame.fill").foregroundStyle(Palette.sun)
                        Label("начато", systemImage: "circle.lefthalf.filled").foregroundStyle(Palette.muted)
                        Label("выходной — серия цела", systemImage: "circle.fill").foregroundStyle(Palette.ok.opacity(0.6))
                    }
                    .font(.caption)
                    Text("Огонёк дня загорается за сделанный урок или \(s.goal) минут английского. Один пропуск раз в 7 дней — выходной, серию не обрывает; два пропуска подряд или второй за неделю — серия с нуля. У Python-курса своя серия.")
                        .font(.caption).foregroundStyle(Palette.muted)
                    Text("Цель дня").font(.subheadline.weight(.semibold))
                    HStack {
                        ForEach([15, 30, 45, 60], id: \.self) { n in
                            Button("\(n) мин") { model.editEnglish { c, now in c.setGoal(n, now: now) } }
                                .buttonStyle(PillButtonStyle(primary: s.goal == n))
                        }
                    }
                }
                .padding(16)
            }
            .background(Palette.bg)
            .navigationTitle("\(s.current) \(plural(s.current, "день", "дня", "дней")) подряд")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Готово") { dismiss() } } }
        }
    }

    func stat(_ v: String, _ caption: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(v).font(.title2.weight(.bold))
            Text(caption).font(.caption).foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12))
    }

    var monthName: String {
        guard let d = StudyDate.noon(month + "-01") else { return month }
        let f = DateFormatter()
        f.locale = Locale(identifier: "ru_RU"); f.timeZone = TimeZone(identifier: "UTC"); f.dateFormat = "LLLL yyyy"
        return f.string(from: d).capitalizedFirst
    }

    func shift(_ k: Int) {
        guard let d = StudyDate.noon(month + "-01") else { return }
        var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "UTC")!
        let x = cal.date(byAdding: .month, value: k, to: d)!, comps = cal.dateComponents([.year, .month], from: x)
        let m = String(format: "%04d-%02d", comps.year!, comps.month!)
        month = min(m, String(StudyDate.today().prefix(7)))
    }

    func calendar(_ c: EnglishCourse, _ s: EnglishCourse.Streak) -> some View {
        let first = month + "-01", lead = ((StudyDate.weekday(first) ?? 1) + 6) % 7
        var len = 28
        while len < 31, let d = StudyDate.add(first, len), d.hasPrefix(month) { len += 1 }
        let cells: [String?] = Array(repeating: nil, count: lead) + (0..<len).map { StudyDate.add(first, $0) }
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 7), spacing: 6) {
            ForEach(EnDays.names, id: \.self) { Text($0.lowercased()).font(.caption2).foregroundStyle(Palette.muted) }
            ForEach(Array(cells.enumerated()), id: \.offset) { _, d in
                if let d {
                    let on = s.days.contains(d), mins = c.minutes(on: d), part = !on && mins > 0 && !JS.less(s.now, d)
                    VStack(spacing: 2) {
                        ZStack {
                            Circle().fill(on ? Palette.sun : s.rests.contains(d) ? Palette.ok.opacity(0.35) : part ? Palette.sun.opacity(0.2 + 0.5 * min(1, Double(mins) / Double(s.goal))) : Palette.fill)
                            if on { Image(systemName: "flame.fill").font(.caption2).foregroundStyle(.white) }
                            else if part { Text("\(mins)").font(.caption2.weight(.bold)) }
                            if d == s.now { Circle().stroke(Palette.ink, lineWidth: 1.5) }
                        }
                        .frame(width: 30, height: 30)
                        .opacity(JS.less(s.now, d) ? 0.4 : 1)
                        Text("\(Int(d.suffix(2)) ?? 0)").font(.caption2).foregroundStyle(Palette.muted)
                    }
                    .accessibilityElement()
                    .accessibilityLabel("\(fmtDay(d)): \(mins) мин" + (on ? " — огонёк" : s.rests.contains(d) ? " — выходной, серия не оборвалась" : ""))
                } else {
                    Color.clear.frame(height: 30)
                }
            }
        }
    }
}

// MARK: - Прогресс

struct EnProgressSection: View {
    @Environment(AppModel.self) private var model
    @Binding var streakOpen: Bool
    @State private var oldAudio: (count: Int, bytes: Int)?
    @State private var rate: Double?
    @State private var askDrop = false

    var body: some View {
        let c = model.englishCourse, today = StudyDate.today(), xp = c.xpTotal(), lv = EnglishCourse.rank(xp), s = c.streak(today: today)
        VStack(alignment: .leading, spacing: 16) {
            Tile {
                Label("Звание", systemImage: "crown").font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
                Text(lv.name).font(.title2.weight(.bold))
                Text(verbatim: "\(xp) XP").font(.title3.monospacedDigit())
                Meter(value: lv.pct, tint: Palette.sun)
                Text((lv.next.map { "До «\($0.name)» — \($0.xp - xp) XP." } ?? "Высшее звание.") + " Сдано с первого раза — XP задания, с повтора — половина.")
                    .font(.caption).foregroundStyle(Palette.muted)
                ForEach(Array(EnglishCourse.ranks.enumerated()), id: \.offset) { i, r in
                    HStack {
                        Image(systemName: i + 1 < lv.level ? "checkmark.circle.fill" : i + 1 == lv.level ? "largecircle.fill.circle" : "circle")
                            .foregroundStyle(i + 1 <= lv.level ? Palette.ok : Palette.muted)
                        Text(r.name).fontWeight(i + 1 == lv.level ? .semibold : .regular)
                        Spacer()
                        Text(verbatim: "\(r.xp) XP").font(.caption.monospacedDigit()).foregroundStyle(Palette.muted)
                    }
                    .font(.subheadline)
                }
            }
            EnStreakTile(s: s) { streakOpen = true }
            Tile {
                Text("Вне приложения (смотрел сцену, говорил с Claude в его приложении):").font(.subheadline)
                HStack {
                    ForEach([10, 20, 30], id: \.self) { n in
                        Button("+\(n) мин") {
                            model.editEnglish { c, now in c.addMinutes(n, now: now) }
                            model.showToast("Добавлено \(n) мин — сегодня \(model.englishCourse.minutes(on: StudyDate.today())).")
                        }
                        .buttonStyle(PillButtonStyle())
                    }
                }
            }
            ForEach(c.months, id: \.n) { month in
                Tile {
                    Text("Месяц \(month.n) по неделям").font(.title3.weight(.bold))
                    Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 8) {
                        GridRow {
                            Text("Неделя"); Text("Уроков"); Text("XP")
                        }
                        .font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                        ForEach(month.weeks, id: \.n) { wk in
                            let days = month.days.filter { $0.week == wk.n }
                            GridRow {
                                Text("\(wk.n) · \(wk.title)").font(.subheadline)
                                Text("\(days.filter { c.dayDone(month.n, $0, today: today) }.count) из \(days.count)").font(.subheadline.monospacedDigit())
                                Text("\(days.reduce(0) { $0 + c.dayXP(month.n, $1) }) из \(days.reduce(0) { $0 + $1.maxXP })").font(.subheadline.monospacedDigit())
                            }
                        }
                    }
                }
            }
            Tile {
                Text("Таблица XP").font(.title3.weight(.bold))
                Text("Каждая сдача: дата, задание, балл и XP.").font(.caption).foregroundStyle(Palette.muted)
                let rows = c.xpRows()
                if rows.isEmpty { Text("Пока пусто: сдай первое задание урока.").foregroundStyle(Palette.muted) }
                ForEach(Array(rows.prefix(300).enumerated()), id: \.offset) { _, x in
                    HStack {
                        Text(fmtDay(x.at)).frame(width: 90, alignment: .leading)
                        Text(x.id)
                        Spacer()
                        Text("\(x.score)/10").monospacedDigit()
                        Text(x.xp > 0 ? "+\(x.xp)" : "0").monospacedDigit().frame(width: 44, alignment: .trailing)
                    }
                    .font(.caption)
                    .foregroundStyle(x.passed ? Palette.ink : Palette.muted)
                }
            }
            Tile {
                Text("Банк ошибок").font(.title3.weight(.bold))
                let m = c.mistakes()
                if m.isEmpty { Text("Ошибки из проверок появятся здесь и в карточках.").foregroundStyle(Palette.muted) }
                ForEach(Array(m.enumerated()), id: \.offset) { _, e in EnFixRow(wrong: e.said, right: e.better, why: e.why) }
            }
            Tile {
                Text("Озвучка").font(.title3.weight(.bold))
                let r = rate ?? c.rate
                Text("Скорость голоса: \(String(format: "%.2f", r).replacingOccurrences(of: ".", with: ","))").font(.subheadline)
                Slider(value: Binding(get: { rate ?? c.rate }, set: { rate = ($0 * 20).rounded() / 20 }), in: 0.6...1.2, step: 0.05, onEditingChanged: { editing in
                    if !editing, let v = rate { model.editEnglish { c, now in c.setRate(v, now: now) }; rate = nil }
                })
                HStack { SayButton(text: "Is it a good time to talk?"); Text("Is it a good time to talk?").font(.subheadline).foregroundStyle(Palette.muted) }
                Text("Голос — английский (США) из настроек iPhone. Качественнее звучат голоса «улучшенного» качества: Настройки → Универсальный доступ → Устной контент → Голоса.")
                    .font(.caption).foregroundStyle(Palette.muted)
            }
            if let a = oldAudio, a.count > 0 {
                Tile {
                    Text("Голосовые прежнего курса").font(.title3.weight(.bold))
                    Text("Остались записи голоса из прежнего курса: \(a.count), \(String(format: "%.1f", Double(a.bytes) / 1048576).replacingOccurrences(of: ".", with: ",")) МБ. В новом курсе они не нужны — их можно удалить и освободить место.")
                        .font(.caption).foregroundStyle(Palette.muted)
                    Button("Удалить записи", role: .destructive) { askDrop = true }.buttonStyle(PillButtonStyle())
                        .confirmationDialog("Удалить голосовые записи прежнего курса?", isPresented: $askDrop, titleVisibility: .visible) {
                            Button("Удалить", role: .destructive) { dropOld() }
                            Button("Оставить", role: .cancel) {}
                        }
                }
            }
        }
        .task {
            guard model.aiOn else { return }
            oldAudio = try? await model.api.englishOldAudio()
        }
    }

    func dropOld() {
        Task {
            do {
                let n = try await model.api.dropEnglishOldAudio()
                model.showToast("Удалено записей: \(n).")
                oldAudio = nil
            } catch { model.showToast(String(describing: error)) }
        }
    }
}
