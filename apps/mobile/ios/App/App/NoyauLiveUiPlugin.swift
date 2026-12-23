// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import CryptoKit
import Foundation
import UIKit

// Live interface (shared/native-ui.js): the web UI downloaded from the user's server, sha256-checked by the app, lives in
// Library/NoCloud/ionic_built_snapshots/<name>, where Capacitor's WebView plugin looks for a persisted base path.
// This plugin adds what that plugin lacks: the store profile of the binary and a start watchdog. A UI loaded with
// arm() must call ready() within the timeout, else the previous UI that started comes back, then the bundled one.
// Only HTML/JS/CSS is ever loaded this way; no native code is downloaded (App Store 2.5.2).
// Nothing downloaded is loaded unless signed by the server key the bundled UI pinned (verified(_:)).
@objc(NoyauLiveUiPlugin)
public class NoyauLiveUiPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NoyauLiveUiPlugin"
    public let jsName = "NoyauLiveUi"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "arm", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ready", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reset", returnType: CAPPluginReturnPromise)
    ]
    // Native level of this binary: NATIVE_UI_API in shared/native-ui.js.
    static let api = 3
    private static let failedKey = "noyau.liveUi.failed"
    private static let publicKeyKey = "noyau.liveUi.publicKey"
    static let signatureFile = ".noyau-ui-signature"
    private var trialPath: String?
    private var fallbackPath: String?
    private var generation = 0

    static func snapshotsRoot() -> URL {
        let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        return library.appendingPathComponent("NoCloud", isDirectory: true).appendingPathComponent("ionic_built_snapshots", isDirectory: true)
    }

    // A complete downloaded UI: a direct child of the snapshots folder with its index.html.
    static func isSnapshot(_ path: String) -> Bool {
        let url = URL(fileURLWithPath: path, isDirectory: true).standardizedFileURL
        guard url.deletingLastPathComponent().path == snapshotsRoot().standardizedFileURL.path else { return false }
        return FileManager.default.fileExists(atPath: url.appendingPathComponent("index.html").path)
    }

    static func pinnedKey() -> String { UserDefaults.standard.string(forKey: publicKeyKey) ?? "" }

    static func publicKey(_ base64: String) -> P256.Signing.PublicKey? {
        guard let der = Data(base64Encoded: base64) else { return nil }
        return try? P256.Signing.PublicKey(derRepresentation: der)
    }

    static func validPath(_ path: String) -> Bool {
        if path.isEmpty || path.count > 240 || path.hasPrefix("/") { return false }
        return path.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { part in
            part != "." && part != ".." && part.range(of: "^[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*$", options: .regularExpression) != nil
        }
    }

    // A downloaded UI that may be loaded (shared/native-ui.js, uiSignatureFile): complete, signed by the pinned key
    // (ECDSA P-256, SHA-256) over its file list, and every listed file of the signed size and sha256.
    static func verified(_ path: String) -> Bool {
        guard isSnapshot(path), let key = publicKey(pinnedKey()) else { return false }
        let folder = URL(fileURLWithPath: path, isDirectory: true).standardizedFileURL
        let signed = folder.appendingPathComponent(signatureFile)
        guard let size = (try? FileManager.default.attributesOfItem(atPath: signed.path))?[.size] as? Int, size <= 2 * 1024 * 1024,
              let content = try? Data(contentsOf: signed), let newline = content.firstIndex(of: 0x0A),
              let hex = String(data: content[content.startIndex..<newline], encoding: .ascii), let der = hexData(hex),
              let signature = try? P256.Signing.ECDSASignature(derRepresentation: der) else { return false }
        let payload = content[content.index(after: newline)...]
        guard key.isValidSignature(signature, for: payload), let text = String(data: payload, encoding: .utf8) else { return false }
        let header = "noyau-ui-signature-v1\n"
        guard text.hasPrefix(header), text.hasSuffix("\n") else { return false }
        let body = text.dropFirst(header.count).dropLast()
        guard !body.isEmpty else { return false }
        var index = false
        for line in body.split(separator: "\n", omittingEmptySubsequences: false) {
            let fields = line.split(separator: "\0", omittingEmptySubsequences: false).map(String.init)
            guard fields.count == 3, validPath(fields[0]), fields[1].range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
                  fields[2].range(of: "^[0-9]{1,9}$", options: .regularExpression) != nil, let expected = Int(fields[2]) else { return false }
            let file = folder.appendingPathComponent(fields[0]).standardizedFileURL
            guard file.path.hasPrefix(folder.path + "/"),
                  let data = try? Data(contentsOf: file, options: .mappedIfSafe), data.count == expected,
                  SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == fields[1] else { return false }
            if fields[0] == "index.html" { index = true }
        }
        return index
    }

    private static func hexData(_ text: String) -> Data? {
        guard !text.isEmpty, text.count % 2 == 0, text.count <= 400, text.range(of: "^[a-f0-9]+$", options: .regularExpression) != nil else { return nil }
        var data = Data(capacity: text.count / 2)
        var cursor = text.startIndex
        while cursor < text.endIndex {
            let next = text.index(cursor, offsetBy: 2)
            guard let byte = UInt8(text[cursor..<next], radix: 16) else { return nil }
            data.append(byte)
            cursor = next
        }
        return data
    }

    static func bundledPath() -> String? { Bundle.main.url(forResource: "public", withExtension: nil)?.path }

    // Written by scripts/build-mobile.mjs: { store, noyauHome, iosAppId }.
    static func profile() -> [String: Any] {
        guard let file = Bundle.main.url(forResource: "native-profile", withExtension: "json", subdirectory: "public"),
              let data = try? Data(contentsOf: file),
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return [:] }
        var profile: [String: Any] = [:]
        if let store = json["store"] as? Bool { profile["store"] = store }
        if let home = json["noyauHome"] as? Bool { profile["noyauHome"] = home }
        if let appId = json["iosAppId"] as? String, appId.count <= 12, appId.allSatisfy(\.isNumber) { profile["iosAppId"] = appId }
        return profile
    }

    private var controller: CAPBridgeViewController? { bridge?.viewController as? CAPBridgeViewController }

    @objc func info(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let path = self.controller?.getServerBasePath() ?? ""
            call.resolve([
                "api": Self.api,
                "platform": "ios",
                "instance": NoyauPinnedHttpHandler.bundledOrigin() != nil,
                "root": Self.snapshotsRoot().path,
                "path": path,
                "bundled": !Self.isSnapshot(path),
                "framesIsolated": (self.controller as? NoyauBridgeViewController)?.framesIsolated ?? false,
                "trial": self.trialPath ?? "",
                "failed": UserDefaults.standard.stringArray(forKey: Self.failedKey) ?? [],
                "publicKey": Self.pinnedKey(),
                "profile": Self.profile(),
                "appVersion": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
            ])
        }
    }

    // Called right before WebView.setServerBasePath(path).
    @objc func arm(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), Self.isSnapshot(path) else { call.reject("Interface téléchargée introuvable."); return }
        guard Self.verified(path) else { call.reject("Signature de l'interface refusée.", "signature"); return }
        let timeout = min(max(call.getInt("timeoutMs") ?? 20000, 5000), 120000)
        DispatchQueue.main.async {
            let current = self.controller?.getServerBasePath() ?? ""
            self.start(path, fallback: Self.isSnapshot(current) && current != path ? current : nil, timeout: timeout)
            call.resolve()
        }
    }

    // Only the bundled UI pins the server key: a downloaded UI cannot vouch for the next one.
    @objc func pin(_ call: CAPPluginCall) {
        let key = call.getString("publicKey") ?? ""
        DispatchQueue.main.async {
            if Self.isSnapshot(self.controller?.getServerBasePath() ?? "") { call.reject("Clé épinglée seulement depuis l'interface de l'app."); return }
            guard Self.publicKey(key) != nil else { call.reject("Clé publique invalide."); return }
            UserDefaults.standard.set(key, forKey: Self.publicKeyKey)
            call.resolve()
        }
    }

    // Back to the bundled UI, always safe: used when the paired server's key changed.
    @objc func reset(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.generation += 1
            self.trialPath = nil
            self.fallbackPath = nil
            KeyValueStore.standard["serverBasePath"] = nil as String?
            if let bundled = Self.bundledPath() { self.controller?.setServerBasePath(path: bundled) }
            call.resolve()
        }
    }

    @objc func ready(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.generation += 1
            self.trialPath = nil
            self.fallbackPath = nil
            call.resolve()
        }
    }

    private func start(_ path: String, fallback: String?, timeout: Int) {
        generation += 1
        trialPath = path
        fallbackPath = fallback
        watch(generation, timeout: timeout)
    }

    // Suspended apps do not run the page: the clock only counts while the app is in the foreground.
    private func watch(_ token: Int, timeout: Int) {
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(timeout)) { [weak self] in
            guard let self = self, self.generation == token, let failed = self.trialPath else { return }
            if UIApplication.shared.applicationState != .active { self.watch(token, timeout: timeout); return }
            self.rollback(from: failed, timeout: timeout)
        }
    }

    private func rollback(from failed: String, timeout: Int) {
        let name = URL(fileURLWithPath: failed).lastPathComponent
        var list = UserDefaults.standard.stringArray(forKey: Self.failedKey) ?? []
        if !list.contains(name) { list.append(name) }
        UserDefaults.standard.set(Array(list.suffix(20)), forKey: Self.failedKey)
        CAPLog.print("[Noyau] Interface \(name) non démarrée : retour à la précédente.")
        if let previous = fallbackPath, Self.verified(previous) {
            KeyValueStore.standard["serverBasePath"] = previous
            start(previous, fallback: nil, timeout: timeout)
            controller?.setServerBasePath(path: previous)
            return
        }
        generation += 1
        trialPath = nil
        fallbackPath = nil
        KeyValueStore.standard["serverBasePath"] = nil as String?
        if let bundled = Self.bundledPath() { controller?.setServerBasePath(path: bundled) }
    }
}
