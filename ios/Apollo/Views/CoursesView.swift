import ApolloCore
import SwiftUI

enum CourseRoute: Hashable {
    case python
    case pythonMap
    case pythonLog
    case pythonProjects
    case english
}

/// «Мои курсы»: the site's home page. Each course keeps its own level, streak and reviews, so they are on its card.
struct CoursesView: View {
    @Environment(AppModel.self) private var model
    @State private var router = Router()

    var body: some View {
        NavigationStack(path: $router.path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("У каждого курса свой маршрут, журнал, повторения, уровень и серия дней.")
                        .foregroundStyle(Palette.muted)
                    if let p = model.python { PythonCourseCard(s: p, started: model.pythonStarted) }
                    if let e = model.english { EnglishCourseCard(s: e) }
                    Tile {
                        Text("+").font(.largeTitle.weight(.light)).foregroundStyle(Palette.muted)
                        Text("Новые курсы появятся здесь").font(.headline)
                        Text("У каждого будут свои уроки, журнал, повторения, уровень и серия дней.")
                            .font(.subheadline).foregroundStyle(Palette.muted)
                    }
                }
                .padding(16)
            }
            .background(Palette.bg)
            .navigationTitle("Мои курсы")
            .refreshable { await model.refresh() }
            .navigationDestination(for: CourseRoute.self) { route in
                switch route {
                case .python: PythonCourseView(section: .today)
                case .pythonMap: PythonCourseView(section: .map)
                case .pythonLog: PythonCourseView(section: .log)
                case .pythonProjects: PythonCourseView(section: .projects)
                case .english: CourseComingView(route: route)
                }
            }
            .navigationDestination(for: PyRoute.self) { route in
                switch route {
                case .day(let n, let i): DayView(n: n, i: i)
                case .step(let n, let i, let k): StepPager(n: n, i: i, index: k)
                case .lesson(let id, let k): CourseLessonView(id: id, index: k)
                case .review: ReviewView()
                case .rules: RulesView()
                }
            }
            .onAppear {
                model.place = .courses
                openDemoRoute()
            }
        }
        .overlay(alignment: .bottomTrailing) {
            if model.phase == .signedIn { FocusButton().padding(.trailing, 16).padding(.bottom, 12).ignoresSafeArea(.keyboard, edges: .bottom) }
        }
        .environment(router)
    }

    /// Debug: -ApolloDemoRoute today|map|log|day:7:1|step:7:1:12|lesson:2-2:3 opens that screen (simulator screenshots)
    func openDemoRoute() {
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        guard router.path.isEmpty, let k = args.firstIndex(of: "-ApolloDemoRoute"), k + 1 < args.count else { return }
        let parts = args[k + 1].split(separator: ":").map(String.init)
        switch parts.first {
        case "today": router.path.append(CourseRoute.python)
        case "map": router.path.append(CourseRoute.pythonMap)
        case "log": router.path.append(CourseRoute.pythonLog)
        case "projects": router.path.append(CourseRoute.pythonProjects)
        case "review": router.path.append(CourseRoute.python); router.path.append(PyRoute.review)
        case "rules": router.path.append(CourseRoute.python); router.path.append(PyRoute.rules)
        case "day" where parts.count == 3: router.path.append(PyRoute.day(Int(parts[1]) ?? 7, Int(parts[2]) ?? 0))
        case "step" where parts.count == 4: router.path.append(PyRoute.step(Int(parts[1]) ?? 7, Int(parts[2]) ?? 0, Int(parts[3]) ?? 0))
        case "lesson" where parts.count == 3: router.path.append(PyRoute.lesson(parts[1], Int(parts[2]) ?? 0))
        default: break
        }
        #endif
    }
}

struct Stat: View {
    let icon: AnyView
    let title: String
    let caption: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            icon.frame(height: 26)
            Text(title).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
            Text(caption).font(.caption).foregroundStyle(Palette.muted).lineLimit(2, reservesSpace: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Palette.line.opacity(0.6), lineWidth: 0.5))
        .accessibilityElement(children: .combine)
    }
}

/// The level gem of the site with the level number on it.
struct LevelGem: View {
    let level: Int
    var body: some View {
        ZStack {
            Image(systemName: "hexagon.fill").font(.title).foregroundStyle(Palette.accent)
            Text("\(level)").font(.caption.weight(.bold)).foregroundStyle(Palette.onAccent)
        }
        .accessibilityHidden(true)
    }
}

struct PythonCourseCard: View {
    let s: PythonSummary
    let started: Bool
    let course = Site.rules.course

    var now: String {
        guard let w = Site.curriculum.week(s.week) else { return "" }
        if s.allDone { return "Неделя \(w.n): все занятия пройдены — впереди проверка недели" }
        let title = s.day < w.days.count ? w.days[s.day].title : ""
        return "\(w.n).\(s.day + 1) \(title)"
    }

    var realm: String { s.phase >= 1 && s.phase <= Site.rules.worlds.count ? Site.rules.worlds[s.phase - 1].realm : "" }

    var body: some View {
        Tile {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "chevron.left.forwardslash.chevron.right")
                    .font(.title3.weight(.bold))
                    .foregroundStyle(Palette.onAccent)
                    .frame(width: 48, height: 48)
                    .background(Palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Курс \(course.n) · \(course.size)").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                    Text(course.title).font(.title2.weight(.bold))
                    Text(course.about).font(.subheadline).foregroundStyle(Palette.muted)
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                Label("Сейчас · мир \(s.phase) «\(realm)» · неделя \(s.week)", systemImage: "scope")
                    .font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
                Text(now).font(.headline)
            }
            VStack(alignment: .leading, spacing: 6) {
                Meter(value: Double(s.done) / 220)
                Text(verbatim: "Пройдено \(s.done) из 220 занятий · \(s.percent)%").font(.caption).foregroundStyle(Palette.muted)
            }
            HStack(spacing: 8) {
                Stat(icon: AnyView(LevelGem(level: s.level)), title: "Уровень \(s.level)", caption: s.rank)
                Stat(icon: AnyView(Image(systemName: "flame.fill").font(.title3).foregroundStyle(s.streak > 0 ? Palette.now : Palette.muted)),
                     title: "\(s.streak) \(plural(s.streak, "день", "дня", "дней"))", caption: "серия курса")
                Stat(icon: AnyView(Image(systemName: "arrow.counterclockwise").font(.title3)),
                     title: "\(s.due) \(plural(s.due, "тема", "темы", "тем"))", caption: "повторить сегодня")
            }
            HStack(spacing: 10) {
                NavigationLink(value: CourseRoute.python) { Label(started ? "Продолжить" : "Начать курс", systemImage: "play.fill") }
                    .buttonStyle(PillButtonStyle(primary: true))
                NavigationLink(value: CourseRoute.pythonMap) { Label("Карта курса", systemImage: "map") }
                    .buttonStyle(PillButtonStyle())
            }
        }
    }
}

struct EnglishCourseCard: View {
    let s: EnglishSummary

    var now: String {
        if let n = s.next { return "День \(n.day) · \(n.title)" }
        return s.started ? "Все уроки собранных месяцев сделаны" : "Урок 1 «About me»"
    }

    var place: String {
        var t = "Сейчас · месяц \(s.next?.month ?? 1) · неделя \(s.next?.week ?? 1)"
        if let k = s.next?.kind, !k.isEmpty { t += " · \(k)" }
        if s.debts > 0 { t += " · повторить: \(s.debts)" }
        return t
    }

    var body: some View {
        Tile {
            HStack(alignment: .top, spacing: 12) {
                Text("En")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Palette.onAccent)
                    .frame(width: 48, height: 48)
                    .background(Palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Курс 2 · месяцы по 20 уроков").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                    Text("English").font(.title2.weight(.bold))
                    Text("Урок на 30 минут: фразы дня, сцена из фильма, ответ голосом и грамматика — каждое задание проверяет Claude. Пятый день недели — босс.")
                        .font(.subheadline).foregroundStyle(Palette.muted)
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                Label(place, systemImage: "scope").font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
                Text(now).font(.headline)
            }
            VStack(alignment: .leading, spacing: 6) {
                Meter(value: s.total > 0 ? Double(s.done) / Double(s.total) : 0)
                Text(verbatim: "Пройдено \(s.done) из \(s.total) уроков · \(s.percent)%").font(.caption).foregroundStyle(Palette.muted)
            }
            HStack(spacing: 8) {
                Stat(icon: AnyView(LevelGem(level: s.level)), title: s.rank, caption: "\(s.xp) XP")
                Stat(icon: AnyView(Image(systemName: "flame.fill").font(.title3).foregroundStyle(s.streak > 0 ? Palette.now : Palette.muted)),
                     title: "\(s.streak) \(plural(s.streak, "день", "дня", "дней"))", caption: "серия курса")
                Stat(icon: AnyView(Image(systemName: "rectangle.stack").font(.title3)),
                     title: "\(s.due) \(plural(s.due, "карточка", "карточки", "карточек"))", caption: "повторить сегодня")
            }
            NavigationLink(value: CourseRoute.english) { Label(s.started ? "Продолжить" : "Начать курс", systemImage: "play.fill") }
                .buttonStyle(PillButtonStyle(primary: true))
        }
    }
}

/// The course screens come in the next stages of the app; until then the course goes on on the site.
struct CourseComingView: View {
    let route: CourseRoute
    static let site = URL(string: "https://python-backend-quest-zycn.onrender.com")!

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "hammer").font(.largeTitle).foregroundStyle(Palette.muted)
            Text(route == .english ? "Курс English появится в приложении позже" : "Экраны курса появятся в следующей версии")
                .font(.title3.weight(.semibold)).multilineTextAlignment(.center)
            Text("Твой прогресс уже здесь: карточка курса считает его так же, как сайт. Заниматься пока можно на сайте — записи общие.")
                .foregroundStyle(Palette.muted).multilineTextAlignment(.center)
            Link(destination: route == .english ? Self.site.appendingPathComponent("english.html") : Self.site) {
                Label("Открыть сайт", systemImage: "safari")
            }
            .buttonStyle(PillButtonStyle(primary: true))
            .frame(maxWidth: 280)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.bg)
        .navigationTitle(route == .english ? "English" : "Python Backend")
        .navigationBarTitleDisplayMode(.inline)
    }
}
