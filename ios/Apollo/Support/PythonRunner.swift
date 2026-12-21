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

    init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()   // Pyodide stays in the web cache: later it starts without the network
        web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: config)
        web.navigationDelegate = watcher
        watcher.finished = { [weak self] error in
            Task { @MainActor in
                guard let self else { return }
                if let error { self.loaded?.resume(throwing: error) } else { self.loaded?.resume() }
                self.loaded = nil
            }
        }
        watcher.crashed = { [weak self] in Task { @MainActor in self?.page = nil; self?.ready = false } }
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
        window.apolloState = () => PY.state;
        window.apolloRun = async (job, limit) => JSON.stringify(await pyRun(JSON.parse(job), limit));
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
        do {
            let value = try await web.callAsyncJavaScript("return await apolloRun(job, limit)",
                                                          arguments: ["job": job.serialized(), "limit": limit],
                                                          in: nil, in: .page)
            guard let text = value as? String, let json = try? JSONValue(parsing: Data(text.utf8)) else {
                throw Failure.notLoaded("Python ответил непонятно")
            }
            ready = true
            return PyResult(json: json)
        } catch let f as Failure {
            throw f
        } catch {
            ready = false
            let message = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? error.localizedDescription
            throw Failure.notLoaded(message)
        }
    }
}

/// Tells when the runner's page has loaded or its process stopped.
final class PageWatcher: NSObject, WKNavigationDelegate {
    var finished: ((Error?) -> Void)?
    var crashed: (() -> Void)?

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
