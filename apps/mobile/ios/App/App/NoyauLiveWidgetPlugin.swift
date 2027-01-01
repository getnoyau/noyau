// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif
#if canImport(WidgetKit)
import WidgetKit
#endif

@objc(NoyauLiveWidgetPlugin)
public class NoyauLiveWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NoyauLiveWidgetPlugin"
    public let jsName = "NoyauLiveWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "syncState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopLiveActivity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearState", returnType: CAPPluginReturnPromise),
    ]

    private let appGroupId = "group.com.getnoyau.app"
    // The app rewrites the activity every 5 minutes while it runs: past two missed turns the content is old.
    private static let staleAfter: TimeInterval = 600

    private var imagesFolder: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId)?.appendingPathComponent("project-images", isDirectory: true)
    }

    // One small image per project an agent works in, replaced as a whole so a removed logo disappears.
    private func saveProjectImages(_ images: JSObject) {
        guard let folder = imagesFolder else { return }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var kept = Set<String>()
        for (projectId, value) in images.prefix(8) {
            guard let url = value as? String, url.hasPrefix("data:image/"), url.count < 200_000,
                  let comma = url.firstIndex(of: ","), let data = Data(base64Encoded: String(url[url.index(after: comma)...])) else { continue }
            let name = noyauImageName(projectId)
            try? data.write(to: folder.appendingPathComponent(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            kept.insert(name)
        }
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where !kept.contains(name) {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    @objc func syncState(_ call: CAPPluginCall) {
        let workingCount = call.getInt("workingCount") ?? 0
        let waitingCount = call.getInt("waitingCount") ?? 0
        let totalCount = call.getInt("totalCount") ?? 0
        let topAgentName = call.getString("topAgentName") ?? ""
        let topAgentId = call.getString("topAgentId") ?? ""
        let topEngine = call.getString("topEngine") ?? ""
        let quotaSummary = call.getString("quotaSummary") ?? ""
        let quotaPercent = call.getInt("quotaPercent") ?? -1
        let snapshot = call.getString("snapshot") ?? ""
        let labels = Self.labels(from: snapshot)
        let lang = Self.language(from: snapshot)

        if let images = call.getObject("images") { saveProjectImages(images) }

        if let defaults = UserDefaults(suiteName: appGroupId) {
            defaults.set(workingCount, forKey: "workingCount")
            defaults.set(waitingCount, forKey: "waitingCount")
            defaults.set(totalCount, forKey: "totalCount")
            defaults.set(topAgentName, forKey: "topAgentName")
            defaults.set(topAgentId, forKey: "topAgentId")
            defaults.set(topEngine, forKey: "topEngine")
            defaults.set(quotaSummary, forKey: "quotaSummary")
            // The widget extension decodes this JSON summary (agents, quotas, next tasks, translated labels): no tokens, no server address.
            defaults.set(snapshot, forKey: "widgetSnapshot")
            defaults.set(Date().timeIntervalSince1970, forKey: "updatedAt")
            // The extension's own fallback strings follow the app's language, not only the phone's.
            if let lang { defaults.set(lang, forKey: "widgetLang") }
        }

        #if canImport(WidgetKit)
        if #available(iOS 14.0, *) {
            WidgetCenter.shared.reloadAllTimelines()
        }
        #endif

        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            let state = NoyauAgentsAttributes.ContentState(
                workingCount: workingCount,
                waitingCount: waitingCount,
                totalCount: totalCount,
                topAgentName: topAgentName,
                topAgentId: topAgentId,
                topEngine: topEngine,
                quotaSummary: quotaSummary,
                statusLine: labels["status"],
                quotaPercent: quotaPercent >= 0 ? quotaPercent : nil,
                waitingLabel: labels["waiting"],
                agents: Self.liveAgents(from: snapshot),
                labels: Self.liveLabels(from: snapshot),
                lang: lang,
                at: (Date().timeIntervalSince1970 * 1000).rounded()
            ).fitted()
            Task {
                let active = workingCount > 0 || waitingCount > 0
                // Ended or dismissed activities stay listed for a while (e.g. after an app update): updating them shows nothing, so start a fresh one.
                let all = Activity<NoyauAgentsAttributes>.activities
                let existing = all.first { $0.activityState == .active || $0.activityState == .stale }
                for dead in all where dead.id != existing?.id && dead.activityState != .ended && dead.activityState != .dismissed {
                    await dead.end(nil, dismissalPolicy: .immediate)
                }
                if !active {
                    if let existing {
                        await existing.end(ActivityContent(state: state, staleDate: nil), dismissalPolicy: .immediate)
                    }
                    call.resolve(["live": false, "widgetSynced": true])
                    return
                }
                if let existing {
                    await existing.update(ActivityContent(state: state, staleDate: Date().addingTimeInterval(Self.staleAfter)))
                    call.resolve(["live": true, "updated": true, "widgetSynced": true])
                    return
                }
                guard ActivityAuthorizationInfo().areActivitiesEnabled else {
                    call.resolve(["live": false, "permissionDenied": true, "widgetSynced": true])
                    return
                }
                do {
                    _ = try Activity.request(
                        attributes: NoyauAgentsAttributes(workspaceLabel: "Noyau"),
                        content: ActivityContent(state: state, staleDate: Date().addingTimeInterval(Self.staleAfter)),
                        pushType: nil
                    )
                    call.resolve(["live": true, "started": true, "widgetSynced": true])
                } catch {
                    call.resolve(["live": false, "error": error.localizedDescription, "widgetSynced": true])
                }
            }
            return
        }
        #endif

        call.resolve(["live": false, "widgetSynced": true])
    }

    // Signing out: nothing about the agents stays on the home screen or the lock screen.
    @objc func clearState(_ call: CAPPluginCall) {
        if let defaults = UserDefaults(suiteName: appGroupId) {
            for key in ["workingCount", "waitingCount", "totalCount", "topAgentName", "topAgentId", "topEngine", "quotaSummary", "widgetSnapshot", "updatedAt", "widgetTab"] {
                defaults.removeObject(forKey: key)
            }
        }
        if let folder = imagesFolder { try? FileManager.default.removeItem(at: folder) }
        #if canImport(WidgetKit)
        if #available(iOS 14.0, *) {
            WidgetCenter.shared.reloadAllTimelines()
        }
        #endif
        stopLiveActivity(call)
    }

    private static func json(_ snapshot: String) -> [String: Any] {
        guard let data = snapshot.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return json
    }

    private static func language(from snapshot: String) -> String? {
        guard let lang = json(snapshot)["lang"] as? String, !lang.isEmpty else { return nil }
        return lang
    }

    #if canImport(ActivityKit)
    // The lock screen keeps to the agents that need a look: waiting first, then working (the app already ranks them), at most three.
    @available(iOS 16.2, *)
    private static func liveAgents(from snapshot: String) -> [NoyauAgentsAttributes.LiveAgent]? {
        struct Payload: Decodable { var agents: [NoyauAgentsAttributes.LiveAgent]? }
        guard let data = snapshot.data(using: .utf8), let payload = try? JSONDecoder().decode(Payload.self, from: data) else { return nil }
        let active = (payload.agents ?? []).filter { $0.state == "waiting" || $0.state == "working" }
        return Array(active.prefix(3))
    }
    #endif

    // Only the strings the Live Activity draws: its payload must stay well under ActivityKit's 4 KB.
    private static func liveLabels(from snapshot: String) -> [String: String]? {
        guard let labels = json(snapshot)["labels"] as? [String: Any] else { return nil }
        let keys = ["headline", "waiting", "working", "waitingState", "reply", "moreAgents", "asOf"]
        var result: [String: String] = [:]
        for key in keys { if let value = labels[key] as? String, !value.isEmpty { result[key] = value } }
        return result
    }

    private static func labels(from snapshot: String) -> [String: String] {
        guard let data = snapshot.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        let labels = json["labels"] as? [String: Any] ?? [:]
        let agents = json["agents"] as? [[String: Any]] ?? []
        var parts: [String] = []
        if let headline = labels["headline"] as? String, !headline.isEmpty { parts.append(headline) }
        let counts = json["counts"] as? [String: Any] ?? [:]
        if (counts["waiting"] as? Int ?? 0) > 0, let waiting = labels["waiting"] as? String { parts.append(waiting) }
        if let engine = agents.first?["engine"] as? String, !engine.isEmpty { parts.append(engine) }
        var result = ["status": parts.joined(separator: " · ")]
        if let waiting = labels["waiting"] as? String { result["waiting"] = waiting }
        return result
    }

    @objc func stopLiveActivity(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            Task {
                for activity in Activity<NoyauAgentsAttributes>.activities {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
                call.resolve(["stopped": true])
            }
            return
        }
        #endif
        call.resolve(["stopped": true])
    }
}
