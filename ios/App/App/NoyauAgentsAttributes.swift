// SPDX-License-Identifier: AGPL-3.0-only
// Compiled into both the app and the widget extension: the Live Activity payload must match on each side.
import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

#if canImport(ActivityKit)
@available(iOS 16.2, *)
public struct NoyauAgentsAttributes: ActivityAttributes {
    // One active agent as the lock screen shows it: titles only, never message content.
    public struct LiveAgent: Codable, Hashable {
        public var id: String
        public var name: String
        public var state: String?
        public var project: String?
        public var task: String?
        public var tool: String?
        public var engine: String?
        // Milliseconds since 1970, as the app sends it.
        public var since: Double?

        public var sinceDate: Date? { since.map { Date(timeIntervalSince1970: $0 / 1000) } }
        public var detail: String {
            for text in [task, tool, engine] { if let text, !text.isEmpty { return text } }
            return ""
        }
    }

    public struct ContentState: Codable, Hashable {
        public var workingCount: Int
        public var waitingCount: Int
        public var totalCount: Int
        public var topAgentName: String
        public var topAgentId: String
        public var topEngine: String
        public var quotaSummary: String
        // Optional so activities started by older builds still decode.
        public var statusLine: String?
        public var quotaPercent: Int?
        public var waitingLabel: String?
        public var agents: [LiveAgent]?
        // Already translated by the app, in the app's language.
        public var labels: [String: String]?
        public var lang: String?
    }

    public var workspaceLabel: String
}
#endif
