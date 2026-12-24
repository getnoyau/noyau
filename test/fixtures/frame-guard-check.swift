// SPDX-License-Identifier: AGPL-3.0-only
import AppKit
import WebKit

// Runs NoyauFrameGuard in a real WKWebView (macOS has the same WebKit API as iOS) and prints what reached the app as JSON.
// argv[1] "guarded" or "open": without the guard the frames must get through, or the check proves nothing.
// "origins <serverURL> <page>...": which main pages reach an app configured like Capacitor, with serverURL and its local URL.
final class App: NSObject, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate, WKURLSchemeHandler {
    var reached: Set<String> = []
    var ended = false

    static let send = "function send(name) { try { webkit.messageHandlers.bridge.postMessage(name); } catch (error) {} try { prompt('prompt-' + name); } catch (error) {} }"
    static let pages = [
        "/index.html": "<script>\(send) send('main');</script><iframe src='/same.html'></iframe><iframe sandbox='allow-scripts allow-modals' src='/html-frame.html'></iframe>",
        "/same.html": "<script>\(send) send('same-origin-frame');</script>",
        "/html-frame.html": "<script>\(send) send('preview'); location.hash = 'section'; setTimeout(() => { location = '/left.html'; }, 300);</script>",
        "/left.html": "<script>\(send) send('left-preview');</script>",
    ]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        // Host "other" stands for a foreign page opened in the main frame.
        let body = url.host == "other" ? "<script>\(App.send) send('foreign-main');</script>" : App.pages[url.path] ?? ""
        if url.path == "/left.html" { reached.insert("navigated") }
        let data = Data(body.utf8)
        task.didReceive(URLResponse(url: url, mimeType: "text/html", expectedContentLength: data.count, textEncodingName: "utf-8"))
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if let name = message.body as? String { reached.insert(name) }
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        reached.insert(prompt)
        completionHandler("")
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(guarded && NoyauFrameGuard.leavesPreview(action) ? .cancel : .allow)
    }
}

let mode = CommandLine.arguments[1]
let guarded = mode != "open"
let app = App()
_ = NSApplication.shared
let configuration = WKWebViewConfiguration()
configuration.setURLSchemeHandler(app, forURLScheme: "capacitor")
configuration.userContentController.add(app, name: "bridge")
let webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 400, height: 400), configuration: configuration)
webView.uiDelegate = app
webView.navigationDelegate = app
let frameGuard = NoyauFrameGuard(messageHandler: app, dialogs: app, appURLs: [URL(string: mode == "origins" ? CommandLine.arguments[2] : "capacitor://localhost")!, URL(string: "capacitor://localhost")!])
if guarded { frameGuard.install(on: webView) }

func wait(_ seconds: TimeInterval) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }
if mode == "origins" {
    // WebKit gives the page the origin of its base URL, without any server.
    for page in CommandLine.arguments.dropFirst(3) {
        webView.loadHTMLString("<script>\(App.send) send('\(page)');</script>", baseURL: URL(string: page)!)
        wait(1)
    }
    print(String(data: try JSONSerialization.data(withJSONObject: app.reached.sorted(), options: .withoutEscapingSlashes), encoding: .utf8)!)
    exit(0)
}
webView.load(URLRequest(url: URL(string: "capacitor://localhost/index.html")!))
wait(5)
webView.load(URLRequest(url: URL(string: "capacitor://other/")!))
wait(3)
print(String(data: try JSONSerialization.data(withJSONObject: app.reached.sorted()), encoding: .utf8)!)
