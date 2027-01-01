// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import UIKit
import WebKit

public class NoyauBridgeViewController: CAPBridgeViewController, WKNavigationDelegate {
    private weak var originalNavigationDelegate: WKNavigationDelegate?
    private var hasFallenBackToLocal: Bool = false
    private var frameGuard: NoyauFrameGuard?
    // Read by NoyauLiveUiPlugin.info(): the web UI runs agent HTML previews only when frames cannot reach native code.
    var framesIsolated: Bool { frameGuard != nil }

    override public func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        // A persisted live UI (NoyauLiveUiPlugin) that lost its files, or whose files or signature no longer match,
        // would open a blank or altered app: back to the bundled UI.
        let snapshots = NoyauLiveUiPlugin.snapshotsRoot().standardizedFileURL.path + "/"
        if descriptor.appLocation.standardizedFileURL.path.hasPrefix(snapshots), !NoyauLiveUiPlugin.verified(descriptor.appLocation.path),
           let bundled = Bundle.main.url(forResource: "public", withExtension: nil) {
            KeyValueStore.standard["serverBasePath"] = nil as String?
            descriptor.appLocation = bundled
        }
        if let origin = NoyauPinnedHttpHandler.bundledOrigin() {
            descriptor.serverURL = origin.absoluteString
        }
        return descriptor
    }

    // iOS 18: without this, Apple Intelligence (Writing Tools) shows its button after each message sent.
    override public func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instanceConfiguration)
        if #available(iOS 18.0, *) {
            configuration.writingToolsBehavior = .none
        }
        return configuration
    }

    override public func capacitorDidLoad() {
        super.capacitorDidLoad()
        // Prevent the WebView rubber-band from exposing the white native view.
        view.backgroundColor = UIColor(red: 8 / 255, green: 11 / 255, blue: 10 / 255, alpha: 1)
        webView?.isOpaque = false
        webView?.backgroundColor = view.backgroundColor
        webView?.scrollView.backgroundColor = view.backgroundColor
        webView?.scrollView.bounces = false
        bridge?.registerPluginInstance(BiometricVaultPlugin())
        bridge?.registerPluginInstance(NoyauSecureStorePlugin())
        bridge?.registerPluginInstance(WireGuardLauncherPlugin())
        bridge?.registerPluginInstance(NoyauBillingPlugin())
        bridge?.registerPluginInstance(NoyauLiveWidgetPlugin())
        bridge?.registerPluginInstance(NoyauSocketPlugin())
        bridge?.registerPluginInstance(NoyauBackgroundAlertsPlugin())
        bridge?.registerPluginInstance(NoyauSharePlugin())
        bridge?.registerPluginInstance(NoyauPairingPlugin())
        bridge?.registerPluginInstance(NoyauLiveUiPlugin())

        // Capacitor sets one object as message handler and UI delegate, before this call and before the first page.
        if let webView = webView, let config = bridge?.config,
           let handler = webView.uiDelegate as? WKUIDelegate & WKScriptMessageHandler {
            let frameGuard = NoyauFrameGuard(messageHandler: handler, dialogs: handler, appURLs: [config.serverURL, config.localURL])
            frameGuard.install(on: webView)
            self.frameGuard = frameGuard
        }

        // Hook navigation delegate to trust personal CA and allow offline local fallback
        if let currentDelegate = webView?.navigationDelegate {
            self.originalNavigationDelegate = currentDelegate
            webView?.navigationDelegate = self
        }
    }

    override public func responds(to aSelector: Selector!) -> Bool {
        if super.responds(to: aSelector) { return true }
        return originalNavigationDelegate?.responds(to: aSelector) ?? false
    }

    override public func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let delegate = originalNavigationDelegate, delegate.responds(to: aSelector) {
            return delegate
        }
        return super.forwardingTarget(for: aSelector)
    }

    public func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if NoyauFrameGuard.leavesPreview(navigationAction) { decisionHandler(.cancel); return }
        if let delegate = originalNavigationDelegate,
           delegate.webView?(webView, decidePolicyFor: navigationAction, decisionHandler: decisionHandler) != nil { return }
        decisionHandler(.allow)
    }

    public func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        if NoyauPins.validate(challenge, completionHandler: completionHandler) { return }
        if challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
           let origin = NoyauPinnedHttpHandler.bundledOrigin(),
           challenge.protectionSpace.host.lowercased() == origin.host?.lowercased(),
           challenge.protectionSpace.port == (origin.port ?? 443) {
            NoyauPinnedHttpHandler.validate(challenge, completionHandler: completionHandler)
            return
        }
        if let delegate = originalNavigationDelegate, delegate.responds(to: #selector(WKNavigationDelegate.webView(_:didReceive:completionHandler:))) {
            delegate.webView?(webView, didReceive: challenge, completionHandler: completionHandler)
        } else {
            completionHandler(.performDefaultHandling, nil)
        }
    }

    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let nsError = error as NSError
        // Check if loading remote server failed (not connected, timeout, unreachable)
        if !hasFallenBackToLocal, let origin = NoyauPinnedHttpHandler.bundledOrigin() {
            let failingUrl = (nsError.userInfo[NSURLErrorFailingURLErrorKey] as? URL)
                ?? (nsError.userInfo["NSErrorFailingURLKey"] as? URL)
                ?? webView.url
            let isRemoteServer = failingUrl?.host?.lowercased() == origin.host?.lowercased() || failingUrl == nil
            if isRemoteServer {
                hasFallenBackToLocal = true
                if let localUrl = URL(string: "capacitor://localhost/index.html") {
                    print("[Noyau] Serveur distant injoignable (\(nsError.localizedDescription)), bascule sur le bundle local")
                    _ = webView.load(URLRequest(url: localUrl))
                    return
                }
            }
        }
        if let delegate = originalNavigationDelegate, delegate.responds(to: #selector(WKNavigationDelegate.webView(_:didFailProvisionalNavigation:withError:))) {
            delegate.webView?(webView, didFailProvisionalNavigation: navigation, withError: error)
        }
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if let delegate = originalNavigationDelegate, delegate.responds(to: #selector(WKNavigationDelegate.webView(_:didFail:withError:))) {
            delegate.webView?(webView, didFail: navigation, withError: error)
        }
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let origin = NoyauPinnedHttpHandler.bundledOrigin(), webView.url?.host?.lowercased() == origin.host?.lowercased() {
            hasFallenBackToLocal = false
        }
        if let delegate = originalNavigationDelegate, delegate.responds(to: #selector(WKNavigationDelegate.webView(_:didFinish:))) {
            delegate.webView?(webView, didFinish: navigation)
        }
    }
}

import Foundation
import Security

// Capacitor's documented SSL-pinning hook. Trust is scoped to the bundled Noyau
// origin and its bundled CA; all other hosts keep the system trust store.
@objc(SSLPinningHttpRequestHandlerClass)
public class NoyauPinnedHttpHandler: NSObject, URLSessionTaskDelegate {
    public static func bundledOrigin() -> URL? {
        guard let file = Bundle.main.url(forResource: "native-home", withExtension: "json", subdirectory: "public"),
              let data = try? Data(contentsOf: file),
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let value = json["homeUrl"] as? String, let url = URL(string: value),
              url.scheme == "https", url.host != nil else { return nil }
        return url
    }

    private static func sameOrigin(_ left: URL, _ right: URL) -> Bool {
        left.scheme?.lowercased() == "https" && left.host?.lowercased() == right.host?.lowercased() &&
        (left.port ?? 443) == (right.port ?? 443)
    }

    @objc public class func request(_ options: NSDictionary) {
        guard let call = options["call"] as? CAPPluginCall else { return }
        let config = options["config"] as? InstanceConfiguration
        let method = options["httpMethod"] as? String
        guard let urlString = call.getString("url"), let url = URL(string: urlString) else { call.reject("Invalid URL"); return }
        let pinned = NoyauPins.origin(of: url).flatMap { NoyauPins.pinned($0) } != nil
        guard pinned || bundledOrigin().map({ sameOrigin(url, $0) }) == true else {
            do { try HttpRequestHandler.request(call, method, config) } catch { call.reject(error.localizedDescription) }
            return
        }
        do {
            let params = (call.getObject("params") ?? [:]) as [String: Any]
            let request = try HttpRequestHandler.CapacitorHttpRequestBuilder().setUrl(urlString)
                .setMethod(method ?? call.getString("method", "GET"))
                .setUrlParams(params, call.getBool("shouldEncodeUrlParams", true)).openConnection().build()
            request.setRequestHeaders((call.getObject("headers") ?? [:]) as [String: Any])
            request.setTimeout((call.getDouble("connectTimeout") ?? call.getDouble("readTimeout") ?? 600000.0) / 1000.0)
            if let data = call.options["data"] as? JSValue { try request.setRequestBody(data, call.getString("dataType") ?? "any") }
            let handler = NoyauPinnedHttpHandler()
            let session = URLSession(configuration: .default, delegate: handler, delegateQueue: nil)
            let type = ResponseType(rawValue: call.getString("responseType") ?? "text") ?? .default
            session.dataTask(with: request.getUrlRequest()) { data, response, error in
                defer { session.finishTasksAndInvalidate() }
                if let error = error { call.reject(error.localizedDescription); return }
                guard let response = response as? HTTPURLResponse else { call.reject("Invalid HTTP response"); return }
                HttpRequestHandler.setCookiesFromResponse(response, config)
                call.resolve(HttpRequestHandler.buildResponse(data, response, responseType: type))
            }.resume()
        } catch { call.reject(error.localizedDescription) }
    }

    public func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                           completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        Self.validate(challenge, completionHandler: completionHandler)
    }

    public static func validate(_ challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        // Servers paired over the Wi-Fi: only their pinned key, never the bundled CA or the system store.
        if NoyauPins.validate(challenge, completionHandler: completionHandler) { return }
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let origin = Self.bundledOrigin(), challenge.protectionSpace.host.lowercased() == origin.host?.lowercased(),
              challenge.protectionSpace.port == (origin.port ?? 443), let trust = challenge.protectionSpace.serverTrust,
              let caURL = Bundle.main.url(forResource: "native-home-ca", withExtension: "cer", subdirectory: "public"),
              let data = try? Data(contentsOf: caURL), let ca = SecCertificateCreateWithData(nil, data as CFData),
              SecTrustSetAnchorCertificates(trust, [ca] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
              SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, origin.host! as CFString)) == errSecSuccess,
              SecTrustEvaluateWithError(trust, nil) else { completionHandler(.cancelAuthenticationChallenge, nil); return }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }

    public func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                           newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let url = request.url, let from = task.originalRequest?.url, Self.sameOrigin(url, from) else { completionHandler(nil); return }
        completionHandler(request)
    }
}

@objc(NoyauSocketPlugin)
public class NoyauSocketPlugin: CAPPlugin, CAPBridgedPlugin, URLSessionWebSocketDelegate {
    public let identifier = "NoyauSocketPlugin"
    public let jsName = "NoyauSocket"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "capabilities", returnType: CAPPluginReturnPromise)
    ]
    private var tasks: [String: URLSessionWebSocketTask] = [:]
    private var sessions: [String: URLSession] = [:]
    private let lock = NSLock()
    @objc func connect(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), id.count <= 80, let value = call.getString("url"), let url = URL(string: value),
              url.scheme == "wss", Self.isAppPath(url.path), Self.allowed(url) else { call.reject("Connexion terminal invalide."); return }
        var request = URLRequest(url: url); request.setValue("capacitor://localhost", forHTTPHeaderField: "Origin")
        let session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
        let task = session.webSocketTask(with: request); task.taskDescription = id
        lock.lock(); if tasks[id] != nil { lock.unlock(); session.invalidateAndCancel(); call.reject("Connexion déjà ouverte."); return }
        tasks[id] = task; sessions[id] = session; lock.unlock()
        task.resume(); call.resolve(); receive(task, id: id)
    }
    // Offering this method is how the web app knows that voice and session changes may come this way.
    // `home` is the server built into this app, accepted like a pinned one; empty in a store build.
    @objc func capabilities(_ call: CAPPluginCall) { call.resolve(["home": NoyauPinnedHttpHandler.bundledOrigin()?.absoluteString ?? ""]) }
    // The app's own sockets, the same list as NoyauWebSocket.java.
    private static func isAppPath(_ path: String) -> Bool {
        return path.hasPrefix("/ws/terminal/") || path == "/ws/voice" || path == "/ws/session-changes"
    }
    private static func allowed(_ url: URL) -> Bool {
        if let origin = NoyauPins.origin(of: url), NoyauPins.pinned(origin) != nil { return true }
        guard let home = NoyauPinnedHttpHandler.bundledOrigin() else { return false }
        return url.host?.lowercased() == home.host?.lowercased() && (url.port ?? 443) == (home.port ?? 443)
    }
    private func receive(_ task: URLSessionWebSocketTask, id: String) {
        task.receive { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .success(.string(let text)): self.notifyListeners("socketEvent", data: ["id": id, "type": "message", "data": text]); self.receive(task, id: id)
            case .success(.data(let data)): self.notifyListeners("socketEvent", data: ["id": id, "type": "message", "data": String(data: data, encoding: .utf8) ?? ""]); self.receive(task, id: id)
            case .failure: self.finish(id)
            @unknown default: self.finish(id)
            }
        }
    }
    private func finish(_ id: String) {
        lock.lock(); let task = tasks.removeValue(forKey: id); let session = sessions.removeValue(forKey: id); lock.unlock()
        if task != nil { notifyListeners("socketEvent", data: ["id": id, "type": "close"]); session?.invalidateAndCancel() }
    }
    @objc func send(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let data = call.getString("data") else { call.reject("Message invalide."); return }
        lock.lock(); let task = tasks[id]; lock.unlock(); guard let task = task else { call.reject("Terminal déconnecté."); return }
        // Audio crosses the bridge as base64 (apps/web/src/native-socket.js).
        let message: URLSessionWebSocketTask.Message
        if call.getBool("binary") == true {
            guard let bytes = Data(base64Encoded: data) else { call.reject("Message invalide."); return }
            message = .data(bytes)
        } else { message = .string(data) }
        task.send(message) { error in if let error = error { call.reject(error.localizedDescription) } else { call.resolve() } }
    }
    @objc func close(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("Connexion invalide."); return }
        lock.lock(); let task = tasks[id]; lock.unlock(); task?.cancel(with: .normalClosure, reason: nil); finish(id); call.resolve()
    }
    public func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        NoyauPinnedHttpHandler.validate(challenge, completionHandler: completionHandler)
    }
    public func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocolName: String?) {
        let id = webSocketTask.taskDescription; if let id = id { notifyListeners("socketEvent", data: ["id": id, "type": "open"]) }
    }
    public func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        let id = webSocketTask.taskDescription; if let id = id { finish(id) }
    }
}

// WireGuard declares no URL scheme (its Info.plist only handles .conf files): its App Store page
// always opens and its "Open" button launches the app, unlike the Shortcuts bridge that needed manual setup.
@objc(WireGuardLauncherPlugin)
public class WireGuardLauncherPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WireGuardLauncherPlugin"
    public let jsName = "WireGuardLauncher"
    public let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise)]

    @objc func open(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: "itms-apps://apps.apple.com/app/id1441195209") else {
                call.reject("Fiche WireGuard indisponible."); return
            }
            UIApplication.shared.open(url, options: [:]) { opened in
                if opened { call.resolve() }
                else { call.reject("Impossible d’ouvrir l’App Store sur cet iPhone.") }
            }
        }
    }
}

// Session tokens of the app (src/secure-storage.js) in the Keychain, this device only, readable after the first unlock
// (background alerts run while locked). Same contract as NoyauSecureStorePlugin.java.
@objc(NoyauSecureStorePlugin)
public class NoyauSecureStorePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NoyauSecureStorePlugin"
    public let jsName = "NoyauSecureStore"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]
    private static let service = "com.getnoyau.app.secure-store"

    private func key(_ call: CAPPluginCall) -> String? {
        guard let value = call.getString("key"), (1...80).contains(value.count),
              value.range(of: "^[A-Za-z0-9:._-]+$", options: .regularExpression) != nil else { call.reject("Clé invalide."); return nil }
        return value
    }
    private func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: Self.service, kSecAttrAccount as String: key]
    }
    @objc func get(_ call: CAPPluginCall) {
        guard let key = key(call) else { return }
        var search = query(key); search[kSecReturnData as String] = true; search[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(search as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data, let value = String(data: data, encoding: .utf8) { call.resolve(["value": value]); return }
        if status == errSecSuccess || status == errSecItemNotFound { call.resolve(["value": NSNull()]); return }
        call.reject("Trousseau indisponible (\(status)).")
    }
    @objc func set(_ call: CAPPluginCall) {
        guard let key = key(call) else { return }
        guard let value = call.getString("value"), value.utf8.count <= 64 * 1024 else { call.reject("Valeur invalide."); return }
        let data = Data(value.utf8)
        let attributes: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(query(key) as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound { status = SecItemAdd(query(key).merging(attributes) { $1 } as CFDictionary, nil) }
        if status == errSecSuccess { call.resolve() } else { call.reject("Trousseau indisponible (\(status)).") }
    }
    @objc func remove(_ call: CAPPluginCall) {
        guard let key = key(call) else { return }
        let status = SecItemDelete(query(key) as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound { call.resolve() } else { call.reject("Trousseau indisponible (\(status)).") }
    }
}
