import ApolloCore
import SwiftUI
import UIKit

// The text of the lessons drawn with the app's own views: paragraphs, lists, tables, pictures, folded parts and code.

/// Colours of the code, as the site's .tc .ts .tk .tn .tb
enum CodeColors {
    static let comment = Palette.muted
    static let string = Palette.ok
    static let keyword = Palette.dynamic(0x7A3EC8, 0xBF8BFF)
    static let number = Palette.dynamic(0x0057B8, 0x64B5FF)
    static let builtin = Palette.dynamic(0xA05A00, 0xFFB340)

    static func color(_ k: Highlight.Kind) -> Color {
        switch k {
        case .comment: return comment
        case .string: return string
        case .keyword: return keyword
        case .number: return number
        case .builtin: return builtin
        }
    }

    /// Python code with the site's colours
    static func highlighted(_ src: String) -> AttributedString {
        var out = AttributedString()
        var last = 0
        let u = src.utf16
        func piece(_ a: Int, _ b: Int) -> String {
            let s = String.Index(utf16Offset: a, in: src), e = String.Index(utf16Offset: b, in: src)
            return String(src[s..<e])
        }
        for t in Highlight.tokens(src) where t.range.location >= last && t.range.location + t.range.length <= u.count {
            if t.range.location > last { out += AttributedString(piece(last, t.range.location)) }
            var a = AttributedString(piece(t.range.location, t.range.location + t.range.length))
            a.foregroundColor = color(t.kind)
            if t.kind == .keyword { a.font = Font.system(.callout, design: .monospaced).weight(.semibold) }
            if t.kind == .comment { a.font = Font.system(.callout, design: .monospaced).italic() }
            out += a
            last = t.range.location + t.range.length
        }
        if last < u.count { out += AttributedString(piece(last, u.count)) }
        return out
    }
}

extension Inline {
    /// The style goes as intents, so a run keeps the size of the text around it (a heading stays a heading).
    var attributed: AttributedString {
        var a = AttributedString(text)
        var intent: InlinePresentationIntent = []
        if bold { intent.insert(.stronglyEmphasized) }
        if italic { intent.insert(.emphasized) }
        if code { intent.insert(.code); a.backgroundColor = Palette.fill }
        if strike { intent.insert(.strikethrough) }
        if !intent.isEmpty { a.inlinePresentationIntent = intent }
        if sub || sup { a.font = Font.caption }
        if let link, let url = URL(string: link) { a.link = url }
        return a
    }
}

func attributed(_ runs: [Inline]) -> AttributedString {
    runs.reduce(into: AttributedString()) { $0 += $1.attributed }
}

/// text with `code` and **bold**, as md() of the site
struct MDText: View {
    let text: String
    var font: Font = .body
    var body: some View {
        Text(attributed(RichText.markdown(text))).font(font).fixedSize(horizontal: false, vertical: true)
    }
}

/// A code example: monospaced, coloured, scrolls sideways; with its output when the material gives one.
struct CodeBlock: View {
    let code: String
    var out: String? = nil
    var err: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                Text(CodeColors.highlighted(code))
                    .font(.system(.callout, design: .monospaced))
                    .textSelection(.enabled)
                    .padding(12)
            }
            if let out, !out.isEmpty { output("вывод", out, Palette.ink) }
            if let err, !err.isEmpty { output("ошибка", err, Palette.bad) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Palette.line.opacity(0.7), lineWidth: 0.5))
    }

    func output(_ label: String, _ text: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Divider()
            Text(label).font(.caption2.weight(.semibold)).foregroundStyle(Palette.muted).padding(.horizontal, 12)
            ScrollView(.horizontal, showsIndicators: false) {
                Text(text).font(.system(.callout, design: .monospaced)).foregroundStyle(color).padding(.horizontal, 12).padding(.bottom, 10)
            }
        }
    }
}

/// The parts of a lesson text.
struct RichBlocksView: View {
    let blocks: [RichBlock]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in RichBlockView(block: b) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct RichBlockView: View {
    let block: RichBlock

    var body: some View {
        switch block {
        case .heading(let level, let runs):
            Text(attributed(runs)).font(level <= 3 ? Font.title3.weight(.bold) : Font.headline).fixedSize(horizontal: false, vertical: true)
        case .paragraph(let runs):
            Text(attributed(runs)).fixedSize(horizontal: false, vertical: true)
        case .code(let src):
            CodeBlock(code: src)
        case .list(let ordered, let items):
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(items.enumerated()), id: \.offset) { k, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(ordered ? "\(k + 1)." : "•").foregroundStyle(Palette.muted).monospacedDigit()
                        RichBlocksView(blocks: item)
                    }
                }
            }
        case .table(let header, let rows):
            ScrollView(.horizontal, showsIndicators: true) {
                Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
                    ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
                        GridRow {
                            ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                                RichBlocksView(blocks: cell)
                                    .font(header && r == 0 ? Font.subheadline.weight(.semibold) : Font.subheadline)
                                    .frame(minWidth: 80, alignment: .leading)
                                    .padding(8)
                                    .background(header && r == 0 ? Palette.fill : Color.clear)
                                    .overlay(Rectangle().stroke(Palette.line, lineWidth: 0.5))
                            }
                        }
                    }
                }
            }
        case .image(let src, let alt):
            AsyncImage(url: URL(string: src)) { phase in
                switch phase {
                case .success(let img): img.resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: 420)
                case .failure: Label(alt.isEmpty ? "Картинка не загрузилась" : alt, systemImage: "photo").font(.caption).foregroundStyle(Palette.muted)
                default: ProgressView().frame(maxWidth: .infinity, minHeight: 80)
                }
            }
            .accessibilityLabel(alt.isEmpty ? "Картинка" : alt)
        case .details(let summary, let inner):
            DisclosureGroup {
                RichBlocksView(blocks: inner).padding(.top, 8)
            } label: {
                Text(attributed(summary)).font(.body.weight(.semibold))
            }
            .padding(12)
            .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        case .quote(let inner):
            HStack(spacing: 10) {
                Rectangle().fill(Palette.line).frame(width: 3)
                RichBlocksView(blocks: inner)
            }
        case .rule:
            Divider()
        }
    }
}

/// A note in the site's style (.note): a grey or coloured panel with text.
struct Note<Content: View>: View {
    var tint: Color = Palette.fill
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 6) { content }
            .font(.subheadline)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(tint.opacity(tint == Palette.fill ? 1 : 0.14), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// Chips that wrap onto new lines.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0 && x + s.width > width { y += line + spacing; x = 0; line = 0 }
            x += s.width + spacing
            line = max(line, s.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: min(widest, width), height: y + line)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, line: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > bounds.minX && x + s.width > bounds.maxX { y += line + spacing; x = bounds.minX; line = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
            x += s.width + spacing
            line = max(line, s.height)
        }
    }
}

struct Chip: View {
    let text: String
    var code = false
    var body: some View {
        Text(text)
            .font(code ? .system(.caption, design: .monospaced) : .caption.weight(.medium))
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(Palette.fill, in: Capsule())
    }
}

/// A code editor for tasks: monospaced, coloured, no autocorrection; Enter keeps the indent (and adds one after «:»);
/// a row above the keyboard with brackets, the colon, quotes and the indent.
struct CodeEditor: UIViewRepresentable {
    @Binding var text: String
    var placeholder = ""

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let v = UITextView()
        v.delegate = context.coordinator
        v.font = Coordinator.font
        v.adjustsFontForContentSizeCategory = true
        v.autocorrectionType = .no
        v.autocapitalizationType = .none
        v.smartQuotesType = .no
        v.smartDashesType = .no
        v.smartInsertDeleteType = .no
        v.spellCheckingType = .no
        v.keyboardType = .asciiCapable
        v.backgroundColor = UIColor(Palette.surface2)
        v.layer.cornerRadius = 12
        v.textContainerInset = UIEdgeInsets(top: 12, left: 10, bottom: 12, right: 10)
        v.alwaysBounceVertical = false
        v.accessibilityLabel = "Код решения"
        v.inputAccessoryView = context.coordinator.keyRow()
        context.coordinator.view = v
        context.coordinator.set(text)
        return v
    }

    func updateUIView(_ v: UITextView, context: Context) {
        context.coordinator.parent = self
        if v.text != text { context.coordinator.set(text) }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: CodeEditor
        weak var view: UITextView?
        static var font: UIFont { UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 15, weight: .regular)) }

        init(_ p: CodeEditor) { parent = p }

        func set(_ text: String) {
            guard let v = view else { return }
            let sel = v.selectedRange
            v.attributedText = Self.colored(text)
            v.typingAttributes = [.font: Self.font, .foregroundColor: UIColor.label]
            if sel.location + sel.length <= (text as NSString).length { v.selectedRange = sel }
        }

        static func colored(_ text: String) -> NSAttributedString {
            let a = NSMutableAttributedString(string: text, attributes: [.font: font, .foregroundColor: UIColor.label])
            for t in Highlight.tokens(text) {
                let c: UIColor
                switch t.kind {
                case .comment: c = .secondaryLabel
                case .string: c = UIColor(CodeColors.string)
                case .keyword: c = UIColor(CodeColors.keyword)
                case .number: c = UIColor(CodeColors.number)
                case .builtin: c = UIColor(CodeColors.builtin)
                }
                a.addAttribute(.foregroundColor, value: c, range: t.range)
            }
            return a
        }

        func textViewDidChange(_ v: UITextView) {
            let sel = v.selectedRange
            v.attributedText = Self.colored(v.text)
            v.selectedRange = sel
            v.typingAttributes = [.font: Self.font, .foregroundColor: UIColor.label]
            parent.text = v.text
        }

        /// Enter keeps the indentation of the line, plus four spaces after a line ending with «:»
        func textView(_ v: UITextView, shouldChangeTextIn range: NSRange, replacementText t: String) -> Bool {
            guard t == "\n" else { return true }
            let ns = v.text as NSString
            let start = ns.lineRange(for: NSRange(location: range.location, length: 0)).location
            let line = ns.substring(with: NSRange(location: start, length: range.location - start))
            var indent = String(line.prefix { $0 == " " })
            if line.trimmingCharacters(in: .whitespaces).hasSuffix(":") { indent += "    " }
            insert("\n" + indent, in: v, range: range)
            return false
        }

        func insert(_ s: String, in v: UITextView, range: NSRange? = nil) {
            let r = range ?? v.selectedRange
            guard let start = v.position(from: v.beginningOfDocument, offset: r.location),
                  let end = v.position(from: start, offset: r.length),
                  let tr = v.textRange(from: start, to: end) else { return }
            v.replace(tr, withText: s)
        }

        @objc func key(_ b: UIButton) {
            guard let v = view, let s = b.accessibilityIdentifier else { return }
            if s == "done" { v.resignFirstResponder(); return }
            insert(s == "tab" ? "    " : s, in: v)
            if s == "()" || s == "[]" || s == "\"\"" || s == "''" {
                // the cursor between the pair
                let r = v.selectedRange
                v.selectedRange = NSRange(location: max(0, r.location - 1), length: 0)
            }
        }

        func keyRow() -> UIView {
            let keys: [(String, String)] = [("⇥", "tab"), ("( )", "()"), ("[ ]", "[]"), (":", ":"), ("\" \"", "\"\""), ("' '", "''"), ("=", "="),
                                             ("{", "{"), ("}", "}"), ("#", "#"), ("_", "_"), ("<", "<"), (">", ">"), ("⌄", "done")]
            let bar = UIInputView(frame: CGRect(x: 0, y: 0, width: 320, height: 48), inputViewStyle: .keyboard)
            let scroll = UIScrollView()
            scroll.showsHorizontalScrollIndicator = false
            scroll.translatesAutoresizingMaskIntoConstraints = false
            let stack = UIStackView()
            stack.axis = .horizontal
            stack.spacing = 6
            stack.translatesAutoresizingMaskIntoConstraints = false
            for (title, value) in keys {
                var cfg = UIButton.Configuration.gray()
                cfg.title = title
                cfg.cornerStyle = .medium
                cfg.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12)
                let b = UIButton(configuration: cfg)
                b.accessibilityIdentifier = value
                b.accessibilityLabel = value == "tab" ? "Отступ" : value == "done" ? "Скрыть клавиатуру" : title
                b.addTarget(self, action: #selector(key(_:)), for: .touchUpInside)
                stack.addArrangedSubview(b)
            }
            scroll.addSubview(stack)
            bar.addSubview(scroll)
            NSLayoutConstraint.activate([
                scroll.leadingAnchor.constraint(equalTo: bar.leadingAnchor),
                scroll.trailingAnchor.constraint(equalTo: bar.trailingAnchor),
                scroll.topAnchor.constraint(equalTo: bar.topAnchor),
                scroll.bottomAnchor.constraint(equalTo: bar.bottomAnchor),
                stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 8),
                stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -8),
                stack.centerYAnchor.constraint(equalTo: scroll.centerYAnchor),
            ])
            return bar
        }
    }
}

/// Saves text typed in a field after a short pause, as the site saves notes while they are typed.
final class Debounce {
    private var task: Task<Void, Never>?
    func run(after seconds: Double = 0.6, _ work: @escaping @MainActor () -> Void) {
        task?.cancel()
        task = Task { @MainActor in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            if !Task.isCancelled { work() }
        }
    }
}

/// «пн, 21 дек.» as fmtDay() of the site
func fmtDay(_ s: String?) -> String {
    guard let s, let d = StudyDate.noon(s) else { return "" }
    let f = DateFormatter()
    f.locale = Locale(identifier: "ru_RU")
    f.timeZone = TimeZone(identifier: "UTC")
    f.dateFormat = "EEEEEE, d MMM"
    return f.string(from: d)
}
