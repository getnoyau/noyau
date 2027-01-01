// SPDX-License-Identifier: AGPL-3.0-only
// Compiled into both the app and the widget extension: the Live Activity payload must match on each side.
import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

// A project id as a file name, the same on both sides of the app group.
func noyauImageName(_ projectId: String) -> String {
    String(projectId.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" ? $0 : "_" }.prefix(80)) + ".png"
}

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
        // Names the project's image in the app group; the image itself never travels in the payload.
        public var projectId: String?

        public init(id: String, name: String, state: String? = nil, project: String? = nil, task: String? = nil, tool: String? = nil, engine: String? = nil, since: Double? = nil, projectId: String? = nil) {
            self.id = id
            self.name = name
            self.state = state
            self.project = project
            self.task = task
            self.tool = tool
            self.engine = engine
            self.since = since
            self.projectId = projectId
        }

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
        // When the app last wrote this content, in milliseconds.
        public var at: Double?

        // ActivityKit refuses a content past 4 KB. Long texts in a three-byte script can reach it: the extra
        // lines of the other agents go first, then every text is shortened. Room is left for the attributes.
        public func fitted(limit: Int = 3600) -> ContentState {
            var fit = self
            func tooBig() -> Bool { ((try? JSONEncoder().encode(fit))?.count ?? 0) > limit }
            if tooBig() { fit.statusLine = nil }
            for index in stride(from: (fit.agents?.count ?? 0) - 1, through: 1, by: -1) where tooBig() {
                fit.agents?[index].task = nil
                fit.agents?[index].tool = nil
            }
            var length = 48
            while tooBig() && length >= 12 {
                let cut = { (text: String?) in text.map { String($0.prefix(length)) } }
                fit.agents = fit.agents?.map { agent in
                    var short = agent
                    short.name = String(agent.name.prefix(length))
                    short.project = cut(agent.project)
                    short.task = cut(agent.task)
                    short.tool = cut(agent.tool)
                    return short
                }
                fit.labels = fit.labels?.mapValues { String($0.prefix(length)) }
                fit.topAgentName = String(fit.topAgentName.prefix(length))
                fit.waitingLabel = cut(fit.waitingLabel)
                length -= 12
            }
            return fit
        }
    }

    public var workspaceLabel: String
}
#endif
