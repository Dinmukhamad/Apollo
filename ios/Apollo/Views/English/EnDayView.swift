import ApolloCore
import SwiftUI

/// A day of the month (viewDay): the phrases of the day with their sound, the tasks with Claude's check, the reward.
struct EnDayView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    let m: Int
    let n: Int
    @State private var phrasesOpen = true
    @State private var part = ""

    var body: some View {
        let c = model.englishCourse, today = StudyDate.today()
        ScrollViewReader { proxy in
            ScrollView {
                if let month = c.month(m), let d = month.days.first(where: { $0.n == n }) {
                    let i = month.days.firstIndex(of: d)!, prev = i > 0 ? month.days[i - 1] : nil, next = i + 1 < month.days.count ? month.days[i + 1] : nil
                    let wk = month.week(of: d)
                    VStack(alignment: .leading, spacing: 16) {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Неделя \(d.week)\(wk.map { " «\($0.title)»" } ?? "") · день \(d.n) из \(month.days.count) · \(d.kindName) · \(d.minutes)")
                                .font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
                            Text(d.title).font(.largeTitle.weight(.bold))
                            if !d.grammar.isEmpty { MDText(text: "Грамматика дня: " + d.grammar).foregroundStyle(Palette.muted) }
                            else if d.isBoss, let g = wk?.goal, !g.isEmpty { MDText(text: g).foregroundStyle(Palette.muted) }
                            EnTaskBar(m: m, day: d).padding(.top, 4)
                        }
                        if let p = prev, !c.dayDone(m, p, today: today) {
                            Note(tint: Palette.now) {
                                Text("Сначала закончи день \(p.n): пропустил день — не перескакивай, а сдвинь урок.")
                                Button("Открыть день \(p.n)") { router.path.append(EnRoute.day(m, p.n)) }.font(.subheadline.weight(.semibold))
                            }
                        }
                        if !d.phrases.isEmpty || !d.tables.isEmpty { phrases(d, c) }
                        ForEach(Array(d.tasks.enumerated()), id: \.element.id) { k, t in
                            EnTaskCard(m: m, day: d, month: month, task: t, number: k + 1)
                                .id(t.id)
                                .onAppear { part = t.isLessonSlot ? "\(t.slot) · \(t.typeName)" : t.typeName; setScreen(d) }
                        }
                        if let r = month.reward(for: d) {
                            let passed = d.isBoss && c.dayPassed(m, d, today: today)
                            Tile {
                                Label(r.ofMonth ? "Награда месяца" : "Награда", systemImage: "crown").font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
                                MDText(text: r.text)
                                if passed { Label("заслужена", systemImage: "checkmark.seal.fill").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ok) }
                                else { Text("Откроется, когда все задания босса сданы.").font(.caption).foregroundStyle(Palette.muted) }
                            }
                        }
                        HStack {
                            if let p = prev { Button { router.path.append(EnRoute.day(m, p.n)) } label: { Label("День \(p.n)", systemImage: "chevron.left") }.buttonStyle(PillButtonStyle()) }
                            if let x = next { Button { router.path.append(EnRoute.day(m, x.n)) } label: { Text("День \(x.n)") + Text(Image(systemName: "chevron.right")) }.buttonStyle(PillButtonStyle(primary: true)) }
                        }
                    }
                    .padding(16)
                    .onAppear {
                        setScreen(d)
                        #if DEBUG
                        let args = ProcessInfo.processInfo.arguments
                        if let k = args.firstIndex(of: "-ApolloDemoTask"), k + 1 < args.count {
                            let id = args[k + 1]
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { proxy.scrollTo(id, anchor: .top) }
                        }
                        #endif
                    }
                } else {
                    ProgressView().padding(.top, 60).task { await model.loadEnglish() }
                }
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Palette.bg)
        .navigationTitle("День \(n)")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { model.place = .english }
        .onDisappear { model.speech.stop() }
    }

    /// tutorContext() of english.js: the month, the day and the part on the screen
    func setScreen(_ d: EnDay) {
        let where_ = "Месяц \(m) · день \(n) «\(d.title)»"
        model.screen = TutorContext(course: "en", place: where_ + (part.isEmpty ? "" : " · \(part)"), kind: "step",
                                    page: "Курс английского, \(where_)\(d.grammar.isEmpty ? "" : ", грамматика дня: \(d.grammar)"). Часть: \(part)")
    }

    func phrases(_ d: EnDay, _ c: EnglishCourse) -> some View {
        Tile {
            DisclosureGroup(isExpanded: $phrasesOpen) {
                VStack(alignment: .leading, spacing: 12) {
                    if !d.phrases.isEmpty {
                        Text("Прочитай каждую вслух 2 раза, потом сверни их и делай задания по порядку.").font(.caption).foregroundStyle(Palette.muted)
                        ForEach(Array(d.phrases.enumerated()), id: \.offset) { _, p in
                            HStack(alignment: .top, spacing: 10) {
                                SayButton(text: p.en)
                                VStack(alignment: .leading, spacing: 2) {
                                    MDText(text: p.en, font: .body.weight(.semibold))
                                    MDText(text: p.ru, font: .subheadline).foregroundStyle(Palette.muted)
                                }
                            }
                        }
                        Button { model.speech.sayAll(d.phrases.map(\.en), rate: c.rate) } label: { Label("Прослушать все", systemImage: "speaker.wave.2") }
                            .buttonStyle(PillButtonStyle())
                    }
                    ForEach(Array(d.tables.enumerated()), id: \.offset) { _, t in EnTableView(table: t, sayColumn: 0) }
                    ForEach(Array(d.notes.enumerated()), id: \.offset) { _, x in MDText(text: x, font: .subheadline) }
                }
                .padding(.top, 10)
            } label: {
                Label("Фразы дня", systemImage: "speaker.wave.2").font(.title3.weight(.bold))
            }
            .tint(Palette.ink)
        }
    }
}

/// One task (taskHtml): its text, scene, conversation, the fields, «Сдать на проверку» and Claude's verdict.
struct EnTaskCard: View {
    @Environment(AppModel.self) private var model
    let m: Int
    let day: EnDay
    let month: EnMonth
    let task: EnTask
    let number: Int
    @State private var typed: String?
    @State private var typedItems: [Int: String] = [:]
    @State private var debounce = Debounce()
    @State private var problem: String?
    @State private var askEmpty = false

    var key: String { EnglishCourse.key(m, task) }

    var body: some View {
        let c = model.englishCourse, s = c.taskState(m, task, today: StudyDate.today()), busy = model.enChecking.contains(key)
        Tile {
            HStack(spacing: 10) {
                Group { if s.passed { Image(systemName: "checkmark") } else { Text("\(number)") } }
                    .font(.subheadline.weight(.bold)).frame(width: 30, height: 30)
                    .foregroundStyle(s.passed ? Palette.ok : Palette.ink)
                    .background(s.passed ? Palette.ok.opacity(0.14) : Palette.fill, in: Circle())
                Text((task.isLessonSlot ? "\(task.slot) · " : "") + task.typeName).font(.title3.weight(.bold))
                Spacer()
                badge(s)
            }
            Text("\(task.id) · \(task.type) · \(task.xp) XP\(task.minutes.isEmpty ? "" : " · \(task.minutes)")\(task.type == "bonus" ? " · по желанию" : "")")
                .font(.caption).foregroundStyle(Palette.muted)
            if let scene = task.scene {
                Note {
                    MDText(text: "**Сцена:** " + scene, font: .subheadline)
                    if let q = task.search, let url = URL(string: "https://www.youtube.com/results?search_query=" + (q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q)) {
                        Link(destination: url) { Label("Найти на YouTube", systemImage: "play.rectangle") }.font(.subheadline.weight(.semibold))
                    }
                    Text("Или на платформе, где у тебя есть фильм. Смотри с английскими субтитрами.").font(.caption2).foregroundStyle(Palette.muted)
                }
            }
            if !task.itemized { MDText(text: task.task.capitalizedFirst) }
            if let cr = task.criteria {
                DisclosureGroup { MDText(text: cr, font: .subheadline).padding(.top, 6) } label: { Text("Критерии проверки").font(.subheadline.weight(.semibold)) }
                    .tint(Palette.ink)
            }
            if task.slot == "REVIEW" { review(c) }
            if task.chat != nil { EnChatBox(key: key, task: task, open: s.open) }
            fields(c, s)
            if s.open {
                if s.failed { Note(tint: Palette.now) { Text("Повтор: за зачёт теперь половина XP (+\(s.xpNext)).") } }
                Button {
                    flush()
                    let answer = model.englishCourse.answer(m, task)
                    if task.itemized && EnglishCourse.hasWords(answer) && answer.split(separator: "\n").contains(where: { $0.hasSuffix("—") }) {
                        askEmpty = true
                    } else { submit() }
                } label: {
                    if busy { HStack { ProgressView(); Text(model.waking ? "Сервер просыпается…" : "Проверяю…") } } else { Text("Сдать на проверку") }
                }
                .buttonStyle(PillButtonStyle(primary: true))
                .disabled(busy)
                Text("Проверяет Claude Haiku по критериям урока. Зачёт — от \(EnglishCourse.pass) из 10.").font(.caption).foregroundStyle(Palette.muted)
                if let problem { Note(tint: Palette.bad) { Text(problem) } }
            } else if s.failed, let r = s.retryOn {
                Note(tint: Palette.now) {
                    Text("Повтор — \(r == StudyDate.add(StudyDate.today(), 1) ? "завтра" : fmtDay(r)), перед новым уроком: так правило курса. За зачёт с повтора — половина XP (+\(s.xpNext)).")
                }
            }
            if let res = s.result { EnVerdictView(result: res, xp: s.xp, answer: JS.text(c.rec(key)["answer"])) }
            if !s.tries.isEmpty {
                Text("Попытки: " + s.tries.map { x in
                    "\(fmtDay(x["at"]?.string)) — \(EnglishCourse.int(x["score"]))/10" + (EnglishCourse.int(x["xp"]) > 0 ? " (+\(EnglishCourse.int(x["xp"])) XP)" : "")
                }.joined(separator: " · ")).font(.caption).foregroundStyle(Palette.muted)
            }
            if s.tried, let k = task.key {
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 4) {
                        MDText(text: k, font: .subheadline)
                        Text("Подходит любой ответ с тем же смыслом и верной грамматикой.").font(.caption2).foregroundStyle(Palette.muted)
                    }
                    .padding(.top, 6)
                } label: { Text("Ключ").font(.subheadline.weight(.semibold)) }
                .tint(Palette.ink)
            }
        }
        .confirmationDialog("Не все пункты заполнены — пустые засчитаются как ошибка. Сдать так?", isPresented: $askEmpty, titleVisibility: .visible) {
            Button("Сдать") { submit() }
            Button("Вернуться", role: .cancel) {}
        }
        .onDisappear { flush() }
    }

    @ViewBuilder
    func badge(_ s: EnglishCourse.TaskState) -> some View {
        if s.passed { Label("\(s.xp) XP", systemImage: "checkmark").font(.caption.weight(.semibold)).foregroundStyle(Palette.ok) }
        else if s.failed { Text(s.open ? "повтор" : "повтор завтра").font(.caption.weight(.semibold)).foregroundStyle(Palette.bad) }
        else { Chip(text: "\(task.xp) XP") }
    }

    func submit() {
        problem = nil
        Task { problem = await model.englishCheck(key) }
    }

    // MARK: fields

    @ViewBuilder
    func fields(_ c: EnglishCourse, _ s: EnglishCourse.TaskState) -> some View {
        if task.itemized, let items = task.items {
            let lead = task.lead ?? task.hint ?? ""
            if !lead.isEmpty { MDText(text: lead.capitalizedFirst) }
            let saved = c.items(key, count: items.count)
            ForEach(Array(items.enumerated()), id: \.offset) { i, x in
                VStack(alignment: .leading, spacing: 4) {
                    MDText(text: "\(i + 1). " + x, font: .subheadline)
                    TextField("", text: Binding(get: { typedItems[i] ?? saved[i] }, set: { v in
                        typedItems[i] = v
                        debounce.run(after: 0.5) { flush() }
                    }))
                    .textInputAutocapitalization(.sentences).autocorrectionDisabled().keyboardType(.asciiCapable)
                    .padding(10).background(Palette.fill, in: RoundedRectangle(cornerRadius: 10))
                    .disabled(!s.open)
                }
            }
        } else {
            let label = task.type == "roleplay" ? "Мои реплики — по одной в строке" : task.type == "bonus" && task.chat != nil ? "3 исправления, которые получил, и 3 новые фразы" : "Ответ по-английски"
            let text = typed ?? c.draft(key)
            VStack(alignment: .leading, spacing: 6) {
                Text(label).font(.subheadline.weight(.semibold))
                ZStack(alignment: .topLeading) {
                    TextEditor(text: Binding(get: { typed ?? c.draft(key) }, set: { v in
                        typed = v
                        debounce.run(after: 0.6) { flush() }
                    }))
                    .frame(minHeight: task.voice ? 150 : 120)
                    .scrollContentBackground(.hidden)
                    .textInputAutocapitalization(.sentences).autocorrectionDisabled()
                    .disabled(!s.open)
                    if text.isEmpty, let ph = placeholder {
                        Text(ph).foregroundStyle(Palette.muted).padding(.top, 8).padding(.leading, 5).allowsHitTesting(false)
                    }
                }
                .padding(8)
                .background(Palette.fill, in: RoundedRectangle(cornerRadius: 12))
                let w = EnglishCourse.countWords(text)
                HStack(spacing: 8) {
                    Text("\(w) \(plural(w, "слово", "слова", "слов"))").font(.caption).foregroundStyle(Palette.muted)
                    Spacer()
                    if task.type == "roleplay" && s.open {
                        Button("Взять мои реплики из разговора") {
                            let lines = c.log(key).filter { $0.who == "me" }.map { $0.text.jsTrimmed }.filter { !$0.isEmpty }
                            if lines.isEmpty { model.showToast("В разговоре выше пока нет твоих реплик."); return }
                            typed = lines.joined(separator: "\n"); flush()
                        }
                        .font(.caption.weight(.semibold))
                    }
                    if s.open && (task.voice || task.type == "scene") { MicButton(field: "ans-" + key, text: text) { v in typed = v; debounce.run(after: 0.6) { flush() } } }
                }
                if s.open && task.voice {
                    Text("Нажми «Сказать» и говори короткими фразами. Текст руками не исправляй: не то слово — подсказка про произношение.")
                        .font(.caption).foregroundStyle(Palette.muted)
                    VoiceRecordRow(key: key)
                }
            }
        }
    }

    var placeholder: String? {
        task.type == "roleplay" ? "Возьми свои реплики из разговора выше или вставь их из приложения Claude."
            : task.type == "bonus" && task.chat != nil ? "Corrections:\n1) …\n2) …\n3) …\nNew phrases:\n1) …\n2) …\n3) …" : nil
    }

    /// what was typed goes to the records (setRec with draft or items), as the site does on every input
    func flush() {
        let c = model.englishCourse
        if let t = typed, t != c.draft(key) { let k = key; model.editEnglish { c, now in c.setDraft(k, t, now: now) } }
        if let items = task.items, !typedItems.isEmpty {
            var all = c.items(key, count: items.count)
            for (i, v) in typedItems where i < all.count { all[i] = v }
            if all != c.items(key, count: items.count) {
                let k = key, list = all.map(JSONValue.string)
                model.editEnglish { c, now in c.setRec(k, ["items": .array(list)], now: now) }
            }
        }
        typed = nil; typedItems = [:]
    }

    @ViewBuilder
    func review(_ c: EnglishCourse) -> some View {
        let found = c.review(m, day, task)
        if found.isEmpty {
            Text("Здесь появятся твои ответы для сравнения, когда они будут сданы.").font(.caption).foregroundStyle(Palette.muted)
        } else {
            ForEach(found, id: \.id) { x in
                DisclosureGroup {
                    Text(x.text).font(.subheadline).padding(.top, 6).frame(maxWidth: .infinity, alignment: .leading)
                } label: { Text("Твой ответ \(x.id)\(x.at.map { " · " + fmtDay($0) } ?? "")").font(.subheadline.weight(.semibold)) }
                .tint(Palette.ink)
            }
        }
    }
}

/// «Сказать»: dictation into a field; while it listens the button stops it
struct MicButton: View {
    @Environment(AppModel.self) private var model
    let field: String
    let text: String
    let onText: (String) -> Void
    @State private var problem: String?

    var body: some View {
        let on = model.speech.listening == field
        Button {
            Task {
                do { try await model.speech.dictate(field: field, before: text, onText: onText) }
                catch { problem = String(describing: error) }
            }
        } label: {
            Label(on ? "Стоп" : "Сказать", systemImage: on ? "stop.circle.fill" : "mic")
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 10).padding(.vertical, 6)
                .foregroundStyle(on ? Palette.onAccent : Palette.ink)
                .background(on ? Palette.bad : Palette.fill, in: Capsule())
        }
        .buttonStyle(.plain)
        .alert("Микрофон", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) { Button("Понятно") {} } message: { Text(problem ?? "") }
    }
}

/// my own voice for a spoken task: recorded and played on this phone only, so I can hear myself
struct VoiceRecordRow: View {
    @Environment(AppModel.self) private var model
    let key: String
    @State private var has = false
    @State private var problem: String?

    var body: some View {
        let rec = model.speech.recording == key, play = model.speech.playing == key
        HStack(spacing: 8) {
            Button {
                Task {
                    do { try await model.speech.record(key) } catch { problem = String(describing: error) }
                    has = model.speech.hasRecording(key)
                }
            } label: {
                Label(rec ? "Остановить запись" : "Записать себя", systemImage: rec ? "stop.circle.fill" : "record.circle")
                    .font(.caption.weight(.semibold)).foregroundStyle(rec ? Palette.bad : Palette.ink)
            }
            if has && !rec {
                Button { model.speech.play(key) } label: {
                    Label(play ? "Стоп" : "Послушать", systemImage: play ? "stop.fill" : "play.fill").font(.caption.weight(.semibold))
                }
            }
            Spacer()
        }
        .buttonStyle(.plain)
        .onAppear { has = model.speech.hasRecording(key) }
        .onChange(of: model.speech.recording) { has = model.speech.hasRecording(key) }
        .alert("Запись", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) { Button("Понятно") {} } message: { Text(problem ?? "") }
        Text("Запись остаётся только на этом телефоне: сайт голос не хранит.").font(.caption2).foregroundStyle(Palette.muted)
    }
}

/// Claude's verdict (verdictHtml)
struct EnVerdictView: View {
    let result: JSONValue
    let xp: Int
    let answer: String

    var body: some View {
        let passed = JS.truthy(result["passed"]), score = EnglishCourse.int(result["score"])
        let words = result["words"].flatMap { $0.isNull ? nil : $0 }.map { EnglishCourse.int($0) } ?? EnglishCourse.countWords(answer)
        let counts = ["слов: \(words)"] + (result["counts"]?.sortedPairs ?? []).filter { $0.0 != "words" }.map { "\($0.0): \(JS.text($0.1))" }
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text("\(score)").font(.largeTitle.weight(.bold)) + Text("/10").font(.title3).foregroundColor(Palette.muted)
                Text(passed ? "Зачёт\(xp > 0 ? " · +\(xp) XP" : "")" : "Не сдано: нужно \(EnglishCourse.pass) из 10")
                    .font(.headline).foregroundStyle(passed ? Palette.ok : Palette.bad)
            }
            ForEach(Array((result["criteria"]?.array ?? []).enumerated()), id: \.offset) { _, cr in
                Label(JS.text(cr["name"]), systemImage: JS.truthy(cr["met"]) ? "checkmark.circle.fill" : "xmark.circle")
                    .font(.subheadline).foregroundStyle(JS.truthy(cr["met"]) ? Palette.ok : Palette.bad)
            }
            Text(counts.joined(separator: " · ")).font(.caption).foregroundStyle(Palette.muted)
            let mistakes = result["mistakes"]?.array ?? []
            if !mistakes.isEmpty {
                Text("Ошибки — исправленные фразы ушли в карточки").font(.caption.weight(.semibold))
                ForEach(Array(mistakes.enumerated()), id: \.offset) { _, x in EnFixRow(wrong: JS.text(x["wrong"]), right: JS.text(x["right"]), why: JS.text(x["why_ru"])) }
            }
            if let p = result["pronunciation"]?.array, !p.isEmpty {
                MDText(text: "**Произношение:** " + p.map { JS.text($0) }.joined(separator: " · "), font: .subheadline)
            }
            if JS.truthy(result["good_ru"]) { MDText(text: "**Получилось:** " + JS.text(result["good_ru"]), font: .subheadline) }
            if JS.truthy(result["tip_ru"]) { MDText(text: "**Совет:** " + JS.text(result["tip_ru"]), font: .subheadline) }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background((passed ? Palette.ok : Palette.bad).opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// a mistake: what was said → how to say it, and why
struct EnFixRow: View {
    let wrong: String
    let right: String
    let why: String
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            (Text(wrong).strikethrough().foregroundColor(Palette.muted) + Text(" → ") + Text(right).bold()).font(.subheadline)
            if !why.isEmpty { MDText(text: why, font: .caption).foregroundStyle(Palette.muted) }
        }
    }
}

/// The conversation with Claude of a bonus or a role play (chatHtml): bubbles with sound and translation, my line.
struct EnChatBox: View {
    @Environment(AppModel.self) private var model
    let key: String
    let task: EnTask
    let open: Bool
    @State private var line = ""
    @State private var shownRu: Set<Int> = []
    @State private var problem: String?
    @State private var restart = false
    @State private var onScreen = false

    var body: some View {
        let c = model.englishCourse, log = c.log(key), pending = model.enSending[key]
        VStack(alignment: .leading, spacing: 8) {
            DisclosureGroup {
                VStack(alignment: .leading, spacing: 6) {
                    Text(task.chat ?? "").font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                    Text("Приложение передаёт его Claude само — просто начни разговор ниже. Можно и в приложении Claude: скопируй текст, поговори там голосом и вставь результат в поле ответа.")
                        .font(.caption2).foregroundStyle(Palette.muted)
                    Button { UIPasteboard.general.string = task.chat; model.showToast("Скопировано.") } label: { Label("Скопировать", systemImage: "doc.on.doc") }
                        .font(.caption.weight(.semibold))
                }
                .padding(.top, 6)
            } label: { Text("Начало разговора для Claude").font(.subheadline.weight(.semibold)) }
            .tint(Palette.ink)
            if log.isEmpty && pending == nil {
                Text("Claude ждёт первую реплику. Поздоровайся — например: *Hi! Nice to meet you.*").font(.caption).foregroundStyle(Palette.muted)
            }
            ForEach(log) { x in bubble(x) }
            if let pending {
                bubble(EnglishCourse.Line(id: -1, who: "me", text: pending))
                HStack { ProgressView(); Text(model.waking ? "Сервер просыпается…" : "Claude отвечает…").font(.caption).foregroundStyle(Palette.muted) }
            }
            if open {
                HStack(alignment: .bottom, spacing: 8) {
                    TextField("Скажи или напиши по-английски", text: $line, axis: .vertical)
                        .lineLimit(1...4).textInputAutocapitalization(.sentences).autocorrectionDisabled()
                        .padding(10).background(Palette.fill, in: RoundedRectangle(cornerRadius: 12))
                        .onSubmit(send)
                    Button(action: send) { Image(systemName: "arrow.up.circle.fill").font(.title) }
                        .disabled(line.jsTrimmed.isEmpty || pending != nil)
                        .accessibilityLabel("Отправить")
                }
                HStack(spacing: 10) {
                    MicButton(field: "say-" + key, text: line) { line = $0 }
                    Spacer()
                    Text("Твоих реплик: \(c.myLineCount(key))").font(.caption).foregroundStyle(Palette.muted)
                    if !log.isEmpty {
                        Button("Начать заново") { restart = true }.font(.caption.weight(.semibold)).disabled(pending != nil)
                    }
                }
                if let problem { Note(tint: Palette.bad) { Text(problem) } }
            }
        }
        .padding(12)
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .onAppear { onScreen = true }
        .onDisappear { onScreen = false }
        .confirmationDialog("Начать разговор заново? Реплики этого разговора сотрутся.", isPresented: $restart, titleVisibility: .visible) {
            Button("Начать заново", role: .destructive) { let k = key; model.editEnglish { c, now in c.restartTalk(k, now: now) } }
            Button("Оставить", role: .cancel) {}
        }
    }

    func bubble(_ x: EnglishCourse.Line) -> some View {
        let me = x.who == "me"
        return HStack {
            if me { Spacer(minLength: 40) }
            VStack(alignment: .leading, spacing: 4) {
                Text(x.text).font(.subheadline)
                if !me {
                    HStack(spacing: 12) {
                        SayButton(text: x.text)
                        if x.ru != nil {
                            Button(shownRu.contains(x.id) ? "скрыть перевод" : "перевод") {
                                if shownRu.contains(x.id) { shownRu.remove(x.id) } else { shownRu.insert(x.id) }
                            }
                            .font(.caption.weight(.semibold))
                        }
                    }
                    if shownRu.contains(x.id), let ru = x.ru { Text(ru).font(.caption).foregroundStyle(Palette.muted) }
                }
            }
            .padding(10)
            .foregroundStyle(me ? Palette.onAccent : Palette.ink)
            .background(me ? Palette.accent : Palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            if !me { Spacer(minLength: 40) }
        }
    }

    func send() {
        let text = line.jsTrimmed
        guard !text.isEmpty, model.enSending[key] == nil else { return }
        problem = nil
        line = ""
        Task {
            if let why = await model.englishTalk(key, text, onScreen: { onScreen }) {
                problem = why
                if line.isEmpty { line = text }
            }
        }
    }
}

extension String {
    /// cap(): the first letter capital
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}
