import ApolloCore
import SwiftUI

/// Sign-in, registration and recovery, with the site's texts and hints.
struct AuthView: View {
    enum Mode: String { case login, register, recover }

    @Environment(AppModel.self) private var model
    @State private var mode: Mode = .login
    @State private var login = UserDefaults.standard.string(forKey: "apollo.lastLogin") ?? ""
    @State private var password = ""
    @State private var password2 = ""
    @State private var invite = ""
    @State private var recovery = ""
    @State private var error: String?
    @State private var busy = false
    @FocusState private var focus: Field?

    enum Field: Hashable { case login, password, password2, invite, recovery }

    var title: String { mode == .login ? "С возвращением" : mode == .register ? "Создай аккаунт" : "Восстановление доступа" }
    var subtitle: String {
        switch mode {
        case .login: return "Войди, чтобы продолжить курсы с того места, где остановился."
        case .register: return "Один аккаунт для всех курсов Apollo: Python Backend, English и следующих."
        case .recover: return "Логин, код восстановления, который сайт показал при регистрации, и новый пароль."
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 12) {
                    ApolloMark(size: 44)
                    Text("Apollo").font(.title2.weight(.bold))
                }
                if mode == .recover {
                    Button { switchTo(.login) } label: { Label("Ко входу", systemImage: "chevron.left") }
                        .font(.subheadline.weight(.semibold))
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(title).font(.largeTitle.weight(.bold))
                    Text(subtitle).foregroundStyle(Palette.muted)
                }
                if mode != .recover {
                    Picker("Вход или регистрация", selection: Binding(get: { mode }, set: { switchTo($0) })) {
                        Text("Вход").tag(Mode.login)
                        Text("Регистрация").tag(Mode.register)
                    }
                    .pickerStyle(.segmented)
                }
                form
                if let error {
                    Text(error)
                        .font(.subheadline)
                        .foregroundStyle(Palette.bad)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Palette.bad.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityAddTraits(.isStaticText)
                }
                if mode == .register {
                    Text("Писем сайт не отправляет: после регистрации покажет код восстановления на случай, если забудешь пароль.")
                        .font(.footnote).foregroundStyle(Palette.muted)
                }
                #if DEBUG
                DevServerField()
                #endif
            }
            .padding(20)
            .frame(maxWidth: 520)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Palette.bg)
    }

    @ViewBuilder var form: some View {
        VStack(alignment: .leading, spacing: 14) {
            field("Логин", text: $login, field: .login, content: .username,
                  hint: mode == .register ? loginHint : nil)
            if mode == .recover {
                field("Код восстановления", text: $recovery, field: .recovery, content: .oneTimeCode, placeholder: "XXXXX-XXXXX-XXXXX-XXXXX", caps: .characters)
            }
            secure(mode == .recover ? "Новый пароль" : "Пароль", text: $password, field: .password,
                   content: mode == .login ? .password : .newPassword, hint: mode == .login ? nil : passwordHint,
                   aside: mode == .login ? AnyView(Button("Забыли пароль?") { switchTo(.recover) }.font(.footnote.weight(.semibold))) : nil)
            if mode != .login {
                secure(mode == .recover ? "Повтори новый пароль" : "Повтори пароль", text: $password2, field: .password2, content: .newPassword, hint: repeatHint)
            }
            if mode == .register {
                field("Код приглашения", text: $invite, field: .invite, content: nil, hint: ("Код даёт автор курсов.", nil))
            }
            Button(action: submit) {
                HStack {
                    if busy { ProgressView().tint(Palette.onAccent) }
                    Text(mode == .login ? "Войти" : mode == .register ? "Создать аккаунт" : "Сменить пароль и войти")
                }
            }
            .buttonStyle(PillButtonStyle(primary: true))
            .disabled(busy)
            .padding(.top, 4)
        }
    }

    // MARK: hints, as the site shows them while typing

    var loginHint: (String, Color?) {
        let v = login.trimmingCharacters(in: .whitespaces)
        if v.isEmpty { return ("3–32 символа: латиница, цифры, точка, дефис, подчёркивание", nil) }
        return AccountRules.loginOK(v) ? ("Логин подходит", Palette.ok)
            : ("Только латиница, цифры, точка, дефис и подчёркивание; 3–32 символа, первый — буква или цифра", Palette.bad)
    }

    var passwordHint: (String, Color?) {
        if password.count >= AccountRules.passwordMin { return ("Длина подходит", Palette.ok) }
        return password.isEmpty ? ("Не короче 10 символов", nil) : ("Не короче 10 символов — ещё \(AccountRules.passwordMin - password.count)", nil)
    }

    var repeatHint: (String, Color?)? {
        password2.isEmpty ? nil : password2 == password ? ("Пароли совпадают", Palette.ok) : ("Пароли не совпадают", Palette.bad)
    }

    // MARK: fields

    func label(_ text: String, aside: AnyView?) -> some View {
        HStack {
            Text(text).font(.subheadline.weight(.semibold))
            Spacer()
            if let aside { aside }
        }
    }

    func hintView(_ hint: (String, Color?)?) -> some View {
        Group {
            if let hint { Text(hint.0).font(.footnote).foregroundStyle(hint.1 ?? Palette.muted) }
        }
    }

    func field(_ title: String, text: Binding<String>, field: Field, content: UITextContentType?, hint: (String, Color?)? = nil,
               placeholder: String = "", caps: TextInputAutocapitalization = .never) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            label(title, aside: nil)
            TextField(placeholder, text: text)
                .textContentType(content)
                .textInputAutocapitalization(caps)
                .autocorrectionDisabled()
                .keyboardType(field == .login ? .asciiCapable : .default)
                .focused($focus, equals: field)
                .submitLabel(.next)
                .onSubmit(next)
                .padding(12)
                .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Palette.line))
            hintView(hint)
        }
    }

    func secure(_ title: String, text: Binding<String>, field: Field, content: UITextContentType, hint: (String, Color?)? = nil,
                aside: AnyView? = nil) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            label(title, aside: aside)
            RevealableSecureField(text: text, content: content, focus: $focus, field: field)
                .submitLabel(field == lastField ? .go : .next)
                .onSubmit(next)
            hintView(hint)
        }
    }

    var lastField: Field { mode == .login ? .password : mode == .register ? .invite : .password2 }

    func next() {
        let order: [Field] = mode == .login ? [.login, .password] : mode == .register ? [.login, .password, .password2, .invite]
            : [.login, .recovery, .password, .password2]
        if let f = focus, let i = order.firstIndex(of: f), i + 1 < order.count { focus = order[i + 1] } else { submit() }
    }

    func switchTo(_ m: Mode) {
        mode = m
        error = nil
        password = ""
        password2 = ""
    }

    // MARK: sending

    func submit() {
        guard !busy else { return }
        error = nil
        let l = AccountRules.normalized(login)
        if l.isEmpty { error = "Введи логин."; focus = .login; return }
        if mode != .login {
            if mode == .register, !AccountRules.loginOK(l) { error = loginHint.0; focus = .login; return }
            if password.count < AccountRules.passwordMin { error = "Пароль — не короче 10 символов."; focus = .password; return }
            if password != password2 { error = "Пароли не совпадают."; focus = .password2; return }
        } else if password.isEmpty { error = "Введи пароль."; focus = .password; return }
        if mode == .register, invite.trimmingCharacters(in: .whitespaces).isEmpty { error = "Нужен код приглашения."; focus = .invite; return }
        if mode == .recover, recovery.trimmingCharacters(in: .whitespaces).isEmpty { error = "Введи код восстановления."; focus = .recovery; return }
        busy = true
        focus = nil
        Task {
            defer { busy = false }
            do {
                switch mode {
                case .login: try await model.signIn(login: l, password: password)
                case .register: try await model.register(login: l, password: password, invite: invite.trimmingCharacters(in: .whitespaces))
                case .recover: try await model.recover(login: l, recovery: recovery.trimmingCharacters(in: .whitespaces), password: password)
                }
            } catch {
                self.error = String(describing: error)
            }
        }
    }
}

/// A password field with the «show password» eye, as on the site.
struct RevealableSecureField: View {
    @Binding var text: String
    var content: UITextContentType
    var focus: FocusState<AuthView.Field?>.Binding
    var field: AuthView.Field
    @State private var shown = false

    var body: some View {
        HStack {
            Group {
                if shown { TextField("", text: $text) } else { SecureField("", text: $text) }
            }
            .focused(focus, equals: field)
            .textContentType(content)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            Button { shown.toggle() } label: {
                Image(systemName: shown ? "eye.slash" : "eye").foregroundStyle(Palette.muted)
            }
            .accessibilityLabel(shown ? "Скрыть пароль" : "Показать пароль")
        }
        .padding(12)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Palette.line))
    }
}

/// The recovery code, shown once: copy, tick «saved», continue.
struct RecoveryCodeView: View {
    let code: String
    let done: () -> Void
    @State private var saved = false
    @State private var copied = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                ApolloMark(size: 44)
                Label("Готово", systemImage: "checkmark.circle.fill").foregroundStyle(Palette.ok).font(.headline)
                Text("Сохрани код восстановления").font(.largeTitle.weight(.bold))
                Text("Писем сайт не отправляет: если забудешь пароль, войти можно только с этим кодом. Он показывается **один раз** — запиши его или сохрани в менеджере паролей.")
                    .foregroundStyle(Palette.muted)
                HStack {
                    Text(code)
                        .font(.system(.title3, design: .monospaced).weight(.semibold))
                        .textSelection(.enabled)
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                    Spacer()
                    Button(copied ? "Скопировано" : "Скопировать") {
                        UIPasteboard.general.string = code
                        copied = true
                    }
                    .buttonStyle(.bordered)
                }
                .padding(14)
                .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14))
                Toggle("Я сохранил код восстановления", isOn: $saved)
                Button("Продолжить", action: done)
                    .buttonStyle(PillButtonStyle(primary: true))
                    .disabled(!saved)
            }
            .padding(20)
        }
        .background(Palette.bg)
        .interactiveDismissDisabled()
    }
}

#if DEBUG
/// Debug builds only: the address of a local server for development (ios/README.md). Empty — the real API.
struct DevServerField: View {
    @AppStorage("apollo.devAPI") private var address = ""
    var body: some View {
        DisclosureGroup("Для разработки") {
            VStack(alignment: .leading, spacing: 6) {
                Text("Адрес локального сервера, например http://127.0.0.1:8000. Пусто — настоящий сервер.")
                    .font(.caption).foregroundStyle(Palette.muted)
                TextField("Адрес сервера", text: $address)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .font(.footnote)
                    .padding(10)
                    .background(Palette.surface, in: RoundedRectangle(cornerRadius: 10))
                Text(verbatim: "Сейчас: \(AppModel.apiURL.absoluteString). Меняется после перезапуска приложения.")
                    .font(.caption2).foregroundStyle(Palette.muted)
            }
            .padding(.top, 6)
        }
        .font(.footnote)
        .tint(Palette.muted)
        .padding(.top, 12)
    }
}
#endif
