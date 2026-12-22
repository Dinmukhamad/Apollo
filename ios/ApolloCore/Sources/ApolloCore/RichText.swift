import Foundation

// Text of the lessons, turned into parts the app draws with its own views: the course lessons come as HTML
// (from Stepik), the notes of weeks 7–44 as text with `code` and **bold**, as md() of the site reads it.

/// A piece of text with its style.
public struct Inline: Equatable, Sendable {
    public var text: String
    public var bold = false
    public var italic = false
    public var code = false
    public var sub = false
    public var sup = false
    public var strike = false
    public var link: String?

    public init(_ text: String, bold: Bool = false, italic: Bool = false, code: Bool = false) {
        self.text = text; self.bold = bold; self.italic = italic; self.code = code
    }

    func sameStyle(_ o: Inline) -> Bool {
        bold == o.bold && italic == o.italic && code == o.code && sub == o.sub && sup == o.sup && strike == o.strike && link == o.link
    }
}

public indirect enum RichBlock: Equatable, Sendable {
    case heading(Int, [Inline])
    case paragraph([Inline])
    case code(String)
    case list(ordered: Bool, items: [[RichBlock]])
    /// rows of cells; the first row is the header when `header`
    case table(header: Bool, rows: [[[RichBlock]]])
    case image(String, alt: String)
    case details(summary: [Inline], blocks: [RichBlock])
    case quote([RichBlock])
    case rule
}

public enum RichText {
    /// the text of the parts, for search and tests
    public static func plain(_ blocks: [RichBlock]) -> String {
        blocks.map { b -> String in
            switch b {
            case .heading(_, let i), .paragraph(let i): return i.map(\.text).joined()
            case .code(let s): return s
            case .list(_, let items): return items.map(plain).joined(separator: "\n")
            case .table(_, let rows): return rows.map { $0.map(plain).joined(separator: " ") }.joined(separator: "\n")
            case .image(_, let alt): return alt
            case .details(let s, let b): return s.map(\.text).joined() + "\n" + plain(b)
            case .quote(let b): return plain(b)
            case .rule: return ""
            }
        }.joined(separator: "\n")
    }

    /// md() of the site: `code` and **bold** in plain text
    public static func markdown(_ s: String) -> [Inline] {
        var out: [Inline] = []
        var rest = Substring(s)
        while !rest.isEmpty {
            // the site first takes `code`, then **bold** outside it
            if let tick = rest.firstIndex(of: "`") {
                let after = rest.index(after: tick)
                if let end = rest[after...].firstIndex(of: "`"), end > after {
                    out += bold(String(rest[..<tick]))
                    out.append(Inline(String(rest[after..<end]), code: true))
                    rest = rest[rest.index(after: end)...]
                    continue
                }
            }
            out += bold(String(rest))
            break
        }
        return merge(out)
    }

    static func bold(_ s: String) -> [Inline] {
        var out: [Inline] = []
        var rest = Substring(s)
        while let open = rest.range(of: "**") {
            let after = rest[open.upperBound...]
            guard let close = after.range(of: "**"), close.lowerBound > after.startIndex,
                  !after[after.startIndex..<close.lowerBound].contains("*") else {
                out.append(Inline(String(rest[..<open.upperBound])))
                rest = after
                continue
            }
            if open.lowerBound > rest.startIndex { out.append(Inline(String(rest[..<open.lowerBound]))) }
            out.append(Inline(String(after[after.startIndex..<close.lowerBound]), bold: true))
            rest = after[close.upperBound...]
        }
        if !rest.isEmpty { out.append(Inline(String(rest))) }
        return out
    }

    static func merge(_ runs: [Inline]) -> [Inline] {
        var out: [Inline] = []
        for r in runs where !r.text.isEmpty {
            if let last = out.last, last.sameStyle(r) { out[out.count - 1].text += r.text } else { out.append(r) }
        }
        return out
    }

    // MARK: HTML

    final class Node {
        let name: String
        var attrs: [String: String]
        var children: [Node] = []
        var text: String?
        init(_ name: String, attrs: [String: String] = [:], text: String? = nil) { self.name = name; self.attrs = attrs; self.text = text }
    }

    static let void: Set<String> = ["br", "img", "hr", "input", "meta", "link", "source", "wbr", "col"]
    static let blockNames: Set<String> = ["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "ul", "ol", "li", "table", "thead", "tbody", "tfoot",
                                          "tr", "td", "th", "details", "summary", "figure", "figcaption", "blockquote", "div", "img", "hr",
                                          "caption", "section", "article"]

    static let named: [String: String] = ["lt": "<", "gt": ">", "amp": "&", "quot": "\"", "apos": "'", "nbsp": "\u{00A0}", "mdash": "—",
                                          "ndash": "–", "laquo": "«", "raquo": "»", "hellip": "…", "times": "×", "le": "≤", "ge": "≥", "ne": "≠"]

    public static func entities(_ s: String) -> String {
        guard s.contains("&") else { return s }
        var out = ""
        var i = s.startIndex
        while i < s.endIndex {
            if s[i] == "&", let semi = s[i...].prefix(12).firstIndex(of: ";") {
                let name = String(s[s.index(after: i)..<semi])
                var rep = named[name]
                if rep == nil, name.hasPrefix("#x") || name.hasPrefix("#X"), let n = UInt32(name.dropFirst(2), radix: 16), let u = Unicode.Scalar(n) {
                    rep = String(Character(u))
                } else if rep == nil, name.hasPrefix("#"), let n = UInt32(name.dropFirst()), let u = Unicode.Scalar(n) {
                    rep = String(Character(u))
                }
                if let rep { out += rep; i = s.index(after: semi); continue }
            }
            out.append(s[i])
            i = s.index(after: i)
        }
        return out
    }

    static func parseTree(_ html: String) -> Node {
        let root = Node("#root")
        var stack = [root]
        var i = html.startIndex
        func add(_ n: Node) { stack[stack.count - 1].children.append(n) }
        func close(_ name: String) {
            guard let k = stack.lastIndex(where: { $0.name == name }), k > 0 else { return }
            stack.removeSubrange(k...)
        }
        while i < html.endIndex {
            guard let lt = html[i...].firstIndex(of: "<") else {
                add(Node("#text", text: entities(String(html[i...])))); break
            }
            if lt > i { add(Node("#text", text: entities(String(html[i..<lt])))) }
            // "<" not followed by a tag name is text, as in a browser ("x < 45")
            let next = html.index(after: lt)
            if next == html.endIndex || !(html[next].isLetter || html[next] == "/" || html[next] == "!") {
                add(Node("#text", text: "<"))
                i = next
                continue
            }
            if html[lt...].hasPrefix("<!--") {
                if let end = html[lt...].range(of: "-->") { i = end.upperBound } else { i = html.endIndex }
                continue
            }
            guard let gt = html[lt...].firstIndex(of: ">") else { add(Node("#text", text: entities(String(html[lt...])))); break }
            let inner = html[html.index(after: lt)..<gt]
            i = html.index(after: gt)
            if inner.hasPrefix("/") {
                close(inner.dropFirst().trimmingCharacters(in: .whitespaces).lowercased())
                continue
            }
            if inner.hasPrefix("!") || inner.hasPrefix("?") { continue }
            let (name, attrs) = tag(String(inner))
            guard !name.isEmpty else { add(Node("#text", text: "<" + entities(String(inner)) + ">")); continue }
            // a new paragraph, list item, row or cell ends the open one of its kind
            let ends: [String: Set<String>] = ["p": ["p"], "li": ["li"], "tr": ["tr", "td", "th"], "td": ["td", "th"], "th": ["td", "th"]]
            if let set = ends[name], let top = stack.last, set.contains(top.name) { stack.removeLast() }
            if blockNames.contains(name), name != "img", stack.last?.name == "p" { stack.removeLast() }
            let node = Node(name, attrs: attrs)
            add(node)
            if !void.contains(name) && !inner.hasSuffix("/") { stack.append(node) }
        }
        return root
    }

    static func tag(_ inner: String) -> (String, [String: String]) {
        var s = Substring(inner.hasSuffix("/") ? String(inner.dropLast()) : inner)
        let nameEnd = s.firstIndex(where: { $0.isWhitespace }) ?? s.endIndex
        let name = s[..<nameEnd].lowercased()
        guard name.first?.isLetter == true, name.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" }) else { return ("", [:]) }
        s = s[nameEnd...]
        var attrs: [String: String] = [:]
        while true {
            s = s.drop(while: { $0.isWhitespace })
            guard !s.isEmpty else { break }
            let keyEnd = s.firstIndex(where: { $0 == "=" || $0.isWhitespace }) ?? s.endIndex
            let key = s[..<keyEnd].lowercased()
            s = s[keyEnd...].drop(while: { $0.isWhitespace })
            if s.first == "=" {
                s = s.dropFirst().drop(while: { $0.isWhitespace })
                if let q = s.first, q == "\"" || q == "'" {
                    let body = s.dropFirst()
                    let end = body.firstIndex(of: q) ?? body.endIndex
                    attrs[key] = entities(String(body[..<end]))
                    s = end < body.endIndex ? body[body.index(after: end)...] : body[end...]
                } else {
                    let end = s.firstIndex(where: { $0.isWhitespace }) ?? s.endIndex
                    attrs[key] = entities(String(s[..<end]))
                    s = s[end...]
                }
            } else if !key.isEmpty {
                attrs[key] = ""
            } else { break }
        }
        return (name, attrs)
    }

    /// Stepik's HTML as parts to draw.
    public static func html(_ html: String) -> [RichBlock] { blocks(parseTree(html).children) }

    /// one line of HTML as styled text (options of a question, table cells)
    public static func inlineHTML(_ html: String) -> [Inline] {
        let b = blocks(parseTree(html).children)
        if b.count == 1, case .paragraph(let i) = b[0] { return i }
        return [Inline(plain(b))]
    }

    /// element.textContent of the DOM: every text, entities decoded, tags dropped (a <br> gives nothing)
    public static func textContent(_ html: String) -> String {
        func walk(_ n: Node) -> String { n.text ?? n.children.map(walk).joined() }
        return walk(parseTree(html))
    }

    static func contains(_ n: Node, _ name: String) -> Bool {
        n.children.contains { $0.name == name || contains($0, name) }
    }

    static func text(of n: Node) -> String {
        if let t = n.text { return t }
        if n.name == "br" { return "\n" }
        return n.children.map(text(of:)).joined()
    }

    static func blocks(_ nodes: [Node]) -> [RichBlock] {
        var out: [RichBlock] = []
        var runs: [Inline] = []
        func flush() {
            let r = tidy(runs)
            if !r.isEmpty { out.append(.paragraph(r)) }
            runs = []
        }
        /// inline content; a picture inside it (a link around an image) becomes a part of its own
        func walk(_ n: Node, _ style: Inline) {
            if n.name == "img" {
                flush()
                if let src = n.attrs["src"], !src.isEmpty { out.append(.image(src, alt: n.attrs["alt"] ?? "")) }
                return
            }
            if n.text != nil || n.name == "br" || !contains(n, "img") { runs += inline(n, style); return }
            var s = style
            if n.name == "strong" || n.name == "b" { s.bold = true }
            if n.name == "em" || n.name == "i" { s.italic = true }
            if n.name == "a", let h = n.attrs["href"], h.hasPrefix("http") { s.link = h }
            for c in n.children { walk(c, s) }
        }
        for n in nodes {
            if n.name == "#text" || !blockNames.contains(n.name) {
                walk(n, Inline(""))
                continue
            }
            flush()
            switch n.name {
            case "p", "div", "section", "article", "caption", "summary": out += blocks(n.children)
            case "h1", "h2", "h3", "h4", "h5", "h6":
                let r = tidy(n.children.flatMap { inline($0, Inline("")) })
                if !r.isEmpty { out.append(.heading(Int(String(n.name.last!)) ?? 3, r)) }
            case "pre":
                var t = text(of: n)
                if t.hasSuffix("\n") { t.removeLast() }
                out.append(.code(t))
            case "ul", "ol":
                let items = n.children.filter { $0.name == "li" }.map { blocks($0.children) }
                if !items.isEmpty { out.append(.list(ordered: n.name == "ol", items: items)) }
                // text directly in a list (broken HTML) is kept as a paragraph
                let loose = n.children.filter { $0.name != "li" }
                if !loose.isEmpty { out += blocks(loose) }
            case "li": out.append(.list(ordered: false, items: [blocks(n.children)]))
            case "table", "thead", "tbody", "tfoot":
                var rows: [Node] = []
                func collect(_ x: Node) { for c in x.children { if c.name == "tr" { rows.append(c) } else if ["thead", "tbody", "tfoot"].contains(c.name) { collect(c) } } }
                collect(n)
                let cells = rows.map { r in r.children.filter { $0.name == "td" || $0.name == "th" }.map { blocks($0.children) } }
                let header = rows.first?.children.contains { $0.name == "th" } ?? false
                if !cells.isEmpty { out.append(.table(header: header, rows: cells)) }
                let caption = n.children.filter { $0.name == "caption" }
                if !caption.isEmpty { out += blocks(caption) }
            case "tr": out.append(.table(header: false, rows: [n.children.filter { $0.name == "td" || $0.name == "th" }.map { blocks($0.children) }]))
            case "td", "th": out += blocks(n.children)
            case "details":
                let summary = n.children.first { $0.name == "summary" }
                let s = tidy(summary.map { $0.children.flatMap { inline($0, Inline("")) } } ?? [])
                out.append(.details(summary: s.isEmpty ? [Inline("Подробнее")] : s, blocks: blocks(n.children.filter { $0 !== summary })))
            case "figure": out += blocks(n.children)
            case "figcaption":
                let r = tidy(n.children.flatMap { inline($0, Inline("", italic: true)) })
                if !r.isEmpty { out.append(.paragraph(r)) }
            case "blockquote": out.append(.quote(blocks(n.children)))
            case "img": if let src = n.attrs["src"], !src.isEmpty { out.append(.image(src, alt: n.attrs["alt"] ?? "")) }
            case "hr": out.append(.rule)
            default: out += blocks(n.children)
            }
        }
        flush()
        return out
    }

    static func inline(_ n: Node, _ style: Inline) -> [Inline] {
        if let t = n.text { var r = style; r.text = t; return [r] }
        var s = style
        switch n.name {
        case "br": var r = style; r.text = "\n"; return [r]
        case "strong", "b": s.bold = true
        case "em", "i": s.italic = true
        case "code", "kbd", "tt", "samp": s.code = true
        case "sub": s.sub = true
        case "sup": s.sup = true
        case "strike", "s", "del": s.strike = true
        case "a": if let h = n.attrs["href"], h.hasPrefix("http") { s.link = h }
        default: break
        }
        return n.children.flatMap { inline($0, s) }
    }

    /// spaces as a browser shows them: runs of spaces and line breaks are one space, none at the ends of a paragraph
    static func tidy(_ runs: [Inline]) -> [Inline] {
        var out: [Inline] = []
        var lastSpace = true
        for var r in runs {
            if r.text == "\n" { r.text = "\n"; out.append(r); lastSpace = true; continue }
            var t = ""
            for ch in r.text {
                if ch == " " || ch == "\n" || ch == "\t" || ch == "\r" {
                    if !lastSpace { t.append(" "); lastSpace = true }
                } else { t.append(ch); lastSpace = false }
            }
            r.text = t
            out.append(r)
        }
        // no space at the end, or before and after a line break
        while let last = out.last, last.text.hasSuffix(" ") || last.text.isEmpty {
            if last.text.isEmpty { out.removeLast(); continue }
            out[out.count - 1].text.removeLast()
        }
        for k in out.indices where out[k].text != "\n" {
            if k + 1 < out.count, out[k + 1].text == "\n", out[k].text.hasSuffix(" ") { out[k].text.removeLast() }
        }
        while out.first?.text == "\n" { out.removeFirst() }
        while out.last?.text == "\n" { out.removeLast() }
        return merge(out)
    }
}

/// Python highlighting by the site's own expression (HL_RE): comments, strings, keywords, numbers, built-ins.
public enum Highlight {
    public enum Kind: Sendable { case comment, string, keyword, number, builtin }

    static let regex: NSRegularExpression? = try? NSRegularExpression(pattern: Site.rules.highlight)

    /// the parts to color, as ranges in UTF-16 units of `src`
    public static func tokens(_ src: String) -> [(range: NSRange, kind: Kind)] {
        guard let regex else { return [] }
        let kinds: [Kind] = [.comment, .string, .keyword, .number, .builtin]
        return regex.matches(in: src, range: NSRange(location: 0, length: (src as NSString).length)).compactMap { m in
            for g in 1...5 where g < m.numberOfRanges {
                let r = m.range(at: g)
                if r.location != NSNotFound { return (r, kinds[g - 1]) }
            }
            return nil
        }
    }
}
