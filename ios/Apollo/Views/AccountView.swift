import ApolloCore
import SwiftUI

/// The account: who is signed in and since when, the courses, the theme, a backup of the records, the password, sign-out.
struct AccountView: View {
    @Environment(AppModel.self) private var model
    @State private var confirmSignOut = false

    var since: String? {
        guard let s = model.account?.createdAt?.prefix(10), let d = StudyDate.noon(String(s)) else { return nil }
        let f = DateFormatter()
        f.locale = Locale(identifier: "ru_RU")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "d MMM yyyy"
        return f.string(from: d)
    }

    var initials: String {
        let l = model.login ?? ""
        let parts = l.split(whereSeparator: { "._-".contains($0) })
        let s = parts.count > 1 ? String(parts[0].prefix(1) + parts[1].prefix(1)) : String(l.prefix(1))
        return s.isEmpty ? "?" : s.uppercased()
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 14) {
                        Text(initials)
                            .font(.title3.weight(.bold))
                            .foregroundStyle(Palette.onAccent)
                            .frame(width: 52, height: 52)
                            .background(Palette.accent, in: Circle())
                        VStack(alignment: .leading, spacing: 2) {
                            Text(model.login ?? "").font(.headline)
                            Text(since.map { "В Apollo с \($0)" } ?? "Аккаунт Apollo").font(.subheadline).foregroundStyle(Palette.muted)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
                Section("Мои курсы") {
                    if let p = model.python {
                        LabeledContent("Python Backend", value: "Неделя \(p.week) · пройдено \(p.done) из 220 · уровень \(p.level)")
                    }
                    if let e = model.english {
                        LabeledContent("English", value: e.started ? "Месяц \(e.next?.month ?? 1) · пройдено \(e.done) из \(e.total) уроков · \(e.rank)" : "Ещё не начат")
                    }
                }
                RemindersSection()
                Section("Оформление") {
                    Picker("Тема", selection: Binding(get: { model.theme }, set: { model.setTheme($0) })) {
                        ForEach(ThemeChoice.allCases) { Text($0.title).tag($0) }
                    }
                }
                Section {
                    ForEach([Course.python, .english], id: \.self) { c in
                        if let url = model.backupFile(c) {
                            ShareLink(item: url) {
                                Label("Резервная копия · \(c == .python ? "Python Backend" : "English")", systemImage: "square.and.arrow.up")
                            }
                        }
                    }
                } header: {
                    Text("Записи")
                } footer: {
                    Text("Копия записей курса — последняя версия из базы, файл JSON.")
                }
                Section {
                    NavigationLink("Сменить пароль") { ChangePasswordView() }
                    Button("Выйти", role: .destructive) { confirmSignOut = true }
                }
            }
            .navigationTitle("Аккаунт")
            .confirmationDialog("Выйти из аккаунта на этом телефоне?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Выйти", role: .destructive) { Task { await model.signOut() } }
            } message: {
                Text("Записи останутся в базе. На телефоне их копия удалится.")
            }
            .refreshable { await model.refresh() }
        }
    }
}

struct ChangePasswordView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var old = ""
    @State private var new = ""
    @State private var new2 = ""
    @State private var error: String?
    @State private var busy = false
    @State private var done = false

    var body: some View {
        Form {
            Section {
                SecureField("Текущий пароль", text: $old).textContentType(.password)
                SecureField("Новый пароль (от 10 символов)", text: $new).textContentType(.newPassword)
                SecureField("Новый пароль ещё раз", text: $new2).textContentType(.newPassword)
            } footer: {
                Text("После смены пароля другие входы в аккаунт закроются.")
            }
            if let error { Text(error).foregroundStyle(Palette.bad) }
            if done { Label("Пароль изменён", systemImage: "checkmark.circle.fill").foregroundStyle(Palette.ok) }
            Button {
                Task { await change() }
            } label: {
                HStack { if busy { ProgressView() }; Text("Сменить пароль") }
            }
            .disabled(busy || old.isEmpty || new.isEmpty)
        }
        .navigationTitle("Смена пароля")
    }

    func change() async {
        error = nil
        guard new.count >= AccountRules.passwordMin else { error = "Пароль — не короче 10 символов."; return }
        guard new == new2 else { error = "Пароли не совпадают."; return }
        busy = true
        defer { busy = false }
        do {
            try await model.changePassword(old: old, new: new)
            done = true
            old = ""; new = ""; new2 = ""
        } catch {
            self.error = String(describing: error)
        }
    }
}

struct LibraryView: View {
    var body: some View {
        NavigationStack {
            VStack(spacing: 14) {
                Image(systemName: "books.vertical").font(.largeTitle).foregroundStyle(Palette.muted)
                Text("Библиотека появится в приложении позже").font(.title3.weight(.semibold))
                Text("Книги и аудиокниги, читалка и плеер — на этапе 7. Пока они на сайте.")
                    .foregroundStyle(Palette.muted).multilineTextAlignment(.center)
            }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Palette.bg)
            .navigationTitle("Библиотека")
        }
    }
}

/// Reminders on this phone: local notifications, no network and no paid Apple account needed.
struct RemindersSection: View {
    @Environment(AppModel.self) private var model
    @State private var daily = Reminders.daily
    @State private var evening = Reminders.evening
    @State private var weekdays = Reminders.weekdaysOnly
    @State private var time = Calendar.current.date(from: DateComponents(hour: Reminders.hour, minute: Reminders.minute)) ?? Date()
    @State private var denied = false

    var body: some View {
        Section {
            Toggle("Напоминать об учёбе", isOn: $daily)
            if daily {
                DatePicker("Время", selection: $time, displayedComponents: .hourAndMinute)
                Toggle("Только по будням", isOn: $weekdays)
            }
            Toggle("Вечером, если серия дня не набрана", isOn: $evening)
            if denied {
                Text("Уведомления для Apollo выключены в Настройках iPhone: Настройки → Уведомления → Apollo.").font(.caption).foregroundStyle(Palette.bad)
            }
        } header: {
            Text("Напоминания")
        } footer: {
            Text("Утром — квест дня и сколько тем ждёт «Повторение дня», в \(Reminders.eveningHour):00 — сколько задач на код осталось до огонька серии. Напоминания приходят с телефона, без интернета; на сайте их нет.")
        }
        .onChange(of: daily) { _, _ in save() }
        .onChange(of: evening) { _, _ in save() }
        .onChange(of: weekdays) { _, _ in save() }
        .onChange(of: time) { _, _ in save() }
        .task { let ok = await Reminders.allowed(); denied = (daily || evening) && !ok }
    }

    func save() {
        Reminders.daily = daily
        Reminders.evening = evening
        Reminders.weekdaysOnly = weekdays
        let c = Calendar.current.dateComponents([.hour, .minute], from: time)
        Reminders.hour = c.hour ?? 9
        Reminders.minute = c.minute ?? 0
        let rules = model.pythonRules
        Task {
            if daily || evening { denied = !(await Reminders.ask()) }
            await Reminders.schedule(rules)
        }
    }
}
