import ApolloCore
import SwiftUI
import WebKit

/// Python for the tasks: the site's own runner (a Web Worker with Pyodide and the site's harness, taken from index.html
/// into ApolloCore/Resources/site/py_runner.js) in a hidden web view. The screens stay native; only the code runs here,
/// so a task gets exactly the verdict the site gives it.
@MainActor
@Observable
final class PythonRunner {
    enum Failure: Error { case notLoaded(String) }

    /// the web view lives in the window, 1×1 and invisible: a web view outside a window may be paused
    let web: WKWebView
    private var page: Task<Void, Error>?
    private var loaded: CheckedContinuation<Void, Error>?
    /// Python is loaded and has answered once
    private(set) var ready = false
    private(set) var busy = false

    private let watcher = PageWatcher()
    private var waiting: [Int: CheckedContinuation<(text: String?, error: String?), Never>] = [:]
    private var seq = 0
    /// what the page reported (errors), for the self-test
    private(set) var log: [String] = []

    init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()   // Pyodide stays in the web cache: later it starts without the network
        config.userContentController.add(watcher, name: "apollo")
        web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: config)
        web.navigationDelegate = watcher
        watcher.finished = { [weak self] error in
            Task { @MainActor in
                guard let self else { return }
                if let error { self.loaded?.resume(throwing: error) } else { self.loaded?.resume() }
                self.loaded = nil
            }
        }
        watcher.crashed = { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                self.page = nil
                self.ready = false
                for c in self.waiting.values { c.resume(returning: (nil, "Python перезапущен")) }
                self.waiting = [:]
            }
        }
        watcher.message = { [weak self] body in
            Task { @MainActor in
                guard let self, let m = body as? [String: Any] else { return }
                if let line = m["log"] as? String { self.log.append(line); return }
                guard let id = (m["id"] as? NSNumber)?.intValue, let c = self.waiting.removeValue(forKey: id) else { return }
                c.resume(returning: (m["text"] as? String, m["error"] as? String))
            }
        }
        web.isUserInteractionEnabled = false
        web.alpha = 0.01
        web.accessibilityElementsHidden = true
    }

    static let html: String = {
        let runner = (try? Site.pythonRunner()) ?? ""
        // the bridge: one job in, its result as JSON text out (pyRun rejects when Python does not load)
        return """
        <!doctype html><html><head><meta charset="utf-8"></head><body><script>
        \(runner)
        const apolloPost = (m) => window.webkit.messageHandlers.apollo.postMessage(m);
        window.addEventListener('error', e => apolloPost({log: String(e.message || e)}));
        window.addEventListener('unhandledrejection', e => apolloPost({log: String(e.reason && e.reason.message || e.reason)}));
        window.apolloStart = (id, job, limit) => {
          pyRun(JSON.parse(job), limit)
            .then(r => apolloPost({id, text: JSON.stringify(r)}))
            .catch(e => apolloPost({id, error: String(e && e.message || e)}));
          return true;
        };
        </script></body></html>
        """
    }()

    private func openPage() async throws {
        if let page { return try await page.value }
        let t = Task { @MainActor in
            try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
                self.loaded = c
                self.web.loadHTMLString(Self.html, baseURL: URL(string: "https://apollo.app/"))
            }
        }
        page = t
        do { try await t.value } catch { page = nil; throw error }
    }

    /// «Выполняю…» once Python is loaded, otherwise the site's note about the first download
    var note: String {
        ready ? "Выполняю…" : "Загружаю Python… В первый раз скачивается около 10 МБ, потом он работает и без интернета."
    }

    /// Runs one job. Throws only when Python could not be loaded (then the site records nothing).
    func run(_ job: JSONValue, limit: Int) async throws -> PyResult {
        busy = true
        defer { busy = false }
        try await openPage()
        seq += 1
        let id = seq
        let call = "apolloStart(\(id), \(JSONValue.string(job.serialized()).serialized()), \(limit))"
        let answer: (text: String?, error: String?) = await withCheckedContinuation { c in
            waiting[id] = c
            web.evaluateJavaScript(call) { [weak self] _, error in
                guard let error else { return }
                Task { @MainActor in
                    guard let self, let c = self.waiting.removeValue(forKey: id) else { return }
                    c.resume(returning: (nil, (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? error.localizedDescription))
                }
            }
        }
        if let error = answer.error {
            ready = false
            throw Failure.notLoaded(error)
        }
        guard let text = answer.text, let json = try? JSONValue(parsing: Data(text.utf8)) else {
            throw Failure.notLoaded("Python ответил непонятно")
        }
        ready = true
        return PyResult(json: json)
    }
}

/// Tells when the runner's page has loaded or its process stopped.
final class PageWatcher: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    var finished: ((Error?) -> Void)?
    var crashed: (() -> Void)?
    var message: ((Any) -> Void)?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        self.message?(message.body)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?(nil) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finished?(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finished?(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { crashed?() }
}

/// Puts the runner's web view into the window.
struct PythonHost: UIViewRepresentable {
    let runner: PythonRunner
    func makeUIView(context: Context) -> UIView {
        let v = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
        v.isUserInteractionEnabled = false
        v.addSubview(runner.web)
        return v
    }
    func updateUIView(_ v: UIView, context: Context) {
        if runner.web.superview !== v { v.addSubview(runner.web) }
    }
}
