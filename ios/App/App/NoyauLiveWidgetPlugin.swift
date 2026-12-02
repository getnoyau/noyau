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
    ]

    private let appGroupId = "group.com.getnoyau.app"

    @objc func syncState(_ call: CAPPluginCall) {
        let workingCount = call.getInt("workingCount") ?? 0
        let waitingCount = call.getInt("waitingCount") ?? 0
        let totalCount = call.getInt("totalCount") ?? 0
        let topAgentName = call.getString("topAgentName") ?? ""
        let topAgentId = call.getString("topAgentId") ?? ""
        let topEngine = call.getString("topEngine") ?? ""
        let quotaSummary = call.getString("quotaSummary") ?? ""

        if let defaults = UserDefaults(suiteName: appGroupId) {
            defaults.set(workingCount, forKey: "workingCount")
            defaults.set(waitingCount, forKey: "waitingCount")
            defaults.set(totalCount, forKey: "totalCount")
            defaults.set(topAgentName, forKey: "topAgentName")
            defaults.set(topAgentId, forKey: "topAgentId")
            defaults.set(topEngine, forKey: "topEngine")
            defaults.set(quotaSummary, forKey: "quotaSummary")
            defaults.set(Date().timeIntervalSince1970, forKey: "updatedAt")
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
                quotaSummary: quotaSummary
            )
            Task {
                let active = workingCount > 0 || waitingCount > 0
                let existing = Activity<NoyauAgentsAttributes>.activities.first
                if !active {
                    if let existing {
                        await existing.end(ActivityContent(state: state, staleDate: nil), dismissalPolicy: .immediate)
                    }
                    call.resolve(["live": false, "widgetSynced": true])
                    return
                }
                if let existing {
                    await existing.update(ActivityContent(state: state, staleDate: Date().addingTimeInterval(1800)))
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
                        content: ActivityContent(state: state, staleDate: Date().addingTimeInterval(1800)),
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
