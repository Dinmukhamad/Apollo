import ApolloCore
import SwiftUI

// The AI mentor on the screens, as the site shows it: the verdict card, «Проверить ИИ», AI hints H1–H4 with the
// mentor's clarifying questions, and the tutor chat in the circle's window.

/// md() of the site for the mentor's longer texts: paragraphs, lists, ```code``` blocks, `code` and **bold**
struct MentorText: View {
    let text: String
    var font: Font = .subheadline

    enum Part { case code(String), para(String), list([String]) }

    static func parts(_ src: String) -> [Part] {
        var out: [Part] = []
        let pieces = src.components(separatedBy: "```")
        for (k, piece) in pieces.enumerated() {
            if k % 2 == 1 {
                var code = piece
                if let nl = code.firstIndex(of: "\n"), !code[..<nl].contains(" ") { code = String(code[code.index(after: nl)...]) }
                out.append(.code(code.replacingOccurrences(of: #"\s+$"#, with: "", options: .regularExpression)))
                continue
            }
            for p in piece.components(separatedBy: "\n\n") {
                let lines = p.split(separator: "\n", omittingEmptySubsequences: true).map(String.init)
                guard !lines.isEmpty else { continue }
                let isItem = { (l: String) in l.range(of: #"^\s*([-*•]|\d+[.)])\s+"#, options: .regularExpression) != nil }
                var para: [String] = [], items: [String] = []
                func flush() {
                    if !para.isEmpty { out.append(.para(para.joined(separator: "\n"))); para = [] }
                    if !items.isEmpty { out.append(.list(items)); items = [] }
                }
                for l in lines {
                    if isItem(l) {
                        if !para.isEmpty { out.append(.para(para.joined(separator: "\n"))); para = [] }
                        items.append(l.replacingOccurrences(of: #"^\s*([-*•]|\d+[.)])\s+"#, with: "", options: .regularExpression))
                    } else {
                        if !items.isEmpty { out.append(.list(items)); items = [] }
                        para.append(l)
                    }
                }
                flush()
            }
        }
        return out
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(Self.parts(text).enumerated()), id: \.offset) { _, p in
                switch p {
                case .code(let c): CodeBlock(code: c)
                case .para(let t): MDText(text: t, font: font)
                case .list(let items):
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, x in
                            HStack(alignment: .firstTextBaseline, spacing: 6) { Text("•").foregroundStyle(Palette.muted); MDText(text: x, font: font) }
                        }
                    }
                }
            }
        }
    }
}

/// aiResultHtml(): the verdict, its date, the feedback and the next step
struct AIReviewCard: View {
    let review: AIReview

    var tint: Color { review.verdict == "верно" ? Palette.ok : review.verdict == "частично" ? Palette.now : Palette.bad }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Label("ИИ: \(review.verdict)", systemImage: "sparkles")
                    .font(.caption.weight(.semibold)).foregroundStyle(tint)
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .background(tint.opacity(0.14), in: Capsule())
                if !review.date.isEmpty { Text(fmtDay(review.date)).font(.caption).foregroundStyle(Palette.muted) }
            }
            MentorText(text: review.feedback)
            if !review.next.isEmpty {
                Text(attributed([Inline("Следующий шаг: ", bold: true)] + RichText.markdown(review.next))).font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Palette.line.opacity(0.7), lineWidth: 0.5))
    }
}

/// aiBox(key): the verdict kept with the records and «Проверить ИИ»; the work is taken as it is on the screen now
struct AICheckBox: View {
    @Environment(AppModel.self) private var model
    let key: String
    var project = false
    let body_: () -> AIBody

    init(key: String, project: Bool = false, body: @escaping () -> AIBody) {
        self.key = key; self.project = project; self.body_ = body
    }

    var body: some View {
        let review = model.pythonCourse.aiReview(key), busy = model.aiBusy.contains(key)
        VStack(alignment: .leading, spacing: 10) {
            Divider()
            if let review { AIReviewCard(review: review) }
            HStack(spacing: 10) {
                Button {
                    model.aiMessages[key] = project ? "ИИ проверяет шаг проекта… Первый запрос после паузы может идти до минуты."
                        : "Проверяю… Первый запрос после паузы может идти до минуты: сервер просыпается."
                    let b = body_()
                    Task { model.aiMessages[key] = await model.aiCheck(key, b, project: project) }
                } label: {
                    Label(busy ? "ИИ проверяет…" : review == nil ? "Проверить ИИ" : "Проверить ИИ ещё раз", systemImage: "sparkles")
                }
                .buttonStyle(.bordered)
                .disabled(busy)
                Text("Отзыв без готового решения").font(.caption).foregroundStyle(Palette.muted)
            }
            if let m = model.aiMessages[key], !m.isEmpty {
                Text(m).font(.caption).foregroundStyle(busy ? Palette.muted : Palette.bad).fixedSize(horizontal: false, vertical: true)
            }
        }
        .onChange(of: busy) { _, now in if !now, model.aiMessages[key]?.hasPrefix("Проверяю") == true || model.aiMessages[key]?.hasPrefix("ИИ проверяет") == true { model.aiMessages[key] = nil } }
    }
}

/// «H2 · ИИ.» and the hint: lines stay lines, a fenced block is code
struct AIHintNote: View {
    let level: Int
    let text: String
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label("H\(level) · ИИ", systemImage: "sparkles").font(.subheadline.weight(.semibold))
            MentorText(text: text)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.sun.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// hcHtml(): the AI hint of the next level. The learner may write what is unclear; the mentor first works the task out and,
/// when the words leave it unclear, asks 1–3 questions (no level is spent), then gives the hint.
struct HintChat: View {
    @Environment(AppModel.self) private var model
    let level: Int
    var locked = false
    var label = "Подсказка ИИ"
    /// the request without ask and dialog
    let request: () -> [String: JSONValue]
    let done: (_ text: String, _ level: Int) -> Void

    @State private var ask = ""
    @State private var reply = ""
    @State private var questions: [String] = []
    @State private var dialog: [JSONValue] = []
    @State private var understood = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !questions.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("ИИ уточняет перед H\(level).").font(.subheadline.weight(.semibold))
                    if !understood.isEmpty { Text(understood).font(.caption).foregroundStyle(Palette.muted) }
                    ForEach(Array(questions.enumerated()), id: \.offset) { _, q in
                        HStack(alignment: .firstTextBaseline, spacing: 6) { Text("•"); Text(q).fixedSize(horizontal: false, vertical: true) }.font(.subheadline)
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.sun.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                field($reply, "Ответь своими словами — тогда будет подсказка H\(level)")
                HStack(spacing: 8) {
                    Button(busy ? "ИИ думает…" : "Ответить") { Task { await send(replying: true) } }.buttonStyle(.borderedProminent).tint(Palette.accent)
                    Button("Без уточнений") { reset() }.buttonStyle(.bordered)
                }
                .disabled(busy)
            } else {
                field($ask, "Что непонятно? Можно не писать — тогда сразу подсказка H\(level)").disabled(locked)
                HStack(spacing: 8) {
                    Button { Task { await send(replying: false) } } label: {
                        Label(busy ? "ИИ думает…" : "\(label) · H\(level)", systemImage: "sparkles")
                    }
                    .buttonStyle(.bordered)
                    .disabled(locked || busy)
                    if locked { Text("после своей попытки").font(.caption).foregroundStyle(Palette.muted) }
                }
            }
            if let error { Text(error).font(.caption).foregroundStyle(Palette.bad) }
        }
    }

    func field(_ text: Binding<String>, _ placeholder: String) -> some View {
        TextField(placeholder, text: text, axis: .vertical)
            .lineLimit(2...6)
            .textFieldStyle(.roundedBorder)
            .font(.subheadline)
    }

    func reset() { ask = ""; reply = ""; questions = []; dialog = []; understood = ""; error = nil }

    /// hcSend(): the hint of the next level, or the mentor's questions
    func send(replying: Bool) async {
        guard !busy, level <= 4 else { return }
        error = nil
        if replying {
            let a = reply.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !a.isEmpty else { error = "Ответь на вопросы ИИ — хотя бы коротко."; return }
            dialog.append(.object(["who": .string("me"), "text": .string(a.jsPrefix(2000))]))
        }
        busy = true
        defer { busy = false }
        var b = request()
        b["ask"] = .string(ask.trimmingCharacters(in: .whitespacesAndNewlines).jsPrefix(2000))
        b["dialog"] = .array(Array(dialog.suffix(4)))
        do {
            let d = try await model.aiPost("/api/ai/hint", b)
            understood = JS.text(d["understood"])
            let qs = (d["questions"]?.array ?? []).map { JS.text($0) }
            if !qs.isEmpty {
                questions = qs; reply = ""
                dialog = Array((dialog + [.object(["who": .string("ai"), "text": .string(qs.joined(separator: "\n").jsPrefix(2000))])]).suffix(4))
            } else {
                done(JS.text(d["hint"]).jsPrefix(3000), level)
                reset()
            }
        } catch {
            self.error = String(describing: error)
            if replying { dialog.removeLast() }
        }
    }
}

// MARK: - the tutor chat

/// the time of the focus block, small, at the top of the mentor's window
struct FocusTimerRow: View {
    @Environment(AppModel.self) private var model
    @State private var asking = false

    var body: some View {
        let f = model.focus, b = f.running, rest = f.restLeft
        HStack(spacing: 10) {
            Image(systemName: b != nil ? "circle.fill" : rest > 0 ? "cup.and.saucer" : "timer")
                .foregroundStyle(b != nil ? Palette.now : rest > 0 ? Palette.ok : Palette.muted)
            VStack(alignment: .leading, spacing: 1) {
                Text(b != nil ? "Фокус-блок · \(FocusEngine.mmss(f.left))" : rest > 0 ? "Отдых · \(FocusEngine.mmss(rest))" : "Фокус-блок на \(FocusEngine.minutes) минут")
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                let today = StudyDate.today(), done = f.engine.done(today).count, broken = f.engine.broken(today)
                Text(done > 0 || broken > 0
                     ? "Сегодня \(done) \(plural(done, "блок", "блока", "блоков"))" + (done > 0 ? " · \(hm(f.engine.doneMinutes(today)))" : "") + (broken > 0 ? " · сорвано \(broken)" : "")
                     : "Уход из приложения больше чем на минуту сорвёт блок")
                    .font(.caption).foregroundStyle(Palette.muted).lineLimit(1)
            }
            Spacer(minLength: 4)
            if b != nil {
                Button(role: .destructive) { asking = true } label: { Image(systemName: "stop.fill") }
                    .buttonStyle(.bordered).accessibilityLabel("Остановить блок")
                    .confirmationDialog("Остановить фокус-блок?", isPresented: $asking, titleVisibility: .visible) {
                        Button("Остановить", role: .destructive) { f.stop() }
                        Button("Продолжить", role: .cancel) {}
                    }
            } else {
                Button("Начать") { f.start() }.buttonStyle(.borderedProminent).tint(Palette.accent)
            }
        }
        .padding(12)
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

/// The mentor's chat (public/tutor.js): it sees where the learner is, explains, and never gives the solution on the screen.
struct TutorChat: View {
    @Environment(AppModel.self) private var model
    @State private var text = ""
    @State private var clearing = false
    @FocusState private var typing: Bool

    var body: some View {
        let t = model.tutor, c = model.tutorContext()
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        FocusTimerRow()
                        content(t, c)
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(16)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: t.messages.count) { _, _ in withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
                .onChange(of: t.sending?.text) { _, _ in withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
                .onAppear { proxy.scrollTo("end", anchor: .bottom) }
            }
            if let info = t.info {
                HStack { Text(info).font(.caption); Spacer(); Button("Понятно") { t.info = nil }.font(.caption.weight(.semibold)) }
                    .padding(10).background(Palette.surface2).padding(.horizontal, 12)
            }
            composer(t)
        }
        .confirmationDialog("Очистить всю переписку с наставником?", isPresented: $clearing, titleVisibility: .visible) {
            Button("Очистить", role: .destructive) { Task { await t.clear() } }
            Button("Отмена", role: .cancel) {}
        }
        .toolbar {
            if !t.messages.isEmpty && model.aiOn {
                ToolbarItem(placement: .topBarLeading) {
                    Button { clearing = true } label: { Image(systemName: "trash") }.accessibilityLabel("Очистить переписку")
                }
            }
        }
        .onAppear { t.open() }
    }

    @ViewBuilder
    func content(_ t: TutorModel, _ c: TutorContext) -> some View {
        if !model.aiOn && !model.demo {
            hello("Нет связи с сервером — наставник ответит, когда она появится.", chips: [])
        } else if t.phase == .loading && t.messages.isEmpty {
            HStack { ProgressView(); Text("Загружаю переписку…").foregroundStyle(Palette.muted) }
        } else if t.messages.isEmpty && t.sending == nil && t.failed == nil {
            if t.phase == .error {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Не получилось загрузить переписку: \(t.loadError).").font(.subheadline)
                    Button("Попробовать ещё раз") { Task { await t.load() } }.buttonStyle(.bordered)
                }
            } else {
                hello((c.place.isEmpty ? "" : "Вижу, где ты сейчас: **\(c.place)**. ")
                      + "Спроси, что непонятно, — объясню на примерах. Готовое решение задачи не дам, но помогу дойти до него самому.", chips: c.chips)
            }
        } else {
            ForEach(Self.marked(t.messages)) { x in
                if x.show { placeMark(x.m.place) }
                bubble(x.m.text, mine: x.m.mine)
            }
            if let s = t.sending {
                if !s.place.isEmpty && s.place != t.messages.last(where: \.mine)?.place { placeMark(s.place) }
                bubble(s.text, mine: true).opacity(0.7)
                HStack(spacing: 6) { ProgressView(); Text("Наставник пишет…").font(.caption).foregroundStyle(Palette.muted) }
            }
            if let f = t.failed {
                bubble(f.text, mine: true)
                HStack(spacing: 6) {
                    Spacer()
                    Text("Не получилось спросить: \(f.error).").foregroundStyle(Palette.bad)
                    Button("Повторить") { Task { await t.retry() } }.bold()
                    Button("Изменить") { if let x = t.edit() { text = x; typing = true } }.bold()
                }
                .font(.caption)
            }
        }
    }

    /// a question shows where it was asked when the place changed (the site's mark between messages)
    struct Marked: Identifiable { let m: TutorMessage; let show: Bool; var id: Int { m.id } }

    static func marked(_ list: [TutorMessage]) -> [Marked] {
        var last = ""
        return list.map { m in
            let show = m.mine && !m.place.isEmpty && m.place != last
            if m.mine && !m.place.isEmpty { last = m.place }
            return Marked(m: m, show: show)
        }
    }

    func hello(_ line: String, chips: [(label: String, ask: String)]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Image(systemName: "sparkles").font(.title3).foregroundStyle(Palette.onAccent)
                .frame(width: 44, height: 44).background(Palette.accent, in: Circle())
            Text("Привет! Я ИИ-наставник.").font(.headline)
            MDText(text: line, font: .subheadline).foregroundStyle(Palette.muted)
            FlowLayout(spacing: 6) {
                ForEach(Array(chips.enumerated()), id: \.offset) { _, x in
                    Button(x.label) { Task { await model.tutor.send(x.ask) } }
                        .font(.subheadline.weight(.medium)).buttonStyle(.bordered).disabled(!model.aiOn)
                }
            }
        }
        .padding(.top, 8)
    }

    func placeMark(_ p: String) -> some View {
        Text(p).font(.caption2).foregroundStyle(Palette.muted).lineLimit(1)
            .padding(.horizontal, 10).padding(.vertical, 3)
            .background(Palette.fill, in: Capsule())
            .frame(maxWidth: .infinity)
    }

    func bubble(_ s: String, mine: Bool) -> some View {
        HStack {
            if mine { Spacer(minLength: 40) }
            Group {
                if mine { Text(s).foregroundStyle(Palette.onAccent).textSelection(.enabled) } else { MentorText(text: s, font: .callout).textSelection(.enabled) }
            }
            .padding(.horizontal, 13).padding(.vertical, 9)
            .background(mine ? Palette.accent : Palette.fill, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            if !mine { Spacer(minLength: 24) }
        }
    }

    func composer(_ t: TutorModel) -> some View {
        let can = model.aiOn
        return VStack(spacing: 4) {
            HStack(alignment: .bottom, spacing: 8) {
                TextField(can ? "Спроси наставника…" : model.demo ? "В демо наставник не отвечает" : "Нет связи с сервером", text: $text, axis: .vertical)
                    .lineLimit(1...6)
                    .focused($typing)
                    .padding(.horizontal, 14).padding(.vertical, 9)
                    .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .disabled(!can)
                Button {
                    let q = text; text = ""
                    Task { await t.send(q) }
                } label: {
                    Image(systemName: "arrow.up").font(.body.weight(.bold)).foregroundStyle(Palette.onAccent)
                        .frame(width: 36, height: 36).background(Palette.accent, in: Circle())
                }
                .disabled(!can || t.sending != nil || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityLabel("Отправить")
            }
            Text("Видит экран и твой ответ · решение не выдаёт").font(.caption2).foregroundStyle(Palette.muted)
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(.bar)
    }
}
