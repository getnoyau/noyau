// SPDX-License-Identifier: AGPL-3.0-only
// Compiled into both the app and the widget extension: the Live Activity payload must match on each side.
import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

#if canImport(ActivityKit)
@available(iOS 16.2, *)
public struct NoyauAgentsAttributes: ActivityAttributes {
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
    }

    public var workspaceLabel: String
}
#endif
