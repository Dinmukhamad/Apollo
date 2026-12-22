import ApolloCore
import SwiftUI
import UIKit

// MARK: - «Проекты»: Pulse Lite and the chapters of the projects

struct ProjectsSection: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    var body: some View {
        let steps = model.pythonRules.pulseSteps(content: model.weeks)
        let done = steps.filter { $0.state == .done }.count
        let next = steps.first { $0.state != .done }
        let pages = Site.pages
        VStack(alignment: .leading, spacing: 16) {
            Tile {
                Label("Учебный проект · недели 4–6, дальше — недели 7–44", systemImage: "hammer").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                Text("Pulse Lite").font(.largeTitle.weight(.bold))
                Text("Учебная программа учёта операторов: логины, оценки, коины и отчёты. Растёт вместе с курсом с урока 9.2 «Срезы»: каждый шаг использует только пройденное, его код проверяют автотесты, а затем ИИ-наставник — шаг принят с его «верно».")
                    .foregroundStyle(Palette.muted)
                Meter(value: Double(done) / 15, tint: Palette.sun)
                Text("\(done) из 15 шагов принято" + (next.map { " · сейчас: шаг \($0.k) «\($0.title.isEmpty ? "…" : $0.title)»" } ?? "")).font(.subheadline)
                if let next {
                    Button { router.open(.day(next.n, next.i)) } label: {
                        Label("\(next.state == .todo ? "Начать" : "Продолжить") шаг \(next.k)", systemImage: "hammer")
                    }
                    .buttonStyle(PillButtonStyle(primary: true))
                    Text("занятие \(next.n).\(next.i + 1)").font(.caption).foregroundStyle(Palette.muted)
                } else {
                    Note { Label("Все 15 шагов приняты — Pulse Lite готов к переезду в настоящий проект.", systemImage: "trophy") }
                }
                Text("Папка проекта").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                Text("pulse-lite/").font(.system(.subheadline, design: .monospaced).weight(.semibold))
                ForEach(PythonRules.pulseWeeks, id: \.self) { n in
                    let ok = steps.filter { $0.n == n && $0.state == .done }.count
                    let file = JS.text(pages["pulse"]?[String(n)]?.array?[safe: 1])
                    Label {
                        HStack {
                            Text(file).font(.system(.subheadline, design: .monospaced))
                            Spacer()
                            Text(ok == 5 ? "готов" : ok > 0 ? "шагов \(ok) из 5" : "впереди").font(.caption).foregroundStyle(Palette.muted)
                        }
                    } icon: {
                        Image(systemName: ok == 5 ? "checkmark.circle.fill" : "chevron.left.forwardslash.chevron.right").foregroundStyle(ok == 5 ? Palette.ok : Palette.muted)
                    }
                }
                Text("Код пишешь в приложении или на сайте; копию держи в этой папке на компьютере.").font(.caption).foregroundStyle(Palette.muted)
            }
            ForEach(PythonRules.pulseWeeks, id: \.self) { n in stage(n, steps: steps) }
            Note { Text("**Дальше, с недели 7:** Pulse Lite переезжает в настоящий проект — папки и модули, Git, pytest, файлы JSON, затем SQL, HTTP и FastAPI. Шаги этих недель — в занятиях на карте.") }
            Text("Проекты, которые подтверждают навыки").font(.title2.weight(.bold)).padding(.top, 8)
            Text("Каждый проект возникает после нужных основ. Сначала контракт и сценарии, затем небольшая реализация, проверка и объяснение.").foregroundStyle(Palette.muted)
            ForEach(Array((pages["projects"]?.array ?? []).enumerated()), id: \.offset) { _, ch in
                let phase = ch["phase"]?.int ?? 1
                Tile {
                    Text("Глава \(JS.text(ch["n"])) · \(JS.text(ch["tag"]))").font(.caption.weight(.semibold)).foregroundStyle(WorldColor.of(phase))
                    Text(JS.text(ch["title"])).font(.title3.weight(.bold))
                    Text(JS.text(ch["desc"])).font(.subheadline).foregroundStyle(Palette.muted)
                    ForEach(Array((ch["items"]?.array ?? []).enumerated()), id: \.offset) { _, t in
                        Label(JS.text(t), systemImage: "checkmark").font(.subheadline)
                    }
                }
            }
            Tile {
                Text("Один вертикальный сценарий").font(.title3.weight(.bold))
                FlowLayout(spacing: 6) {
                    ForEach(Array((pages["hops"]?.array ?? []).enumerated()), id: \.offset) { k, h in
                        Text((k > 0 ? "→ " : "") + JS.text(h)).font(.caption.weight(.semibold))
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(Palette.fill, in: Capsule())
                    }
                }
                Text("Это маршрут разбора, а не утверждение о структуре существующего Pulse. Repository выделяется при полезной границе. Если часть неизвестна — укажи, какого файла или контракта не хватает.")
                    .font(.caption).foregroundStyle(Palette.muted)
            }
            Tile {
                Text("Перед новой функцией").font(.title3.weight(.bold))
                ForEach(Array((pages["before"]?.array ?? []).enumerated()), id: \.offset) { k, t in Text("\(k + 1). \(JS.text(t))").font(.subheadline) }
            }
            Tile {
                Text("Definition of Done").font(.title3.weight(.bold))
                ForEach(Array((pages["dod"]?.array ?? []).enumerated()), id: \.offset) { _, t in Label(JS.text(t), systemImage: "checkmark").font(.subheadline) }
                Note { Text("Код, который не можешь объяснить или изменить, не считается освоенным результатом.") }
            }
        }
        .task { for n in PythonRules.pulseWeeks where model.weeks[n] == nil { await model.loadWeek(n) } }
    }

    func stage(_ n: Int, steps: [PythonRules.PulseStep]) -> some View {
        let st = Site.pages["pulse"]?[String(n)]?.array ?? []
        let mine = steps.filter { $0.n == n }, ok = mine.filter { $0.state == .done }.count
        let phase = Site.curriculum.week(n)?.phase ?? 1
        let nums = (Site.curriculum.week(n)?.days ?? []).flatMap { $0.learn.map { $0.split(separator: " ").first.map(String.init) ?? "" } }
            .sorted { a, b in
                let x = a.split(separator: ".").compactMap { Int($0) }, y = b.split(separator: ".").compactMap { Int($0) }
                return (x.first ?? 0, x.last ?? 0) < (y.first ?? 0, y.last ?? 0)
            }
        return Tile {
            Text("Неделя \(n) · уроки \(nums.first ?? "")–\(nums.last ?? "")").font(.caption.weight(.semibold)).foregroundStyle(WorldColor.of(phase))
            Text(JS.text(st[safe: 0])).font(.title3.weight(.bold))
            Text(JS.text(st[safe: 2])).font(.subheadline).foregroundStyle(Palette.muted)
            HStack {
                Text(JS.text(st[safe: 1])).font(.system(.subheadline, design: .monospaced))
                Spacer()
                Text("\(ok) из 5").font(.caption.weight(.semibold)).foregroundStyle(ok == 5 ? Palette.ok : ok > 0 ? Palette.now : Palette.muted)
            }
            ForEach(mine, id: \.k) { x in
                let p = model.pythonCourse.lessonData(n, x.i)?["project"]
                let look = Self.stateLook(x.state)
                Button { router.open(.day(n, x.i)) } label: {
                    HStack(alignment: .top, spacing: 10) {
                        ZStack {
                            Circle().fill(x.state == .done ? Palette.ok : Palette.fill).frame(width: 28, height: 28)
                            if x.state == .done { Image(systemName: "checkmark").font(.caption.weight(.bold)).foregroundStyle(.white) }
                            else { Text("\(x.k)").font(.caption.weight(.bold)) }
                        }
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Шаг \(x.k) · занятие \(n).\(x.i + 1)\(x.i == 4 ? " · итог недели" : "")").font(.caption).foregroundStyle(Palette.muted)
                            Text(x.title.isEmpty ? "загружаю…" : x.title).font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading)
                            if let p { Text(firstSentence(JS.text(p["brief"]))).font(.caption).foregroundStyle(Palette.muted).multilineTextAlignment(.leading) }
                            Label(look.0, systemImage: look.1).font(.caption.weight(.semibold)).foregroundStyle(look.2)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(Palette.muted)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    static func stateLook(_ s: PythonRules.PulseState) -> (String, String, Color) {
        switch s {
        case .done: return ("принят ИИ", "checkmark", Palette.ok)
        case .review: return ("тесты пройдены — ждёт «верно» ИИ", "sparkles", Palette.now)
        case .work: return ("в работе", "pencil", Palette.dynamic(0x0057B8, 0x64B5FF))
        case .todo: return ("не начат", "play", Palette.muted)
        }
    }

    /// firstSentence() of the site
    func firstSentence(_ t: String) -> String {
        let x = t.replacingOccurrences(of: "**", with: "").replacingOccurrences(of: "`", with: "")
        if let r = (x + " ").range(of: #"^.{25,200}?[.!?]\s"#, options: .regularExpression) {
            return String((x + " ")[r]).trimmingCharacters(in: .whitespaces)
        }
        return x.count > 180 ? String(x.prefix(180)) + "…" : x
    }
}

extension Array {
    subscript(safe i: Int) -> Element? { i >= 0 && i < count ? self[i] : nil }
}

// MARK: - «Правила игры»

struct RulesView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let plan = Site.rules.plan, xp = Site.rules.xp, txp = Site.rules.taskXp, pages = Site.pages
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Каждый день начинается с плана: сколько часов учишься сегодня (не меньше \(plan.min)). Календарь задаёт ориентир, дальше переводят самостоятельное решение, объяснение и подтверждённое повторение.")
                    .foregroundStyle(Palette.muted)
                Tile {
                    Label("План часов на день · обязательно", systemImage: "clock").font(.headline)
                    rule(1, "**Каждый учебный день сам решаешь, сколько учишься:** 4, 5, 6, 8, 10 часов — сколько выберешь, но **не меньше \(plan.min) часов**.")
                    rule(2, "**Записываешь план до начала:** на «Сегодня» выбираешь часы — пока план не выбран, кнопка квеста не появляется. План можно поменять в течение дня.")
                    rule(3, "**В журнале дня — факт:** сколько минут реально занимался (без перерывов). «Сегодня» показывает план и сколько уже записано.")
                    rule(4, "**Фокус-блоки** — кружок в углу экранов курса: «Начать» — \(FocusEngine.minutes) минут учёбы и \(FocusEngine.rest) минут отдыха. Уход из приложения больше чем на минуту срывает блок. Блоки общие с сайтом.")
                    Note { Text("Часы не переводят на следующую неделю и не отмечают будущие темы сами: переход — по результатам проверки недели.") }
                }
                Tile {
                    Text("Как распределить часы").font(.headline)
                    Text("Первые 4 часа").font(.subheadline.weight(.semibold))
                    schedule(pages["schedule"]?["normal"])
                    Text("В них 20 минут перерывов; в журнал записывай работу без перерывов. При плане 4 часа в день за 44 недели набирается 880 часов.").font(.caption).foregroundStyle(Palette.muted)
                    Text("Если в плане больше 4 часов").font(.subheadline.weight(.semibold))
                    schedule(pages["schedule"]?["more"])
                    Text("**+1 час** — разбор нерешённых задач дня, **+2 часа** — следующий урок курса или новый вариант проекта без подсказок, дальше — повторение по памяти и задачи. Перерыв 10–15 минут каждые 45–50 минут.").font(.caption)
                    Note { Text("Если обязательные задачи не получаются, дополнительное время уходит на их разбор, а не на новые темы.") }
                }
                Tile {
                    Text("Пять дней недели").font(.headline)
                    ForEach(Array(["Новая тема, базовые примеры и понимание.", "Продолжение, средние задачи и ошибки.", "Смешанная практика, повторение, проект.",
                                   "Самостоятельная реализация и проверки.", "Экзамен, защита, Git и план следующей недели."].enumerated()), id: \.offset) { k, t in
                        Text("\(k + 1). \(t)").font(.subheadline)
                    }
                }
                Tile {
                    Text("Подсказки H0–H4").font(.headline)
                    ladder(pages["hints"]?.array ?? [], colors: [Palette.ok, WorldColor.of(2), WorldColor.of(5), WorldColor.of(7), Palette.bad])
                    Text("После H3/H4: объяснить → закрыть пример → написать заново → решить похожую задачу → назвать свою ошибку. Копирование без понимания — самостоятельность 0.").font(.caption)
                }
                Tile {
                    Text("Самостоятельность · 0–4").font(.headline)
                    ladder(pages["independence"]?.array ?? [], colors: [Palette.bad, WorldColor.of(7), WorldColor.of(5), WorldColor.of(2), Palette.ok])
                    Text("Для перехода средний уровень ≥2. Ключевые темы подтверждаются минимум на двух разных занятиях.").font(.caption)
                }
                Tile {
                    Text("Оценка по доказательствам").font(.headline)
                    ForEach(Site.rules.weights, id: \.key) { w in
                        HStack { Text(w.title).font(.subheadline); Spacer(); Text("\(Int(w.max))").font(.subheadline.weight(.semibold)) }
                    }
                    Text("Сумма — 100. Оценки вручную вводит проверяющий на основе кода, тестов, объяснения и отладки. Без этих данных итог не считается.").font(.caption)
                    Text("80–100 · зелёный   60–79 · повторить часть   0–59 · повторить тему").font(.caption.weight(.semibold))
                }
                Tile {
                    Text("Еженедельная проверка").font(.headline)
                    ForEach(Array(["Передать темы, фактические часы, самостоятельную задачу, участок проекта, коммиты и ошибки.", "Короткий тест по текущим и старым темам.",
                                   "Новая задача без ИИ, затем поиск ошибки.", "Объяснение понятия своими словами и защита решения.", "Проверка проекта, тестов, Git и документации.",
                                   "Разбор повторяющихся ошибок; план следующих пяти дней."].enumerated()), id: \.offset) { k, t in
                        Text("\(k + 1). \(t)").font(.subheadline)
                    }
                    Note { Text("Повторения назначаются от фактической даты выполненного занятия: через 1, 3, 7 и 14 дней. Каждое — тема в «Повторении дня» на «Сегодня»: вопрос, задача и «объясни своими словами» из этого занятия, до трёх тем в день.") }
                }
                Tile {
                    Label("Как начисляется опыт · только из записей журнала", systemImage: "star").font(.headline)
                    xpRow("Занятие с доказательствами (дни 1–4)", "+\(Int(xp["lesson"] ?? 0)) XP")
                    xpRow("Экзаменационный день (день 5)", "+\(Int(xp["exam"] ?? 0)) XP")
                    xpRow("Бонус за самостоятельность 0–4", "+\(Int(xp["ind"] ?? 0)) XP за уровень")
                    xpRow("Успешное повторение +1/+3/+7/+14", "+\(Int(xp["review"] ?? 0)) XP")
                    xpRow("Тест занятия на 80%+ (лучший результат)", "+\(Int(xp["quiz"] ?? 0)) XP")
                    xpRow("Лёгкая задача: без подсказок / H1–H2 / H3", "+" + (txp["1"] ?? []).map { String(Int($0)) }.joined(separator: " / ") + " XP")
                    xpRow("Средняя задача: без подсказок / H1–H2 / H3", "+" + (txp["2"] ?? []).map { String(Int($0)) }.joined(separator: " / ") + " XP")
                    xpRow("Сложная задача: без подсказок / H1–H2 / H3", "+" + (txp["3"] ?? []).map { String(Int($0)) }.joined(separator: " / ") + " XP")
                    xpRow("Проект дня по тестам: без подсказок / H1–H2 / H3", "+" + (txp["project"] ?? []).map { String(Int($0)) }.joined(separator: " / ") + " XP")
                    xpRow("Проверка недели 80–100", "+\(Int(xp["boss"] ?? 0)) XP")
                    xpRow("Проверка недели 60–79", "+\(Int(xp["partial"] ?? 0)) XP")
                    xpRow("Проверка недели 0–59 (честная попытка)", "+\(Int(xp["fail"] ?? 0)) XP")
                    xpRow("Испытание мира пройдено", "+\(Int(xp["world"] ?? 0)) XP и новое звание")
                    Text("Уровень растёт от опыта, звание — только за пройденные испытания миров. Если запись меняется или снимается отметка, опыт пересчитывается. Серия (огонёк) считает учебные дни подряд — день засчитывается за \(Site.rules.streakGoal) решённых задач на код; выходные и паузы её не прерывают.")
                        .font(.caption).foregroundStyle(Palette.muted)
                }
                Tile {
                    Text("Как просить помощь").font(.headline)
                    Text("Передай условие, своё понимание, вход, нужный результат, алгоритм, попытку кода, ошибку и точное место затруднения. Наставник сначала даёт следующий уровень подсказки, не переписывает функцию целиком.").font(.subheadline)
                    Text(JS.text(pages["help"])).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                        .padding(10).frame(maxWidth: .infinity, alignment: .leading).background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
                    Button { UIPasteboard.general.string = JS.text(pages["help"]); model.showToast("Шаблон скопирован.") } label: { Label("Скопировать шаблон", systemImage: "doc.on.doc") }
                        .buttonStyle(PillButtonStyle())
                }
                Tile {
                    Text("Материалы по мирам").font(.headline)
                    ForEach(Array((Site.curriculum.raw["resources"]?.array ?? []).enumerated()), id: \.offset) { _, r in
                        if let url = URL(string: JS.text(r["url"])) {
                            Link(destination: url) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(JS.text(r["name"])).font(.subheadline.weight(.semibold))
                                    Text(JS.text(r["role"])).font(.caption).foregroundStyle(Palette.muted).multilineTextAlignment(.leading)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                }
                MentorRules()
                Tile {
                    Text("Что пока не расширяем").font(.headline)
                    Text("Один основной курс за раз. SQL — до ORM, HTTP — до FastAPI, сложный async — после устойчивой базы. Микросервисы, переписывание всего Pulse, дополнительные языки и новые большие модули в учебный MVP не входят. Java и Django не возвращаются в расписание автоматически: для них нужна отдельная цель.")
                        .font(.subheadline)
                }
            }
            .padding(16)
        }
        .background(Palette.bg)
        .navigationTitle("Правила игры")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { model.place = .python }
    }

    func rule(_ k: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(k).").font(.subheadline.weight(.semibold))
            MDText(text: text)
        }
    }

    static let blockColors: [String: Color] = ["recall": WorldColor.of(4), "theory": WorldColor.of(3), "brk": Palette.line, "practice": WorldColor.of(1),
                                               "debug": WorldColor.of(7), "project": WorldColor.of(6), "git": WorldColor.of(2), "heavy": WorldColor.of(5)]

    func schedule(_ v: JSONValue?) -> some View {
        let blocks = (v?.array ?? []).map { (Int(JS.number($0.array?[safe: 0])), JS.text($0.array?[safe: 1]), JS.text($0.array?[safe: 2])) }
        let total = max(1, blocks.reduce(0) { $0 + $1.0 })
        return VStack(alignment: .leading, spacing: 6) {
            GeometryReader { g in
                HStack(spacing: 2) {
                    ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                        RoundedRectangle(cornerRadius: 3).fill(Self.blockColors[b.2] ?? Palette.fill)
                            .frame(width: max(2, g.size.width * Double(b.0) / Double(total) - 2))
                    }
                }
            }
            .frame(height: 14)
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Circle().fill(Self.blockColors[b.2] ?? Palette.fill).frame(width: 8, height: 8)
                    Text("\(b.0) мин").font(.caption.weight(.semibold).monospacedDigit()).frame(width: 52, alignment: .leading)
                    Text(b.1).font(.caption)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    func ladder(_ items: [JSONValue], colors: [Color]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(items.enumerated()), id: \.offset) { k, x in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(JS.text(x.array?[safe: 0])).font(.subheadline.weight(.bold)).foregroundStyle(colors[safe: k] ?? Palette.ink).frame(width: 28, alignment: .leading)
                    Text(JS.text(x.array?[safe: 1])).font(.subheadline)
                }
            }
        }
    }

    func xpRow(_ a: String, _ b: String) -> some View {
        HStack(alignment: .firstTextBaseline) { Text(a).font(.subheadline); Spacer(); Text(b).font(.subheadline.weight(.semibold)).multilineTextAlignment(.trailing) }
    }
}

/// mentorSection(): what the AI mentor does, and its prompt — the rules it works by (GET /api/ai/prompt)
struct MentorRules: View {
    @Environment(AppModel.self) private var model
    @State private var prompt: String?
    @State private var failed = false

    static let points = [
        "**Журнал занятия пишет сам**, когда занятие сделано: решены уроки курса (или задачи дня), шаг проекта принят, ответы собеседования проверены. Время — твои активные минуты. Журнал можно поправить.",
        "**Шаг Pulse Lite проверяет сам** сразу после автотестов: требования карточки, читаемость, граничные случаи. Шаг засчитывается только с «верно».",
        "**Вопросы собеседования** (недели 1–6) открываются после уроков дня: отвечаешь своими словами, ИИ проверяет.",
        "**Экзамен недели** составляет и проверяет он: новая задача, код с ошибкой и три вопроса. Баллы по пяти критериям и решение он записывает в проверку недели сам.",
        "**Готовых решений не даёт**: отзыв называет, что не так, и следующий шаг.",
    ]

    var body: some View {
        Tile {
            Label("ИИ-наставник", systemImage: "sparkles").font(.headline)
            ForEach(Array(Self.points.enumerated()), id: \.offset) { _, t in
                HStack(alignment: .firstTextBaseline, spacing: 8) { Image(systemName: "checkmark").font(.caption); MDText(text: t, font: .subheadline) }
            }
            DisclosureGroup("Промт наставника — правила, по которым работает ИИ") {
                Group {
                    if let prompt { MentorText(text: prompt, font: .footnote).textSelection(.enabled) }
                    else if failed || !model.aiOn { Text(model.demo ? "В демо промт не загружается." : "Промт доступен после входа и со связью с сервером.").font(.footnote).foregroundStyle(Palette.muted) }
                    else { HStack { ProgressView(); Text("Загружаю…").foregroundStyle(Palette.muted) } }
                }
                .padding(.top, 8)
            }
            .font(.subheadline)
        }
        .task {
            guard model.aiOn, prompt == nil else { return }
            do { prompt = try await model.api.mentorPrompt() } catch { failed = true }
        }
    }
}
