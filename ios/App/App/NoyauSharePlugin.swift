// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import Foundation
import UIKit

// Shares dropped by the NoyauShare extension in the App Group wait there until the founder picks an agent.
@objc(NoyauSharePlugin)
public class NoyauSharePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NoyauSharePlugin"
    public let jsName = "NoyauShare"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getPending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readChunk", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
    ]
    static let appGroup = "group.com.getnoyau.app"
    private static let maxChunk = 4 * 1024 * 1024
    private static let keep: TimeInterval = 30 * 24 * 60 * 60
    private let queue = DispatchQueue(label: "com.getnoyau.app.share")

    private var root: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup)?.appendingPathComponent("Shares", isDirectory: true)
    }

    private static func valid(_ id: String) -> Bool {
        id.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil
    }

    override public func load() {
        NotificationCenter.default.addObserver(self, selector: #selector(changed), name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(openedURL(_:)), name: .capacitorOpenURL, object: nil)
        queue.async { [weak self] in self?.prune() }
    }

    @objc private func changed() { notifyListeners("shareReceived", data: [:], retainUntilConsumed: true) }

    @objc private func openedURL(_ notification: Notification) {
        guard let url = (notification.object as? [String: Any])?["url"] as? URL, url.scheme == "noyau", url.host == "share" else { return }
        changed()
    }

    @objc func getPending(_ call: CAPPluginCall) {
        queue.async { [weak self] in
            var shares: [Any] = []
            if let root = self?.root, let dirs = try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) {
                for dir in dirs {
                    guard let data = try? Data(contentsOf: dir.appendingPathComponent("manifest.json")),
                          let manifest = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
                    shares.append(manifest)
                }
            }
            call.resolve(["shares": shares])
        }
    }

    @objc func readChunk(_ call: CAPPluginCall) {
        let shareId = call.getString("shareId") ?? "", fileId = call.getString("fileId") ?? ""
        let offset = max(0, call.getInt("offset") ?? 0)
        let length = min(Self.maxChunk, max(1, call.getInt("length") ?? Self.maxChunk))
        guard Self.valid(shareId), Self.valid(fileId), let root else { return call.reject("Invalid share file.", "INVALID") }
        queue.async {
            let file = root.appendingPathComponent(shareId, isDirectory: true).appendingPathComponent(fileId)
            do {
                let handle = try FileHandle(forReadingFrom: file)
                defer { try? handle.close() }
                let size = (try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber)?.intValue ?? 0
                try handle.seek(toOffset: UInt64(min(offset, size)))
                let data = handle.readData(ofLength: max(0, min(length, size - offset)))
                call.resolve(["data": data.base64EncodedString(), "eof": offset + data.count >= size])
            } catch {
                call.reject("Shared file is no longer available.", "MISSING")
            }
        }
    }

    @objc func clear(_ call: CAPPluginCall) {
        let shareId = call.getString("shareId") ?? ""
        guard Self.valid(shareId), let root else { return call.reject("Invalid share.", "INVALID") }
        queue.async {
            try? FileManager.default.removeItem(at: root.appendingPathComponent(shareId, isDirectory: true))
            call.resolve()
        }
    }

    private func prune() {
        guard let root, let dirs = try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        for dir in dirs {
            let modified = (try? dir.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? Date()
            let complete = FileManager.default.fileExists(atPath: dir.appendingPathComponent("manifest.json").path)
            if Date().timeIntervalSince(modified) > Self.keep || (!complete && Date().timeIntervalSince(modified) > 3600) {
                try? FileManager.default.removeItem(at: dir)
            }
        }
    }
}
