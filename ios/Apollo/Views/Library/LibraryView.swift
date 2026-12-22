import ApolloCore
import SwiftUI
import UniformTypeIdentifiers

/// «Библиотека» (the books page of the site): own books and audiobooks, opened where they were left.
struct LibraryView: View {
    @Environment(AppModel.self) private var model
    @State private var kind = "all"
    @State private var course = "all"
    @State private var query = ""
    @State private var adding = false
    @State private var actions: LibItem?
    @State private var reading: LibItem?
    @State private var opening: Int?

    var lib: LibraryModel { model.library }

    var shown: [LibItem] {
        let q = query.jsTrimmed.lowercased()
        return lib.list.items.filter { it in
            (kind == "all" || it.kind == kind)
                && (course == "all" || (course == "none" ? it.course == nil : it.course == course))
                && (q.isEmpty || "\(it.title) \(it.author)".lowercased().contains(q))
        }
        .sorted { $0.lastOpened > $1.lastOpened }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Свои книги и аудиокниги. Открывай с того места, где остановился.").foregroundStyle(Palette.muted)
                    Picker("Что показать", selection: $kind) {
                        Text("Все \(count("all"))").tag("all")
                        Text("Книги \(count("book"))").tag("book")
                        Text("Аудиокниги \(count("audio"))").tag("audio")
                    }
                    .pickerStyle(.segmented)
                    HStack {
                        Image(systemName: "magnifyingglass").foregroundStyle(Palette.muted)
                        TextField("Название или автор", text: $query).autocorrectionDisabled()
                        Menu {
                            Picker("Курс", selection: $course) {
                                Text("Все курсы").tag("all")
                                Text("Python Backend").tag("python")
                                Text("English").tag("english")
                                Text("Без курса").tag("none")
                            }
                        } label: {
                            Label(course == "all" ? "Курсы" : course == "none" ? "Без курса" : Library.courses[course] ?? course, systemImage: "line.3.horizontal.decrease.circle")
                                .font(.subheadline)
                        }
                    }
                    .padding(10)
                    .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12))
                    content
                }
                .padding(16)
                .padding(.bottom, lib.player.item != nil ? 70 : 0)
            }
            .background(Palette.bg)
            .navigationTitle("Библиотека")
            .refreshable { await lib.load() }
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { adding = true } label: { Label("Добавить", systemImage: "plus") }
                }
            }
            .sheet(isPresented: $adding) { AddBookSheet() }
            .sheet(item: $actions) { it in BookActionsSheet(item: it) }
            .fullScreenCover(item: $reading) { it in ReaderScreen(item: it) }
            .task { await lib.load() }
            .onAppear {
                model.place = .other
                #if DEBUG
                openDemo()
                #endif
            }
        }
    }

    func count(_ k: String) -> String {
        guard lib.ready else { return "" }
        return "\(lib.list.items.filter { k == "all" || $0.kind == k }.count)"
    }

    @ViewBuilder
    var content: some View {
        if !lib.ready {
            if let e = lib.error {
                Note(tint: Palette.bad) { Text(e) }
                Button("Ещё раз") { Task { await lib.load() } }.buttonStyle(PillButtonStyle())
            } else {
                ProgressView("Открываю список…").frame(maxWidth: .infinity).padding(.top, 30)
            }
        } else if lib.list.items.isEmpty {
            Button { adding = true } label: {
                VStack(spacing: 10) {
                    Image(systemName: "plus.circle").font(.largeTitle)
                    Text("Добавь первую книгу или аудиокнигу").font(.headline)
                    Text("Книги — PDF, EPUB, FB2, TXT. Аудиокниги — MP3, M4A, M4B, AAC, OGG, OPUS, WAV, FLAC: один файл или все главы сразу.")
                        .font(.caption).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(24)
                .background(Palette.surface, in: RoundedRectangle(cornerRadius: 18))
            }
            .buttonStyle(.plain)
        } else {
            let list = shown
            if list.isEmpty {
                HStack { Text("Ничего не нашлось.").foregroundStyle(Palette.muted); Button("Показать всё") { kind = "all"; course = "all"; query = "" } }
            }
            ForEach(list) { it in
                BookTile(item: it, opening: opening == it.id, open: { open(it) }, more: { actions = it })
            }
            if lib.list.quota > 0 {
                VStack(alignment: .leading, spacing: 4) {
                    Meter(value: Double(lib.list.used) / Double(lib.list.quota), tint: lib.list.used * 10 > lib.list.quota * 9 ? Palette.bad : Palette.accent)
                    Text("Занято \(Library.sizeText(lib.list.used)) из \(Library.sizeText(lib.list.quota))").font(.caption).foregroundStyle(Palette.muted)
                }
            }
        }
    }

    func open(_ it: LibItem) {
        guard it.complete else { return }
        if it.isAudio { lib.player.open(it); return }
        reading = it
    }

    #if DEBUG
    func openDemo() {
        let args = ProcessInfo.processInfo.arguments
        guard let k = args.firstIndex(of: "-ApolloDemoLibrary"), k + 1 < args.count, reading == nil else { return }
        let what = args[k + 1]
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
            switch what {
            case "player": if let it = lib.list.items.first(where: \.isAudio) { lib.player.open(it); lib.player.showFull = true }
            case "reader": reading = lib.list.items.first { $0.format == "txt" }
            case "add": adding = true
            default: break
            }
        }
    }
    #endif
}

/// A book or audiobook of the list (tileHtml): the cover, the title, what it is, how far it was read.
struct BookTile: View {
    @Environment(AppModel.self) private var model
    let item: LibItem
    var opening = false
    let open: () -> Void
    let more: () -> Void

    var body: some View {
        let lib = model.library
        HStack(alignment: .top, spacing: 14) {
            Button(action: open) { BookCover(item: item) }.buttonStyle(.plain).disabled(!item.complete)
                .accessibilityLabel("\(item.isAudio ? "Слушать" : "Читать") «\(item.title)»")
            VStack(alignment: .leading, spacing: 4) {
                Text(item.title).font(.headline).lineLimit(3)
                if !item.author.isEmpty { Text(item.author).font(.subheadline).foregroundStyle(Palette.muted).lineLimit(2) }
                Text(Library.metaText(item)).font(.caption).foregroundStyle(Palette.muted)
                status(lib)
            }
            Spacer(minLength: 0)
            Button(action: more) { Image(systemName: "ellipsis").frame(width: 32, height: 32) }
                .buttonStyle(.plain)
                .accessibilityLabel("Книга «\(item.title)»: изменить, скачать, удалить")
        }
        .padding(14)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .contentShape(Rectangle())
        .onTapGesture { open() }
    }

    @ViewBuilder
    func status(_ lib: LibraryModel) -> some View {
        if let up = lib.uploads[item.id], up.error == nil, !up.stopped {
            let p = up.total > 0 ? Double(up.sent) / Double(up.total) : 0
            Meter(value: p)
            HStack {
                Text("Загрузка \(Int(p * 100))% · \(Library.sizeText(up.sent)) из \(Library.sizeText(up.total))").font(.caption)
                Spacer()
                Button("Отменить") { lib.cancelUpload(item.id) }.font(.caption.weight(.semibold))
            }
        } else if !item.complete {
            let got = item.files.reduce(0) { $0 + min($1.size, $1.received * lib.list.chunk) }
            Text("\(lib.uploads[item.id]?.error ?? "Загрузка прервалась") · \(item.size > 0 ? got * 100 / item.size : 0)%").font(.caption).foregroundStyle(Palette.bad)
            if lib.canResume(item) {
                Button { Task { await lib.upload(item.id) } } label: { Label("Догрузить", systemImage: "arrow.up.circle") }.font(.caption.weight(.semibold))
            } else {
                Text("Догрузить можно с устройства, откуда книга добавлялась, или удали её и добавь заново.").font(.caption2).foregroundStyle(Palette.muted)
            }
        } else {
            let p = Library.progress(item), done = item.done || p >= 0.999
            if lib.player.item?.id == item.id {
                Label(lib.player.playing ? "Играет" : "На паузе", systemImage: lib.player.playing ? "speaker.wave.2.fill" : "pause.fill").font(.caption.weight(.semibold)).foregroundStyle(Palette.now)
            }
            if p == 0 && !done {
                Text("Не начата").font(.caption).foregroundStyle(Palette.muted)
            } else {
                Meter(value: p)
                Group {
                    if done { Label(item.isAudio ? "Прослушана" : "Прочитана", systemImage: "checkmark").foregroundStyle(Palette.ok) }
                    else {
                        let w = Library.whereText(item)
                        Text("\(item.isAudio ? "Прослушано" : "Прочитано") \(Int((p * 100).rounded(.down)))%\(w.isEmpty ? "" : " · " + w)").foregroundStyle(Palette.muted)
                    }
                }
                .font(.caption)
            }
            HStack(spacing: 6) {
                if let c = item.course { Chip(text: Library.courses[c] ?? c) }
                if item.isAudio && lib.offline(item) { Label("без интернета", systemImage: "arrow.down.circle").font(.caption2.weight(.medium)).padding(.horizontal, 8).padding(.vertical, 4).background(Palette.fill, in: Capsule()) }
                if let d = lib.downloading[item.files.first?.id ?? -1] { ProgressView(value: d).frame(width: 60) }
            }
        }
    }
}

/// the cover of the site (coverHtml): a colour from the title, the kind and the format
struct BookCover: View {
    let item: LibItem
    var big = false
    var body: some View {
        let h = Double(Library.hue(item.title + item.author)) / 360
        let w: CGFloat = big ? 150 : (item.isAudio ? 84 : 78), ht: CGFloat = big ? (item.isAudio ? 150 : 210) : (item.isAudio ? 84 : 110)
        ZStack(alignment: .topLeading) {
            LinearGradient(colors: [Color(hue: h, saturation: 0.55, brightness: 0.62), Color(hue: (h + 0.08).truncatingRemainder(dividingBy: 1), saturation: 0.65, brightness: 0.38)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
            VStack(alignment: .leading) {
                Image(systemName: item.isAudio ? "headphones" : "book.closed").font(big ? .title : .body)
                Spacer()
                Text(item.title).font(.system(size: big ? 16 : 10, weight: .semibold)).lineLimit(big ? 5 : 4).multilineTextAlignment(.leading)
            }
            .padding(big ? 14 : 8)
            Text(Library.fmtOf(item)).font(.system(size: big ? 11 : 8, weight: .bold, design: .monospaced))
                .padding(.horizontal, 4).padding(.vertical, 2)
                .background(.black.opacity(0.28), in: RoundedRectangle(cornerRadius: 4))
                .frame(maxWidth: .infinity, alignment: .topTrailing).padding(6)
        }
        .foregroundStyle(.white)
        .frame(width: w, height: ht)
        .clipShape(UnevenRoundedRectangle(topLeadingRadius: 6, bottomLeadingRadius: 6, bottomTrailingRadius: 12, topTrailingRadius: 12, style: .continuous))
        .shadow(color: .black.opacity(0.15), radius: 4, y: 2)
        .accessibilityHidden(true)
    }
}

// MARK: - adding

extension UTType {
    static let fb2 = UTType(filenameExtension: "fb2") ?? .xml
    static let epubBook = UTType(filenameExtension: "epub") ?? .epub
}

/// «Добавить книгу или аудиокнигу» (openAdd): the files, then the title, the author and the course
struct AddBookSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var picking = false
    @State private var reading = false
    @State private var busy = false
    @State private var kind = ""
    @State private var files: [LibraryModel.Picked] = []
    @State private var title = ""
    @State private var author = ""
    @State private var course = ""
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Button { picking = true } label: {
                        Label(files.isEmpty ? "Выбрать файлы" : "Выбрать другие файлы", systemImage: "square.and.arrow.down")
                    }
                    Text("Книга — один файл PDF, EPUB, FB2 или TXT. Аудиокнига — один или несколько аудиофайлов (MP3, M4A, M4B, AAC, OGG, OPUS, WAV, FLAC): главы встанут по порядку имён.")
                        .font(.caption).foregroundStyle(Palette.muted)
                }
                if reading { Section { HStack { ProgressView(); Text("Читаю файлы…") } } }
                if !files.isEmpty {
                    Section(kind == "audio" ? "Аудиокнига · \(files.count) \(Library.plural(files.count, "файл", "файла", "файлов"))" : "Книга \(Library.fmt[files[0].mime] ?? "")") {
                        ForEach(files) { f in
                            HStack {
                                Text(f.name).lineLimit(1)
                                Spacer()
                                Text((f.seconds > 0 ? Library.clock(f.seconds) + " · " : "") + Library.sizeText(f.size)).font(.caption).foregroundStyle(Palette.muted)
                            }
                        }
                        let total = files.reduce(0) { $0 + $1.size }, lib = model.library.list
                        Text("Всего \(Library.sizeText(total))" + (lib.quota > 0 ? " · свободно \(Library.sizeText(max(0, lib.quota - lib.used))) из \(Library.sizeText(lib.quota))" : ""))
                            .font(.caption).foregroundStyle(Palette.muted)
                    }
                    Section {
                        TextField("Название", text: $title)
                        TextField("Автор", text: $author)
                        Picker("Курс", selection: $course) {
                            Text("Без курса").tag("")
                            Text("Python Backend").tag("python")
                            Text("English").tag("english")
                        }
                    }
                }
                if let problem { Section { Text(problem).foregroundStyle(Palette.bad) } }
            }
            .navigationTitle("Добавить")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Добавляю…" : "Добавить") { create() }.disabled(files.isEmpty || busy || reading)
                }
            }
            .fileImporter(isPresented: $picking, allowedContentTypes: [.pdf, .epubBook, .fb2, .plainText, .audio, .mp3, .mpeg4Audio], allowsMultipleSelection: true) { r in
                guard case .success(let urls) = r, !urls.isEmpty else { return }
                Task { await take(urls) }
            }
        }
    }

    func take(_ urls: [URL]) async {
        reading = true; problem = nil
        let r = await model.library.take(urls)
        reading = false
        if let e = r.error { problem = e; files = []; return }
        kind = r.kind; files = r.files; title = r.title; author = r.author
        if course.isEmpty, model.place == .english { course = "english" }
    }

    func create() {
        let t = title.jsTrimmed
        guard !t.isEmpty else { problem = "Нужно название."; return }
        busy = true; problem = nil
        Task {
            let e = await model.library.create(kind: kind, title: t, author: author.jsTrimmed, course: course.isEmpty ? nil : course, files: files)
            busy = false
            if let e { problem = e } else { dismiss() }
        }
    }
}

/// what can be done with a book (the «…» menu of the site): change, keep a copy for no network, remove
struct BookActionsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let item: LibItem
    @State private var title = ""
    @State private var author = ""
    @State private var course = ""
    @State private var problem: String?
    @State private var askDelete = false
    @State private var busy = false

    var body: some View {
        let lib = model.library
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 14) {
                        BookCover(item: item)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(item.title).font(.headline)
                            Text(Library.metaText(item)).font(.caption).foregroundStyle(Palette.muted)
                        }
                    }
                }
                Section("Книга") {
                    TextField("Название", text: $title)
                    TextField("Автор", text: $author)
                    Picker("Курс", selection: $course) {
                        Text("Без курса").tag("")
                        Text("Python Backend").tag("python")
                        Text("English").tag("english")
                    }
                    Button(busy ? "Сохраняю…" : "Сохранить") {
                        busy = true
                        Task {
                            problem = await lib.edit(item.id, title: title.jsTrimmed, author: author.jsTrimmed, course: course)
                            busy = false
                            if problem == nil { dismiss() }
                        }
                    }
                    .disabled(title.jsTrimmed.isEmpty || busy)
                }
                if item.complete {
                    Section("Без интернета") {
                        if item.isAudio {
                            if lib.offline(item) {
                                Label("Все главы на телефоне", systemImage: "checkmark.circle").foregroundStyle(Palette.ok)
                                Button("Убрать копию с телефона", role: .destructive) { lib.dropCopies(item) }
                            } else if let d = lib.downloading[item.files.first?.id ?? -1] {
                                ProgressView(value: d) { Text("Скачиваю главы…") }
                            } else {
                                Button { Task { problem = await lib.downloadAll(item) } } label: { Label("Скачать для прослушивания без интернета", systemImage: "arrow.down.circle") }
                                Text("Займёт \(Library.sizeText(item.size)) на телефоне.").font(.caption).foregroundStyle(Palette.muted)
                            }
                        } else {
                            Text(lib.offline(item) ? "Книга сохранена на телефоне и открывается без интернета." : "Книга сохранится на телефоне, когда ты её откроешь.")
                                .font(.subheadline)
                            if lib.offline(item) { Button("Убрать копию с телефона", role: .destructive) { lib.dropCopies(item) } }
                        }
                    }
                }
                Section {
                    Button("Удалить из библиотеки", role: .destructive) { askDelete = true }
                }
                if let problem { Section { Text(problem).foregroundStyle(Palette.bad) } }
            }
            .navigationTitle("Книга")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Готово") { dismiss() } } }
            .confirmationDialog("Удалить «\(item.title)» из библиотеки? Файлы удалятся из базы и с телефона, место чтения и закладки — тоже.", isPresented: $askDelete, titleVisibility: .visible) {
                Button("Удалить", role: .destructive) {
                    Task {
                        problem = await lib.delete(item.id)
                        if problem == nil { dismiss() }
                    }
                }
                Button("Оставить", role: .cancel) {}
            }
            .onAppear { title = item.title; author = item.author; course = item.course ?? "" }
        }
    }
}
