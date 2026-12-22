import ApolloCore
import Foundation
import Observation
import PDFKit
import SwiftUI
import WebKit

/// The page of the reader of EPUB, FB2 and TXT books: the site's own code splits a book into chapters and cleans its
/// HTML (ApolloCore/Resources/site/reader_book.js, taken from public/library.js), the site's styles set its type; a
/// chapter is laid out in columns one screen wide, as the site's StepPages does, so «chapter, share of it» is the same place.
enum ReaderPage {
    static let script = #"""
'use strict';
const post = m => { try { webkit.messageHandlers.reader.postMessage(m); } catch (e) { /* */ } };
const box = document.getElementById('box');
let book = null, N = 0, before = [], total = 1, L = { w: 300, h: 400, gap: 44 }, flow = null, loaded = -1, n = 1, pos = { s: 0, p: 0 }, busy = Promise.resolve();
const frags = new Map();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
async function bytes() { const r = await fetch('apollo-book://reader/book'); if (!r.ok) throw Error('файл книги не открылся'); return r.arrayBuffer(); }
function lay() {
  const padX = 22, padY = 12;
  L = { w: Math.max(160, innerWidth - 2 * padX), h: Math.max(160, innerHeight - 2 * padY), gap: 2 * padX };
  box.style.cssText = `position:absolute;overflow:hidden;left:${padX}px;top:${padY}px;width:${L.w}px;height:${L.h}px`;
}
async function frag(s) {
  if (frags.has(s)) return frags.get(s);
  const t = document.createElement('template'); t.innerHTML = await book.chapters[s].html();
  for (const e of t.content.querySelectorAll('[id]')) { if (e.id.startsWith('lbx-')) e.dataset.lbx = e.id.slice(4); e.removeAttribute('id'); }
  for (const e of t.content.querySelectorAll('img[loading]')) e.removeAttribute('loading');
  frags.set(s, t.content); if (frags.size > 8) frags.delete(frags.keys().next().value);
  return t.content;
}
const images = root => Promise.all([...root.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); setTimeout(r, 2500); })));
async function load(s) {
  const f = (await frag(s)).cloneNode(true), el = document.createElement('div');
  el.className = 'lb-text pv-flow'; if (book.lang) el.lang = book.lang;
  el.style.cssText = `--pv-w:${L.w}px;--pv-h:${L.h}px;--pv-gap:${L.gap}px`;
  el.append(f); box.replaceChildren(el); flow = el; loaded = s;
  await images(el);
  n = Math.max(1, Math.round((el.scrollWidth + L.gap) / (L.w + L.gap)));
}
const atEnd = () => pos.s === N - 1 && pos.p + 1 >= n;
const frac = () => atEnd() ? 1 : Math.min(1, (before[pos.s] + pos.p / n * book.chapters[pos.s].len) / total);
function firstLine() {
  if (!flow) return '';
  const r = box.getBoundingClientRect();
  for (const e of flow.querySelectorAll('p, h1, h2, h3, li')) for (const q of e.getClientRects()) if (q.right > r.left + 2 && q.left < r.right - 2 && q.bottom > r.top && q.top < r.bottom && e.textContent.trim()) return e.textContent.trim();
  return '';
}
function report() {
  post({ type: 'pos', s: pos.s, p: pos.p, n, N, frac: frac(), atEnd: atEnd(), f: Math.round(pos.p / n * 10000) / 10000, fm: pos.p / n,
    title: book.chapters[pos.s].title, label: (firstLine() || book.chapters[pos.s].title).slice(0, 90) });
}
function show() { if (flow) flow.style.transform = `translate3d(${-pos.p * (L.w + L.gap)}px,0,0)`; report(); }
function anchorPage(a) {
  const e = flow && flow.querySelector(`[data-lbx="${CSS.escape(a)}"]`); if (!e) return 0;
  const x = e.getBoundingClientRect().left - flow.getBoundingClientRect().left;
  return Math.max(0, Math.min(n - 1, Math.floor((x + 2) / (L.w + L.gap))));
}
async function go(at) {
  const s = clamp(at.s | 0, 0, N - 1);
  if (s !== loaded) await load(s);
  const p = at.p != null ? (at.p < 0 ? n - 1 : at.p) : at.anchor ? anchorPage(at.anchor) : Math.floor((at.f || 0) * n + 0.02);
  pos = { s, p: clamp(p, 0, n - 1) }; show();
}
const queue = fn => (busy = busy.then(fn).catch(e => post({ type: 'error', message: String((e && e.message) || e) })));
window.R = {
  open: (kind, ch, f) => queue(async () => {
    lay();
    const buf = await bytes();
    book = kind === 'epub' ? await epubBook(buf) : kind === 'fb2' ? fb2Book(new Uint8Array(buf)) : txtBook(new Uint8Array(buf));
    N = book.chapters.length; if (!N) throw Error('в книге не нашлось текста');
    total = book.chapters.reduce((a, c) => a + c.len, 0) || 1; before = []; let acc = 0; for (const c of book.chapters) { before.push(acc); acc += c.len; }
    post({ type: 'ready', N, toc: book.toc.map(x => ({ title: String(x.title || '…'), ch: x.ch | 0, anchor: x.anchor || '', depth: x.depth | 0 })) });
    await go(ch != null && ch >= 0 && ch < N ? { s: ch, f: f || 0 } : { s: 0, p: 0 });
  }),
  next: () => queue(async () => { if (pos.p + 1 < n) { pos.p++; show(); } else if (pos.s + 1 < N) await go({ s: pos.s + 1, p: 0 }); else report(); }),
  prev: () => queue(async () => { if (pos.p > 0) { pos.p--; show(); } else if (pos.s > 0) await go({ s: pos.s - 1, p: -1 }); }),
  go: (s, f, anchor) => queue(() => go({ s, f, anchor: anchor || null })),
  to: f => queue(() => { f = clamp(f, 0, 1) * total; let i = 0; while (i < N - 1 && before[i + 1] <= f) i++; return go({ s: i, f: (f - before[i]) / (book.chapters[i].len || 1) }); }),
  font: (fs, ff) => queue(async () => {
    document.documentElement.style.setProperty('--lb-fs', fs + 'px'); document.documentElement.classList.toggle('lb-sans', ff === 'sans');
    if (book) { const f = pos.p / n, s = pos.s; loaded = -1; await go({ s, f }); }
  }),
  relayout: () => queue(async () => { lay(); if (book) { const f = pos.p / n, s = pos.s; loaded = -1; await go({ s, f }); } }),
  meta: kind => queue(async () => {
    const buf = await bytes(); let m = {};
    if (kind === 'epub') { const o = await epubOpf(await unzip(buf)); m = { title: o.title, author: o.author }; }
    else if (kind === 'fb2') m = fb2Info(fb2Doc(new Uint8Array(buf.slice(0, 262144)), true));
    post({ type: 'meta', title: m.title || '', author: m.author || '' });
  }),
};
let sx = 0, sy = 0, moved = false;
addEventListener('touchstart', e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; moved = false; }, { passive: true });
addEventListener('touchmove', () => { moved = true; }, { passive: true });
addEventListener('touchend', e => {
  const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { if (dx < 0) R.next(); else R.prev(); return; }
  if (moved && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) return;
  if (e.target.closest && e.target.closest('a')) return;
  const x = t.clientX / innerWidth;
  if (x < 0.3) R.prev(); else if (x > 0.7) R.next(); else post({ type: 'tap' });
});
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a'); if (!a) return;
  e.preventDefault();
  if (a.dataset.lib === 'go') R.go(+a.dataset.c, 0, a.dataset.a || null);
  else if (/^(https?:|mailto:)/i.test(a.getAttribute('href') || '')) post({ type: 'link', url: a.href });
});
let rt = 0; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => R.relayout(), 150); });
post({ type: 'loaded' });
"""#

    static func html() -> String {
        let css = (try? Site.readerStyles()) ?? "", book = (try? Site.readerBook()) ?? ""
        return """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
        <style>
        :root{color-scheme:light dark;--ink:#1d1d1f;--ink-2:#6e6e73;--line:#d2d2d7;--now:#b64400;--bk-ink:var(--ink);
          --font-body:-apple-system,system-ui,"Helvetica Neue",sans-serif;--font-mono:ui-monospace,Menlo,monospace}
        @media (prefers-color-scheme:dark){:root{--ink:#f5f5f7;--ink-2:#a1a1a6;--line:#424245;--now:#ff9f0a}}
        html,body{margin:0;height:100%;overflow:hidden;background:transparent;-webkit-text-size-adjust:100%;-webkit-user-select:none;-webkit-touch-callout:none}
        \(css)
        </style></head><body><div id="box"></div>
        <script>\(book)</script>
        <script>\(script)</script>
        </body></html>
        """
    }
}

/// Serves the book's file to the page as apollo-book://reader/book.
final class BookFileScheme: NSObject, WKURLSchemeHandler {
    let file: URL
    init(file: URL) { self.file = file }
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        task.didReceive(HTTPURLResponse(url: task.request.url!, statusCode: 200, httpVersion: "HTTP/1.1",
                                        headerFields: ["Content-Type": "application/octet-stream", "Content-Length": "\(data.count)"])!)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// a message handler that does not keep its owner alive
final class WeakScript: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ t: WKScriptMessageHandler) { target = t }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(c, didReceive: m) }
}

/// The text reader: the page above and what it reports.
@MainActor
@Observable
final class TextReader: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    struct Toc: Identifiable { let id: Int; let title: String; let ch: Int; let anchor: String; let depth: Int }
    struct Pos: Equatable { var s = 0, p = 0, n = 1, count = 1; var frac = 0.0, f = 0.0, fm = 0.0; var atEnd = false; var title = "", label = "" }

    private(set) var ready = false
    private(set) var error: String?
    private(set) var toc: [Toc] = []
    private(set) var pos: Pos?
    var onTap: () -> Void = {}
    var onMove: (Pos) -> Void = { _ in }
    var onLink: (URL) -> Void = { _ in }
    var onMeta: (String, String) -> Void = { _, _ in }
    @ObservationIgnored let web: WKWebView
    @ObservationIgnored private var start: String?

    init(file: URL) {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BookFileScheme(file: file), forURLScheme: "apollo-book")
        web = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 700), configuration: config)
        super.init()
        config.userContentController.add(WeakScript(self), name: "reader")
        web.navigationDelegate = self
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsLinkPreview = false
    }

    /// opens the book at {ch, f} of its place; the type of the account
    func open(kind: String, ch: Int?, f: Double, fontSize: Int, fontFamily: String) {
        start = "R.font(\(fontSize), '\(fontFamily == "sans" ? "sans" : "serif")'); R.open('\(kind)', \(ch.map(String.init) ?? "null"), \(f.isFinite ? f : 0));"
        web.loadHTMLString(ReaderPage.html(), baseURL: URL(string: "apollo-book://reader/"))
    }

    func meta(kind: String) {
        start = "R.meta('\(kind == "epub" ? "epub" : "fb2")');"
        web.loadHTMLString(ReaderPage.html(), baseURL: URL(string: "apollo-book://reader/"))
    }

    func run(_ js: String) { web.evaluateJavaScript(js, completionHandler: nil) }
    func next() { run("R.next()") }
    func prev() { run("R.prev()") }
    func go(_ ch: Int, f: Double = 0, anchor: String = "") { run("R.go(\(ch), \(f), \(anchor.isEmpty ? "null" : "'" + anchor.replacingOccurrences(of: "'", with: "\\'") + "'"))") }
    func to(_ f: Double) { run("R.to(\(f))") }
    func font(_ size: Int, _ family: String) { run("R.font(\(size), '\(family == "sans" ? "sans" : "serif")')") }

    nonisolated func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let d = m.body as? [String: Any], let type = d["type"] as? String else { return }
        let num = { (k: String) -> Double in (d[k] as? NSNumber)?.doubleValue ?? 0 }
        let str = { (k: String) -> String in d[k] as? String ?? "" }
        let toc = (d["toc"] as? [[String: Any]] ?? []).enumerated().map { i, x in
            Toc(id: i, title: x["title"] as? String ?? "…", ch: (x["ch"] as? NSNumber)?.intValue ?? 0, anchor: x["anchor"] as? String ?? "", depth: (x["depth"] as? NSNumber)?.intValue ?? 0)
        }
        let p = Pos(s: Int(num("s")), p: Int(num("p")), n: Int(num("n")), count: Int(num("N")), frac: num("frac"), f: num("f"), fm: num("fm"),
                    atEnd: (d["atEnd"] as? Bool) ?? false, title: str("title"), label: str("label"))
        let msg = str("message"), url = str("url"), title = str("title"), author = str("author")
        Task { @MainActor in
            switch type {
            case "loaded": if let s = self.start { self.run(s) }
            case "ready": self.toc = toc; self.ready = true
            case "pos": self.pos = p; self.onMove(p)
            case "tap": self.onTap()
            case "link": if let u = URL(string: url) { self.onLink(u) }
            case "meta": self.onMeta(title, author)
            case "error": self.error = msg.isEmpty ? "Книга не открылась." : "Книга не открылась: \(msg)."
            default: break
            }
        }
    }
}

/// The title and the author written inside an EPUB or FB2 file (bookMeta() of the site), read by the same code.
enum BookEngine {
    @MainActor
    static func meta(of file: URL, kind: String) async throws -> (title: String, author: String) {
        let r = TextReader(file: file)
        final class Once: @unchecked Sendable { var done = false }
        let once = Once()
        return try await withCheckedThrowingContinuation { cont in
            r.onMeta = { t, a in if !once.done { once.done = true; cont.resume(returning: (t, a)) } }
            r.meta(kind: kind)
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 8_000_000_000)
                if !once.done { once.done = true; cont.resume(throwing: LibraryError("нет описания")) }
                _ = r
            }
        }
    }
}

struct TextReaderView: UIViewRepresentable {
    let reader: TextReader
    func makeUIView(context: Context) -> WKWebView { reader.web }
    func updateUIView(_ v: WKWebView, context: Context) {}
}

/// PDF: PDFKit, page by page; the place is the page, as on the site.
struct PDFReaderView: UIViewRepresentable {
    let document: PDFDocument
    let startPage: Int
    @Binding var page: Int
    var onTap: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> PDFView {
        let v = PDFView()
        v.document = document
        v.displayMode = .singlePage
        v.displayDirection = .horizontal
        v.usePageViewController(true, withViewOptions: [UIPageViewController.OptionsKey.interPageSpacing: 16])
        v.autoScales = true
        v.backgroundColor = .systemBackground
        if let p = document.page(at: max(0, min(document.pageCount - 1, startPage))) { v.go(to: p) }
        NotificationCenter.default.addObserver(context.coordinator, selector: #selector(Coordinator.changed(_:)), name: .PDFViewPageChanged, object: v)
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped))
        tap.numberOfTapsRequired = 1
        v.addGestureRecognizer(tap)
        context.coordinator.view = v
        return v
    }

    func updateUIView(_ v: PDFView, context: Context) {
        if let cur = v.currentPage, document.index(for: cur) != page, let p = document.page(at: page) { v.go(to: p) }
    }

    final class Coordinator: NSObject {
        var parent: PDFReaderView
        weak var view: PDFView?
        init(_ p: PDFReaderView) { parent = p }
        @objc func changed(_ n: Notification) {
            guard let v = view, let cur = v.currentPage else { return }
            let i = parent.document.index(for: cur)
            DispatchQueue.main.async { if self.parent.page != i { self.parent.page = i } }
        }
        @objc func tapped() { parent.onTap() }
    }
}

extension PDFDocument {
    /// the outline as a flat list (the site's toc of a PDF)
    func flatOutline() -> [(title: String, page: Int, depth: Int)] {
        var out: [(title: String, page: Int, depth: Int)] = []
        func walk(_ o: PDFOutline, _ depth: Int) {
            for i in 0..<o.numberOfChildren {
                guard let c = o.child(at: i) else { continue }
                if let p = c.destination?.page ?? (c.action as? PDFActionGoTo)?.destination.page { out.append((c.label ?? "…", index(for: p), depth)) }
                if out.count < 600 { walk(c, depth + 1) }
            }
        }
        if let root = outlineRoot { walk(root, 0) }
        return out
    }
}
