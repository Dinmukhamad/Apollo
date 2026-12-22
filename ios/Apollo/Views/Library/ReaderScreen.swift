import ApolloCore
import PDFKit
import SwiftUI

/// The reader (openReader of library.js): the book full screen, pages by a swipe or a tap at the edge, the bars by a tap
/// in the middle; contents, bookmarks, the type. The place is saved as the site saves it.
struct ReaderScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let item: LibItem
    @State private var file: URL?
    @State private var problem: String?
    @State private var bars = true
    @State private var text: TextReader?
    @State private var pdf: PDFDocument?
    @State private var pdfPage = 0
    @State private var panel: Panel?
    @State private var slider: Double?
    @State private var savedAt = Date.distantPast

    enum Panel: String, Identifiable { case toc, marks, font; var id: String { rawValue } }

    var lib: LibraryModel { model.library }
    var current: LibItem { lib.item(item.id) ?? item }

    var body: some View {
        ZStack {
            Palette.surface.ignoresSafeArea()
            if let problem {
                VStack(spacing: 14) {
                    Image(systemName: "exclamationmark.triangle").font(.largeTitle).foregroundStyle(Palette.bad)
                    Text(problem).multilineTextAlignment(.center)
                    Button("Попробовать ещё раз") { self.problem = nil; Task { await open() } }.buttonStyle(PillButtonStyle(primary: true)).frame(maxWidth: 260)
                }
                .padding(24)
            } else if let pdf {
                PDFReaderView(document: pdf, startPage: pdfPage, page: $pdfPage) { withAnimation { bars.toggle() } }
                    .ignoresSafeArea(edges: .bottom)
                    .onChange(of: pdfPage) { savePDF() }
            } else if let text {
                TextReaderView(reader: text)
                    .padding(.top, 44).padding(.bottom, 30)
                if !text.ready && text.error == nil { ProgressView() }
                if let e = text.error { Text(e).padding(24).multilineTextAlignment(.center) }
            } else {
                VStack(spacing: 10) {
                    ProgressView()
                    Text(lib.downloading[item.files.first?.id ?? -1] != nil ? "Скачиваю книгу на телефон…" : "Открываю…").font(.subheadline).foregroundStyle(Palette.muted)
                }
            }
        }
        .overlay(alignment: .top) { if bars { topBar } }
        .overlay(alignment: .bottom) { if bars { bottomBar } else { footer } }
        .statusBarHidden(!bars)
        .task { await open() }
        .onDisappear { close() }
        .sheet(item: $panel) { p in
            NavigationStack {
                Group {
                    switch p {
                    case .toc: tocList
                    case .marks: marksList
                    case .font: fontPanel
                    }
                }
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Готово") { panel = nil } } }
            }
            .presentationDetents(p == .font ? [.height(260)] : [.medium, .large])
        }
    }

    // MARK: bars

    var topBar: some View {
        HStack(spacing: 6) {
            Button { dismiss() } label: { Image(systemName: "xmark").frame(width: 40, height: 40) }.accessibilityLabel("Закрыть")
            VStack(spacing: 0) {
                Text(item.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                if !item.author.isEmpty { Text(item.author).font(.caption2).foregroundStyle(Palette.muted).lineLimit(1) }
            }
            .frame(maxWidth: .infinity)
            if text != nil || pdf != nil {
                Button { panel = .toc } label: { Image(systemName: "list.bullet").frame(width: 36, height: 40) }.accessibilityLabel("Оглавление")
                Button { addMark() } label: { Image(systemName: "bookmark").frame(width: 36, height: 40) }.accessibilityLabel("Закладка здесь")
                if text != nil { Button { panel = .font } label: { Image(systemName: "textformat.size").frame(width: 36, height: 40) }.accessibilityLabel("Шрифт") }
            }
        }
        .padding(.horizontal, 8)
        .background(.regularMaterial)
    }

    var bottomBar: some View {
        VStack(spacing: 6) {
            if text != nil || pdf != nil {
                Slider(value: Binding(get: { slider ?? fraction }, set: { slider = $0 }), in: 0...1, onEditingChanged: { editing in
                    if !editing, let v = slider {
                        if let text { text.to(v) } else if let pdf { pdfPage = min(pdf.pageCount - 1, Int(v * Double(pdf.pageCount))) }
                        slider = nil
                    }
                })
                Text(whereLine).font(.caption).foregroundStyle(Palette.muted).lineLimit(1)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(.regularMaterial)
    }

    var footer: some View {
        Text(text != nil ? "\(Int((fraction * 100).rounded(.down)))%" : pdf != nil ? "\(pdfPage + 1) / \(pdf!.pageCount)" : "")
            .font(.caption2.monospacedDigit()).foregroundStyle(Palette.muted).padding(.bottom, 6)
    }

    var fraction: Double {
        if let p = text?.pos { return p.frac }
        if let pdf, pdf.pageCount > 0 { return pdfPage + 1 >= pdf.pageCount ? 1 : Double(pdfPage) / Double(pdf.pageCount) }
        return 0
    }

    /// T.where(): the chapter and the page in it, or the page of a PDF
    var whereLine: String {
        if let p = text?.pos { return "\(p.title)\(p.count > 1 ? " · глава \(p.s + 1) из \(p.count)" : "") · стр. \(p.p + 1) из \(p.n)" }
        if let pdf { return "Страница \(pdfPage + 1) из \(pdf.pageCount)" }
        return ""
    }

    // MARK: open, save, close

    func open() async {
        guard let f = item.files.first else { problem = "В книге нет файла."; return }
        lib.openIds.insert(item.id)
        do {
            let url = try await lib.fileURL(f)
            file = url
            let st = current.state
            if item.format == "pdf" {
                guard let doc = PDFDocument(url: url) else { problem = "PDF не открылся: файл повреждён."; return }
                pdfPage = max(0, min(doc.pageCount - 1, (JS.truthy(st["page"]) ? EnglishCourse.int(st["page"]) : 1) - 1))
                pdf = doc
                if !JS.truthy(st["at"]) { lib.setState(item.id, ["pct": .number(0)], soon: 8) }
            } else {
                let r = TextReader(file: url)
                r.onTap = { withAnimation { bars.toggle() } }
                r.onMove = { _ in saveText(force: false) }
                r.onLink = { UIApplication.shared.open($0) }
                text = r
                let ch = st["ch"].flatMap { $0.isNull ? nil : EnglishCourse.int($0) }
                r.open(kind: item.format, ch: ch, f: JS.truthy(st["f"]) ? JS.number(st["f"]) : 0, fontSize: lib.fontSize, fontFamily: lib.fontFamily)
                if !JS.truthy(st["at"]) { lib.setState(item.id, ["pct": .number(0)], soon: 8) }
            }
        } catch {
            problem = String(describing: error)
        }
    }

    /// T.save() of the text reader: {ch, f, chs, pct, done}
    func saveText(force: Bool) {
        guard let p = text?.pos else { return }
        guard force || Date().timeIntervalSince(savedAt) > 1 else { return }
        savedAt = Date()
        lib.setState(item.id, ["ch": .number(Double(p.s)), "f": .number(p.f), "chs": .number(Double(p.count)), "pct": .number(p.frac),
                               "done": .bool(p.frac >= 0.999 || (current.done && p.frac > 0.98))], soon: 5)
    }

    /// T.save() of a PDF: {page, pages, pct, done}
    func savePDF() {
        guard let pdf else { return }
        let n = pdf.pageCount, f = fraction
        lib.setState(item.id, ["page": .number(Double(pdfPage + 1)), "pages": .number(Double(n)), "pct": .number(f),
                               "done": .bool(f >= 0.999 || (current.done && pdfPage + 1 >= n))], soon: 5)
    }

    func close() {
        if text != nil { saveText(force: true) } else if pdf != nil { savePDF() }
        lib.openIds.remove(item.id)
        Task { await lib.flush() }
    }

    // MARK: contents, bookmarks, type

    @ViewBuilder
    var tocList: some View {
        List {
            if let text {
                if text.toc.isEmpty { Text("В книге нет оглавления.").foregroundStyle(Palette.muted) }
                ForEach(text.toc) { x in
                    Button {
                        text.go(x.ch, anchor: x.anchor); panel = nil
                    } label: {
                        Text(x.title).padding(.leading, CGFloat(x.depth) * 14)
                            .fontWeight(text.pos?.s == x.ch ? .semibold : .regular)
                    }
                    .tint(Palette.ink)
                }
            } else if let pdf {
                let toc = pdf.flatOutline()
                if toc.isEmpty { Text("В PDF нет оглавления.").foregroundStyle(Palette.muted) }
                ForEach(Array(toc.enumerated()), id: \.offset) { _, x in
                    Button { pdfPage = x.page; panel = nil } label: {
                        HStack { Text(x.title).padding(.leading, CGFloat(x.depth) * 14); Spacer(); Text("\(x.page + 1)").foregroundStyle(Palette.muted) }
                    }
                    .tint(Palette.ink)
                }
            }
        }
        .navigationTitle("Оглавление")
    }

    var marksList: some View {
        List {
            let marks = current.marks
            if marks.isEmpty { Text("Закладок пока нет: нажми на значок закладки вверху.").foregroundStyle(Palette.muted) }
            ForEach(Array(marks.enumerated()), id: \.offset) { i, m in
                Button {
                    if let text { text.go(EnglishCourse.int(m["ch"]), f: JS.number(m["f"]).isFinite ? JS.number(m["f"]) : 0) }
                    else { pdfPage = max(0, EnglishCourse.int(m["page"]) - 1) }
                    panel = nil
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(JS.text(m["label"])).lineLimit(2)
                        Text(JS.text(m["where"])).font(.caption).foregroundStyle(Palette.muted)
                    }
                }
                .tint(Palette.ink)
                .swipeActions { Button("Удалить", role: .destructive) { dropMark(i) } }
            }
        }
        .navigationTitle("Закладки")
    }

    var fontPanel: some View {
        VStack(spacing: 18) {
            HStack(spacing: 24) {
                Button { lib.setFont(size: lib.fontSize - 1); text?.font(lib.fontSize, lib.fontFamily) } label: { Image(systemName: "textformat.size.smaller").font(.title2) }
                    .accessibilityLabel("Мельче")
                Text("\(lib.fontSize)").font(.title2.monospacedDigit().weight(.semibold)).frame(width: 50)
                Button { lib.setFont(size: lib.fontSize + 1); text?.font(lib.fontSize, lib.fontFamily) } label: { Image(systemName: "textformat.size.larger").font(.title2) }
                    .accessibilityLabel("Крупнее")
            }
            Picker("Вид шрифта", selection: Binding(get: { lib.fontFamily }, set: { lib.setFont(family: $0); text?.font(lib.fontSize, $0) })) {
                Text("С засечками").tag("serif")
                Text("Без засечек").tag("sans")
            }
            .pickerStyle(.segmented)
            Text("Шрифт — настройка аккаунта: на сайте он тот же.").font(.caption).foregroundStyle(Palette.muted)
        }
        .padding(20)
        .navigationTitle("Шрифт")
    }

    /// T.mark(): a bookmark at the first line of the page, or at the page of a PDF
    func addMark() {
        var m: [String: JSONValue]
        if let p = text?.pos {
            m = ["ch": .number(Double(p.s)), "f": .number(p.fm), "label": .string(String((p.label.isEmpty ? p.title : p.label).prefix(90))),
                 "where": .string("\(p.title) · \(Int((p.frac * 100).rounded(.down)))%")]
        } else if pdf != nil {
            m = ["page": .number(Double(pdfPage + 1)), "label": .string("Страница \(pdfPage + 1)"), "where": .string("\(Int((fraction * 100).rounded(.down)))%")]
        } else { return }
        m["at"] = .number(AppModel.nowMS())
        var marks = current.marks
        marks.insert(.object(m), at: 0)
        if marks.count > 200 { marks = Array(marks.prefix(200)) }
        lib.setState(item.id, ["marks": .array(marks)], soon: 1.5)
        model.showToast("Закладка добавлена.")
    }

    func dropMark(_ i: Int) {
        var marks = current.marks
        guard i < marks.count else { return }
        marks.remove(at: i)
        lib.setState(item.id, ["marks": .array(marks)], soon: 1.5)
    }
}
