import ApolloCore
import SwiftUI

/// The journal of a day (logHtml): the site's checks, the form, the draft kept while it is typed.
struct JournalStep: View {
    @Environment(AppModel.self) private var model
    let n: Int, i: Int
    @State private var form = PythonCourse.Journal()
    @State private var loaded = false
    @State private var edited = false
    @State private var error: String?
    @State private var done: String?
    @State private var debounce = Debounce()
    @State private var drafting = false
    @State private var draftNote: String?

    var body: some View {
        let course = model.pythonCourse
        let j = course.journal(n, i)
        let saved = j.saved
        let r = course.results(n, i)
        let gate = course.gate(n, i)
        VStack(alignment: .leading, spacing: 14) {
            StepTitle(text: "Журнал занятия")
            if saved?["aj"] == .bool(true) {
                Note(tint: Palette.now) { Text("Этот журнал написал ИИ-наставник по фактам сайта. Можно поправить любое поле и сохранить.") }
            }
            if let checks = Site.curriculum.weekJSON(n)?["days"]?.array?[i]["checks"]?.array, !checks.isEmpty {
                Tile {
                    Label("Что проверить", systemImage: "checklist").font(.headline)
                    ForEach(Array(checks.enumerated()), id: \.offset) { _, x in
                        HStack(alignment: .firstTextBaseline, spacing: 8) { Image(systemName: "checkmark").font(.caption); Text(JS.text(x)).font(.subheadline) }
                    }
                }
            }
            evidence(r: r, gate: gate)
            Text("Запиши результат и помощь честно. Занятие можно сохранить в работе. Для отметки «выполнено» нужны дата, время, результат, код/файл и проверенные случаи.")
                .font(.caption).foregroundStyle(Palette.muted)
            if j.draft && !edited { Note(tint: Palette.now) { Text("Восстановлен черновик этого занятия.") } }
            if model.aiOn || model.demo {
                draftBox
                helpBox
            }
            fields
            Note { Text("После H3/H4: объяснить решение, закрыть пример, написать заново, решить похожую задачу, назвать ошибку. Отметка занятия не заменяет проверку этих действий.") }
            Toggle("Занятие выполнено; результат и проверки записаны. Назначить повторения +1 / +3 / +7 / +14 дней.", isOn: bindDone)
                .font(.subheadline)
            if let error { Text(error).font(.subheadline).foregroundStyle(Palette.bad) }
            if let done { Text(done).font(.subheadline).foregroundStyle(Palette.ok) }
            Button { save() } label: {
                Label(JS.truthy(saved?["completed"]) ? "Обновить запись" : "Сохранить запись", systemImage: "checkmark")
            }
            .buttonStyle(PillButtonStyle(primary: true))
            Text("Повторения считаются от фактической даты завершения, а не от плановой.").font(.caption).foregroundStyle(Palette.muted)
            AICheckBox(key: PythonCourse.dkey(n, i) + ":log") { model.pythonCourse.aiJournalBody(n, i, form) }
        }
        .onAppear {
            guard !loaded else { return }
            form = model.pythonCourse.journal(n, i).form
            loaded = true
        }
        .onChange(of: form) { _, f in
            guard loaded, edited else { return }
            let (dn, di) = (n, i)
            debounce.run { model.editPython { $0.saveJournalDraft(dn, di, f) } }
        }
    }

    /// aiDraftHtml(): the AI drafts the journal from the site's facts; the learner's own fields stay as they are
    var draftBox: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                Task { await draft() }
            } label: { Label(drafting ? "Собираю черновик…" : "Черновик журнала с ИИ", systemImage: "sparkles") }
            .buttonStyle(.bordered)
            .disabled(drafting)
            Text(draftNote ?? "Только из фактов сайта; чего сайт не знает — пометка «[допиши: …]». Заполненные тобой поля не меняются.")
                .font(.caption).foregroundStyle(draftNote == nil ? Palette.muted : Palette.ink)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Palette.line, style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
    }

    func draft() async {
        let (dn, di) = (n, i)
        let fieldNotes = [("Результат", "outcome"), ("Доказательство", "evidence"), ("Проверки", "tests"), ("Ошибка", "error"), ("Commit", "commit"), ("Документация", "docs")]
            .compactMap { t, k -> String? in let v = form[k].trimmingCharacters(in: .whitespacesAndNewlines); return v.isEmpty ? nil : "\(t): \(v)" }
            .joined(separator: "\n")
        drafting = true
        draftNote = "Собираю черновик… Первый запрос после паузы может идти до минуты."
        defer { drafting = false }
        do {
            let body = model.pythonCourse.journalDraftBody(dn, di, lessons: model.courseLessons, notes: fieldNotes, checks: true)
            let data = try await model.aiPost("/api/ai/draft", body)
            var f = form
            let filled = model.pythonCourse.applyDraft(dn, di, &f, data)
            form = f
            if !filled.isEmpty { edited = true }
            let missing = (data["missing"]?.array ?? []).map { JS.text($0) }.filter { !$0.isEmpty }
            draftNote = filled.isEmpty ? "Все поля уже заполнены тобой — черновик ничего не изменил."
                : "Заполнено: \(filled.joined(separator: ", ")). Проверь каждое поле и исправь своими словами." + (missing.isEmpty ? "" : " Допиши сам: \(missing.joined(separator: "; ")).") + " Самостоятельность выбери сам."
        } catch {
            draftNote = String(describing: error)
        }
    }

    /// journalHelpHtml(): where one is stuck, in one's own words; the mentor works out the task and hints H1–H4
    var helpBox: some View {
        let id = PythonCourse.dkey(n, i), ah = model.pythonCourse.aiHints(id)
        return VStack(alignment: .leading, spacing: 8) {
            Label("Подсказка ИИ по занятию", systemImage: "sparkles").font(.headline)
            Text("Напиши, где застрял: какая задача, что пробовал, что непонятно. ИИ сначала разберётся и, если нужно, спросит, потом подскажет по ступеням H1–H4 — без готового решения. Ступень попадёт в «Максимальную помощь».")
                .font(.caption).foregroundStyle(Palette.muted)
            ForEach(Array(ah.enumerated()), id: \.offset) { k, h in AIHintNote(level: k + 1, text: h) }
            if ah.count < 4 && model.aiOn {
                let (dn, di) = (n, i)
                HintChat(level: ah.count + 1, label: "Подсказка", request: { model.pythonCourse.journalHintBody(dn, di, level: ah.count + 1) },
                         done: { text, level in
                    model.editPython { $0.recordJournalHint(dn, di, level: level, text: text) }
                    if (PythonCourse.hintOrder.firstIndex(of: form["hint"].isEmpty ? "H0" : form["hint"]) ?? 0) < level {
                        form["hint"] = "H\(level)"; edited = true
                    }
                })
                .id("j\(id)-\(ah.count)")
            }
        }
        .padding(12)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    func bind(_ field: String) -> Binding<String> {
        Binding(get: { form[field] }, set: { form[field] = $0; edited = true; error = nil; done = nil })
    }

    var bindDone: Binding<Bool> {
        Binding(get: { form.completed }, set: { form.completed = $0; edited = true; error = nil; done = nil })
    }

    @ViewBuilder
    func evidence(r: DayResults, gate: String) -> some View {
        if !r.any {
            Note { Text("Результаты теста, задач и проекта с автопроверкой появятся здесь. Отметить занятие выполненным можно, когда решены все задачи занятия и проект.") }
        } else {
            let q = r.quiz.map { "тест — лучший \(JSONValue.format(JS.number($0["best"])))% (с первой попытки \(JSONValue.format(JS.number($0["first"])))%)" } ?? "тест не пройден"
            let extra = (r.extraTotal ?? 0) > 0 || r.extra > 0 ? " · дополнительные — \(r.extra)\(r.extraTotal.map { " из \($0)" } ?? "")" : ""
            let project = r.project.map { " · проект — \($0 ? "тесты пройдены" : "не пройден")" } ?? ""
            let hints = r.hint == "H0" ? "не открывались" : "до " + r.hint
            Note(tint: Palette.now) {
                Text("Результаты на сайте: \(q) · задачи — \(PythonCourse.tasksLine(r))\(extra)\(project) · подсказки — \(hints).")
                if gate.isEmpty {
                    Label("Все задачи и проект решены — занятие можно отметить выполненным.", systemImage: "checkmark").foregroundStyle(Palette.ok)
                } else {
                    Text(gate).bold()
                }
                Button { fill(r) } label: { Label("Подставить в журнал", systemImage: "pencil") }.buttonStyle(.bordered)
            }
        }
    }

    /// fillEvidence(): the site's results into the form
    func fill(_ r: DayResults) {
        let line = PythonCourse.evidenceLine(r)
        if !form["tests"].contains("Автопроверка на сайте") {
            let t = form["tests"].trimmingCharacters(in: .whitespacesAndNewlines)
            form["tests"] = (t.isEmpty ? "" : t + "\n") + line
        }
        if form["evidence"].trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { form["evidence"] = "Решения задач и проекта на сайте (\(PythonCourse.dkey(n, i)))" }
        if form["hint"].isEmpty { form["hint"] = r.hint }
        edited = true
        done = "Результаты подставлены. Проверь поля и сохрани запись."
    }

    func save() {
        let (dn, di, f) = (n, i, form)
        let was = JS.truthy(model.pythonState?["days"]?[PythonCourse.dkey(n, i)]?["completed"])
        switch model.editPython({ $0.saveJournal(dn, di, f) }) {
        case .refused(let why): error = why; done = nil
        default:
            error = nil
            edited = false
            done = f.completed ? (was ? "Запись обновлена." : "Занятие записано. Повторения назначены от фактической даты.") : "Черновик занятия сохранён."
            form = model.pythonCourse.journal(n, i).form
        }
    }

    static let pickerDate: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    var dateBinding: Binding<Date> {
        Binding(get: {
            Self.pickerDate.date(from: form["date"]).map { $0.addingTimeInterval(12 * 3600) } ?? Date()
        }, set: { d in
            form["date"] = Self.pickerDate.string(from: d)
            edited = true; error = nil; done = nil
        })
    }

    var fields: some View {
        let today = Self.pickerDate.date(from: StudyDate.today()).map { $0.addingTimeInterval(23 * 3600) } ?? Date()
        return VStack(alignment: .leading, spacing: 12) {
            DatePicker("Фактическая дата", selection: dateBinding, in: ...today, displayedComponents: .date)
            VStack(alignment: .leading, spacing: 4) {
                let plan = model.pythonCourse.planHours()
                Text("Фактическая работа, минут (без перерывов)").font(.subheadline.weight(.semibold))
                if plan > 0 { Text("План на сегодня: \(plan) ч = \(plan * 60) мин").font(.caption).foregroundStyle(Palette.muted) }
                TextField("Например, 240", text: bind("minutes")).keyboardType(.numberPad).textFieldStyle(.roundedBorder)
            }
            Picker("Самостоятельность", selection: bind("independence")) {
                Text("Не оценена").tag("")
                ForEach(0..<5, id: \.self) { v in Text("\(v)/4 · \(PythonCourse.independenceNames[v])").tag(String(v)) }
            }
            Picker("Максимальная помощь", selection: bind("hint")) {
                Text("Не записана").tag("")
                ForEach(0..<PythonCourse.journalHints.count, id: \.self) { k in
                    let h = PythonCourse.journalHints[k]
                    Text("\(h.0) · \(h.1)").tag(h.0)
                }
            }
            area("Что сделал и какой результат получил", "outcome", "Конкретный результат: что работает и что пока не получилось.")
            line("Код, файл или ссылка на доказательство", "evidence", "Имя файла / путь / ссылка / описание приложенного кода")
            area("Какие проверки выполнил", "tests", "Вход → ожидание → фактический результат.")
            area("Главная ошибка и как нашёл причину", "error", "Ошибка → гипотеза → проверка → исправление. Если ошибок не нашёл, так и запиши.")
            line("Commit / ветка", "commit", "Если сегодня была проектная правка")
            line("Что прочитал в документации", "docs", "Ссылка и вывод; либо не использовал")
            Picker("Следующее действие", selection: bind("decision")) {
                ForEach(PythonCourse.decisions, id: \.self) { Text($0).tag($0) }
            }
        }
        .pickerStyle(.menu)
    }

    func area(_ title: String, _ field: String, _ placeholder: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.subheadline.weight(.semibold))
            TextField(placeholder, text: bind(field), axis: .vertical)
                .lineLimit(3...10)
                .textFieldStyle(.roundedBorder)
        }
    }

    func line(_ title: String, _ field: String, _ placeholder: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.subheadline.weight(.semibold))
            TextField(placeholder, text: bind(field)).textFieldStyle(.roundedBorder).autocorrectionDisabled()
        }
    }
}
