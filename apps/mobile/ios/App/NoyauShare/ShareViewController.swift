// SPDX-License-Identifier: AGPL-3.0-only
import UIKit
import UniformTypeIdentifiers

// "Share to Noyau": copies what was shared into the App Group, then opens Noyau to pick the agent (NoyauSharePlugin).
@objc(ShareViewController)
class ShareViewController: UIViewController {
    private static let appGroup = "group.com.getnoyau.app"
    private static let maxFiles = 20
    private static let maxFileBytes: Int64 = 500 * 1024 * 1024
    private let label = UILabel()
    private let lock = NSLock()
    private var files: [[String: Any]] = []
    private var texts: [String] = []
    private var url = ""
    private var started = false
    private let french = Locale.preferredLanguages.first?.hasPrefix("fr") ?? false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 8 / 255, green: 11 / 255, blue: 10 / 255, alpha: 0.92)
        label.translatesAutoresizingMaskIntoConstraints = false
        label.textColor = .white
        label.font = .preferredFont(forTextStyle: .headline)
        label.numberOfLines = 0
        label.textAlignment = .center
        label.text = french ? "Envoi vers Noyau…" : "Sending to Noyau…"
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        collect()
    }

    private func collect() {
        guard let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup)?.appendingPathComponent("Shares", isDirectory: true) else {
            return fail()
        }
        let id = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        let dir = base.appendingPathComponent(id, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        let subject = items.compactMap { $0.attributedTitle?.string ?? $0.attributedContentText?.string }.first ?? ""
        let group = DispatchGroup()
        var index = 0
        for provider in items.flatMap({ $0.attachments ?? [] }) {
            let types = provider.registeredTypeIdentifiers
            let isFile = types.contains(UTType.fileURL.identifier) || types.contains { UTType($0)?.conforms(to: .image) == true || UTType($0)?.conforms(to: .audiovisualContent) == true || UTType($0)?.conforms(to: .pdf) == true }
            let hasText = !isFile && provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier)
            let hasUrl = !isFile && provider.hasItemConformingToTypeIdentifier(UTType.url.identifier)
            if hasText {
                group.enter()
                provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) { [weak self] item, _ in
                    defer { group.leave() }
                    let text = (item as? String) ?? ((item as? Data).flatMap { String(data: $0, encoding: .utf8) }) ?? ""
                    self?.locked { self?.texts.append(text) }
                }
            }
            if hasUrl {
                group.enter()
                provider.loadItem(forTypeIdentifier: UTType.url.identifier) { [weak self] item, _ in
                    defer { group.leave() }
                    let link = (item as? URL) ?? (item as? String).flatMap { URL(string: $0) }
                    if let link, ["http", "https"].contains(link.scheme?.lowercased() ?? "") {
                        self?.locked {
                            if self?.url.isEmpty == true { self?.url = link.absoluteString }
                            else { self?.texts.append(link.absoluteString) }
                        }
                    }
                }
            }
            if !hasText, !hasUrl, let type = types.first(where: { UTType($0)?.conforms(to: .data) == true || UTType($0)?.conforms(to: .package) == true }) ?? types.first {
                index += 1
                let fileId = "f\(index)"
                let copy = index <= Self.maxFiles
                group.enter()
                provider.loadFileRepresentation(forTypeIdentifier: type) { [weak self] source, _ in
                    defer { group.leave() }
                    self?.store(source: source, provider: provider, type: type, fileId: fileId, copy: copy, dir: dir)
                }
            }
        }
        group.notify(queue: .main) { [weak self] in self?.finish(id: id, dir: dir, subject: subject) }
    }

    private func locked(_ body: () -> Void) { lock.lock(); body(); lock.unlock() }

    // The temporary file only lives during this callback: copy it now, without loading it in memory.
    private func store(source: URL?, provider: NSItemProvider, type: String, fileId: String, copy: Bool, dir: URL) {
        var entry: [String: Any] = ["id": fileId, "type": UTType(type)?.preferredMIMEType ?? ""]
        var name = provider.suggestedName ?? source?.lastPathComponent ?? ""
        if let ext = source?.pathExtension, !ext.isEmpty, (name as NSString).pathExtension.isEmpty { name += ".\(ext)" }
        entry["name"] = name
        if let source {
            let size = (try? FileManager.default.attributesOfItem(atPath: source.path)[.size] as? NSNumber)?.int64Value
            if let size { entry["size"] = size }
            if let size, size > Self.maxFileBytes { entry["tooLarge"] = true }
            else if copy {
                do { try FileManager.default.copyItem(at: source, to: dir.appendingPathComponent(fileId)) } catch { return }
            }
        } else if copy { return }
        locked { files.append(entry) }
    }

    private func finish(id: String, dir: URL, subject: String) {
        let text = texts.filter { !$0.isEmpty }.joined(separator: "\n\n")
        let ordered = files.sorted { (Int(($0["id"] as? String ?? "f0").dropFirst()) ?? 0) < (Int(($1["id"] as? String ?? "f0").dropFirst()) ?? 0) }
        guard !ordered.isEmpty || !text.isEmpty || !url.isEmpty else {
            try? FileManager.default.removeItem(at: dir)
            return fail()
        }
        let manifest: [String: Any] = ["id": id, "createdAt": Int64(Date().timeIntervalSince1970 * 1000), "subject": subject, "text": text, "url": url, "files": ordered]
        guard let data = try? JSONSerialization.data(withJSONObject: manifest), (try? data.write(to: dir.appendingPathComponent("manifest.json"), options: .atomic)) != nil else {
            try? FileManager.default.removeItem(at: dir)
            return fail()
        }
        openNoyau(URL(string: "noyau://share?id=\(id)")!) { [weak self] opened in
            guard let self else { return }
            if opened {
                self.extensionContext?.completeRequest(returningItems: nil)
                return
            }
            // The share is saved either way: it waits in Noyau until the app is opened.
            self.label.text = self.french ? "Partage prêt : ouvrez Noyau pour choisir l'agent." : "Share ready: open Noyau to pick the agent."
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { self.extensionContext?.completeRequest(returningItems: nil) }
        }
    }

    // Extensions cannot use UIApplication.shared; the instance is still reachable through the responder chain.
    private func openNoyau(_ link: URL, done: @escaping (Bool) -> Void) {
        var responder: UIResponder? = self
        while let current = responder {
            if let application = current as? UIApplication {
                application.open(link, options: [:]) { opened in DispatchQueue.main.async { done(opened) } }
                return
            }
            responder = current.next
        }
        done(false)
    }

    private func fail() {
        DispatchQueue.main.async {
            self.label.text = self.french ? "Rien à partager avec Noyau." : "Nothing to share with Noyau."
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
                self.extensionContext?.cancelRequest(withError: NSError(domain: "com.getnoyau.app.share", code: 1))
            }
        }
    }
}
