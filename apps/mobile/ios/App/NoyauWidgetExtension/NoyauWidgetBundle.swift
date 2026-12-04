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
        .description(wt("Your agents, the ones waiting for you, your quotas and next tasks.", "Vos agents, ceux qui attendent une réponse, vos quotas et vos prochaines tâches.", "Tus agentes, los que esperan tu respuesta, tus cuotas y tus próximas tareas.", "Deine Agenten, die auf dich warten, deine Kontingente und nächsten Aufgaben."))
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
private let liveGrey = Color(red: 0.604, green: 0.635, blue: 0.616)

@available(iOS 16.2, *)
extension NoyauAgentsAttributes.ContentState {
    // Strings come translated by the app; the fallbacks only cover activities started by older builds.
    func text(_ key: String, _ en: String, _ fr: String, _ es: String, _ de: String) -> String {
        if let value = labels?[key], !value.isEmpty { return value }
        return wt(en, fr, es, de)
    }

    var liveAgents: [NoyauAgentsAttributes.LiveAgent] { agents ?? [] }
    var lead: NoyauAgentsAttributes.LiveAgent? { liveAgents.first }
    var locale: Locale { lang.flatMap { $0.isEmpty ? nil : Locale(identifier: $0) } ?? widgetLocale() }
    var accent: Color { waitingCount > 0 ? NoyauTheme.orange : NoyauTheme.green }
    var leadURL: URL { agentLink(lead?.id ?? topAgentId) }

    var headline: String {
        text("headline", "\(workingCount) active", "\(workingCount) actif(s)", "\(workingCount) activo(s)", "\(workingCount) aktiv")
    }

    func stateText(_ agent: NoyauAgentsAttributes.LiveAgent) -> String {
        agent.state == "waiting"
            ? text("waitingState", "Waiting for you", "Attend ta réponse", "Espera tu respuesta", "Wartet auf dich")
            : text("working", "Working", "Au travail", "Trabajando", "Arbeitet")
    }

    func stateColor(_ agent: NoyauAgentsAttributes.LiveAgent) -> Color {
        agent.state == "waiting" ? NoyauTheme.orange : NoyauTheme.green
    }

    // "Task or tool · project": what the agent is on, never what was said to it.
    func detailLine(_ agent: NoyauAgentsAttributes.LiveAgent) -> String {
        [agent.detail, agent.project ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

@available(iOS 16.2, *)
struct NoyauLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: NoyauAgentsAttributes.self) { context in
            NoyauLockScreenActivity(state: context.state)
                .activityBackgroundTint(Color(red: 0.05, green: 0.07, blue: 0.06).opacity(0.92))
                .activitySystemActionForegroundColor(NoyauTheme.green)
                .widgetURL(context.state.leadURL)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    NoyauLogo(size: 24, color: context.state.accent)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    LiveCounts(state: context.state)
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(context.state.headline)
                        .font(.headline)
                        .foregroundColor(.white)
                        .lineLimit(1)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        if context.state.liveAgents.isEmpty {
                            LegacyLine(state: context.state)
                        } else {
                            ForEach(context.state.liveAgents.prefix(3), id: \.id) { agent in
                                Link(destination: agentLink(agent.id)) {
                                    LiveAgentRow(agent: agent, state: context.state)
                                }
                            }
                        }
                        QuotaLine(state: context.state)
                    }
                    .environment(\.locale, context.state.locale)
                }
            } compactLeading: {
                NoyauLogo(size: 18, color: context.state.accent)
            } compactTrailing: {
                LiveCounts(state: context.state, compact: true)
            } minimal: {
                NoyauLogo(size: 16, color: context.state.accent)
            }
            .widgetURL(context.state.leadURL)
            .keylineTint(context.state.accent)
        }
    }
}

// Active and waiting counts: green bolt for agents at work, orange hourglass for the ones waiting for an answer.
@available(iOS 16.2, *)
struct LiveCounts: View {
    var state: NoyauAgentsAttributes.ContentState
    var compact = false

    var body: some View {
        HStack(spacing: compact ? 4 : 8) {
            if state.workingCount > 0 || state.waitingCount == 0 {
                HStack(spacing: 2) {
                    Image(systemName: "bolt.fill").font(.system(size: compact ? 9 : 11, weight: .bold))
                    Text("\(state.workingCount)").monospacedDigit()
                }
                .foregroundColor(NoyauTheme.green)
            }
            if state.waitingCount > 0 {
                HStack(spacing: 2) {
                    Image(systemName: "hourglass").font(.system(size: compact ? 9 : 11, weight: .bold))
                    Text("\(state.waitingCount)").monospacedDigit()
                }
                .foregroundColor(NoyauTheme.orange)
            }
        }
        .font(.system(size: compact ? 13 : 15, weight: .bold))
    }
}

@available(iOS 16.2, *)
struct NoyauLockScreenActivity: View {
    var state: NoyauAgentsAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 7) {
                NoyauLogo(size: 20)
                Text("NOYAU")
                    .font(.system(size: 12, weight: .heavy))
                    .tracking(0.6)
                    .foregroundColor(NoyauTheme.green)
                Text(state.headline)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundColor(liveGrey)
                    .lineLimit(1)
                Spacer(minLength: 4)
                LiveCounts(state: state)
            }
            if let lead = state.lead {
                LeadAgentView(agent: lead, state: state)
                ForEach(state.liveAgents.dropFirst().prefix(2), id: \.id) { agent in
                    LiveAgentRow(agent: agent, state: state)
                }
            } else {
                LegacyLine(state: state)
            }
            QuotaLine(state: state)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .environment(\.locale, state.locale)
    }
}

// The agent that needs a look first: big name, what it is on, its state and for how long.
@available(iOS 16.2, *)
struct LeadAgentView: View {
    var agent: NoyauAgentsAttributes.LiveAgent
    var state: NoyauAgentsAttributes.ContentState

    var body: some View {
        HStack(alignment: .center, spacing: 9) {
            Circle().fill(state.stateColor(agent)).frame(width: 9, height: 9)
            VStack(alignment: .leading, spacing: 2) {
                Text(agent.name)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundColor(.white)
                    .lineLimit(1)
                let detail = state.detailLine(agent)
                if !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 12))
                        .foregroundColor(liveGrey)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 2) {
                Text(state.stateText(agent))
                    .font(.system(size: 11, weight: .bold))
                    .foregroundColor(state.stateColor(agent))
                    .lineLimit(1)
                SinceTimer(date: agent.sinceDate, color: liveGrey, size: 11)
            }
        }
    }
}

@available(iOS 16.2, *)
struct LiveAgentRow: View {
    var agent: NoyauAgentsAttributes.LiveAgent
    var state: NoyauAgentsAttributes.ContentState

    var body: some View {
        HStack(spacing: 7) {
            Circle().fill(state.stateColor(agent)).frame(width: 6, height: 6)
            Text(agent.name)
                .font(.system(size: 12, weight: .semibold))
                .foregroundColor(.white)
                .lineLimit(1)
                .layoutPriority(1)
            Text(agent.state == "waiting" ? state.stateText(agent) : state.detailLine(agent))
                .font(.system(size: 12))
                .foregroundColor(agent.state == "waiting" ? NoyauTheme.orange : liveGrey)
                .lineLimit(1)
            Spacer(minLength: 4)
            SinceTimer(date: agent.sinceDate, color: liveGrey, size: 11)
        }
    }
}

// Activities started by a build without the agent list: name and counts, as before.
@available(iOS 16.2, *)
struct LegacyLine: View {
    var state: NoyauAgentsAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(state.topAgentName.isEmpty ? "Noyau" : state.topAgentName)
                .font(.system(size: 16, weight: .semibold))
                .foregroundColor(.white)
                .lineLimit(1)
            Text(state.statusLine ?? wt("\(state.workingCount) active · \(state.waitingCount) waiting", "\(state.workingCount) actif(s) · \(state.waitingCount) en attente", "\(state.workingCount) activo(s) · \(state.waitingCount) en espera", "\(state.workingCount) aktiv · \(state.waitingCount) wartend"))
                .font(.system(size: 12))
                .foregroundColor(liveGrey)
                .lineLimit(1)
        }
    }
}

// Quotas stay a quiet second line.
@available(iOS 16.2, *)
struct QuotaLine: View {
    var state: NoyauAgentsAttributes.ContentState

    var body: some View {
        if !state.quotaSummary.isEmpty {
            HStack(spacing: 8) {
                Text(state.quotaSummary)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(liveGrey)
                    .lineLimit(1)
                if let percent = state.quotaPercent {
                    ActivityQuotaBar(percent: percent).frame(maxWidth: 70)
                }
            }
        }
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
