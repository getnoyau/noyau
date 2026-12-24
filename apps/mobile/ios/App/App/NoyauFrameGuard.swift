// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import WebKit

// Capacitor answers any frame of the page: its "bridge" message handler and its prompt() calls (cookies) never look at the
// sender. Agent HTML previews and plugins run in frames, so only the app's own page, in the main frame, goes through here.
// Foundation and WebKit only: test/ios-frame-guard.test.js runs this file in a real WKWebView on a Mac.
final class NoyauFrameGuard: NSObject, WKScriptMessageHandler, WKUIDelegate {
    static let handlerName = "bridge"
    // Host page of agent-written HTML (apps/web/public/html-frame.html).
    static let previewPage = "html-frame.html"
    private weak var messageHandler: WKScriptMessageHandler?
    private weak var dialogs: WKUIDelegate?
    private let origins: Set<String>

    init(messageHandler: WKScriptMessageHandler, dialogs: WKUIDelegate, appURLs: [URL]) {
        self.messageHandler = messageHandler
        self.dialogs = dialogs
        origins = Set(appURLs.compactMap(NoyauFrameGuard.origin(of:)))
    }

    func install(on webView: WKWebView) {
        let controller = webView.configuration.userContentController
        controller.removeScriptMessageHandler(forName: Self.handlerName)
        controller.add(self, name: Self.handlerName)
        webView.uiDelegate = self
    }

    static func origin(scheme: String, host: String, port: Int) -> String {
        let scheme = scheme.lowercased()
        let standard = ["https": 443, "http": 80][scheme] ?? 0
        // An IPv6 host has brackets in WebKit's origin, none in Foundation's URL.
        let name = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        return "\(scheme)://\(name):\(port == 0 ? standard : port)"
    }

    static func origin(of url: URL) -> String? {
        guard let scheme = url.scheme, let host = url.host else { return nil }
        return origin(scheme: scheme, host: host, port: url.port ?? 0)
    }

    private func isAppPage(_ frame: WKFrameInfo) -> Bool {
        let sender = frame.securityOrigin
        return frame.isMainFrame && origins.contains(Self.origin(scheme: sender.protocol, host: sender.host, port: sender.port))
    }

    // A preview stays on its host page: another page in its frame would lose that page's Content-Security-Policy, and could
    // then send requests to Capacitor's HTTP proxy, which adds the app's cookies.
    static func leavesPreview(_ action: WKNavigationAction) -> Bool {
        // Key-value access: WebKit may return no request for a new frame, which the Swift property cannot express.
        guard let target = action.targetFrame, !target.isMainFrame,
              let current = (target.value(forKey: "request") as? URLRequest)?.url, current.lastPathComponent == previewPage else { return false }
        return withoutFragment(action.request.url) != withoutFragment(current)
    }

    private static func withoutFragment(_ url: URL?) -> String? {
        url?.absoluteString.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard isAppPage(message.frameInfo) else { return }
        messageHandler?.userContentController(userContentController, didReceive: message)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard isAppPage(frame), let dialogs = dialogs,
              dialogs.webView?(webView, runJavaScriptTextInputPanelWithPrompt: prompt, defaultText: defaultText, initiatedByFrame: frame, completionHandler: completionHandler) != nil else {
            completionHandler(nil)
            return
        }
    }

    // Every other dialog, window or permission request keeps Capacitor's behaviour.
    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || dialogs?.responds(to: aSelector) == true
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let dialogs = dialogs, dialogs.responds(to: aSelector) { return dialogs }
        return super.forwardingTarget(for: aSelector)
    }
}
