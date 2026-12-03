// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import WidgetKit
#if canImport(ActivityKit)
import ActivityKit
#endif

struct NoyauStatusWidget: Widget {
    let kind: String = "NoyauStatusWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: NoyauWidgetProvider()) { entry in
            NoyauWidgetView(entry: entry)
        }
        .configurationDisplayName("Noyau")
        .description(wt("Your agents, the ones waiting for you, your quotas and next tasks.", "Vos agents, ceux qui attendent une réponse, vos quotas et vos prochaines tâches."))
        .supportedFamilies(Self.families)
    }

    private static var families: [WidgetFamily] {
        if #available(iOS 16.0, *) {
            return [.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular]
        }
        return [.systemSmall, .systemMedium, .systemLarge]
    }
}

#if canImport(ActivityKit)
@available(iOS 16.2, *)
struct NoyauLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: NoyauAgentsAttributes.self) { context in
            NoyauLockScreenActivity(state: context.state)
                .activityBackgroundTint(Color(red: 0.05, green: 0.07, blue: 0.06).opacity(0.92))
                .activitySystemActionForegroundColor(NoyauTheme.green)
                .widgetURL(agentLink(context.state.topAgentId))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        NoyauLogo(size: 18)
                        Text(context.state.topAgentName.isEmpty ? "Noyau" : context.state.topAgentName)
                            .font(.headline)
                            .lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    HStack(spacing: 6) {
                        Label("\(context.state.workingCount)", systemImage: "bolt.fill").foregroundColor(NoyauTheme.green)
                        Label("\(context.state.waitingCount)", systemImage: "hourglass").foregroundColor(NoyauTheme.orange)
                    }
                    .font(.subheadline.weight(.semibold))
                    .labelStyle(.titleAndIcon)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        if !context.state.quotaSummary.isEmpty {
                            Text(context.state.quotaSummary).font(.caption).foregroundColor(.secondary)
                        }
                        if let percent = context.state.quotaPercent {
                            ActivityQuotaBar(percent: percent)
                        }
                    }
                }
            } compactLeading: {
                NoyauLogo(size: 16)
            } compactTrailing: {
                Text("\(context.state.workingCount + context.state.waitingCount)")
                    .font(.caption.weight(.bold))
                    .foregroundColor(context.state.waitingCount > 0 ? NoyauTheme.orange : NoyauTheme.green)
            } minimal: {
                NoyauLogo(size: 14, color: context.state.waitingCount > 0 ? NoyauTheme.orange : NoyauTheme.green)
            }
            .widgetURL(agentLink(context.state.topAgentId))
            .keylineTint(NoyauTheme.green)
        }
    }
}

@available(iOS 16.2, *)
struct NoyauLockScreenActivity: View {
    var state: NoyauAgentsAttributes.ContentState

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            NoyauLogo(size: 30)
            VStack(alignment: .leading, spacing: 4) {
                Text(state.topAgentName.isEmpty ? "Noyau" : state.topAgentName)
                    .font(.headline)
                    .foregroundColor(.white)
                    .lineLimit(1)
                Text(state.statusLine ?? wt("\(state.workingCount) active · \(state.waitingCount) waiting", "\(state.workingCount) actif(s) · \(state.waitingCount) en attente") + (state.topEngine.isEmpty ? "" : " · \(state.topEngine)"))
                    .font(.caption)
                    .foregroundColor(Color(red: 0.604, green: 0.635, blue: 0.616))
                    .lineLimit(1)
                if !state.quotaSummary.isEmpty {
                    Text(state.quotaSummary)
                        .font(.caption2.weight(.semibold))
                        .foregroundColor(NoyauTheme.green)
                }
                if let percent = state.quotaPercent {
                    ActivityQuotaBar(percent: percent)
                }
            }
            Spacer(minLength: 0)
            if state.waitingCount > 0 {
                WaitingBadge(count: state.waitingCount)
            }
        }
        .padding(14)
    }
}

struct ActivityQuotaBar: View {
    var percent: Int

    var body: some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.12))
                Capsule().fill(NoyauTheme.green).frame(width: max(4, proxy.size.width * CGFloat(min(max(percent, 0), 100)) / 100))
            }
        }
        .frame(height: 4)
    }
}
#endif

@main
struct NoyauWidgetBundle: WidgetBundle {
    var body: some Widget {
        NoyauStatusWidget()
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            NoyauLiveActivityWidget()
        }
        #endif
    }
}
