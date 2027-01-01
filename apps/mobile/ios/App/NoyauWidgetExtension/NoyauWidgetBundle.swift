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
    var isWaiting: Bool { waitingCount > 0 }
    var accent: Color { isWaiting ? NoyauTheme.orange : NoyauTheme.green }
    var leadURL: URL { agentLink(lead?.id ?? topAgentId) }
    var others: Int { max(0, workingCount + waitingCount - 1) }

    // Activities started by an older build carry no agent list: the top agent stands for it.
    var leadAgent: NoyauAgentsAttributes.LiveAgent {
        lead ?? NoyauAgentsAttributes.LiveAgent(id: topAgentId, name: topAgentName.isEmpty ? "Noyau" : topAgentName, state: isWaiting ? "waiting" : "working", engine: topEngine)
    }

    var reply: String { text("reply", "Reply", "Répondre", "Responder", "Antworten") }

    func stateText(_ agent: NoyauAgentsAttributes.LiveAgent) -> String {
        agent.state == "waiting"
            ? text("waitingState", "Waiting for you", "Attend ta réponse", "Espera tu respuesta", "Wartet auf dich")
            : text("working", "Working", "Au travail", "Trabajando", "Arbeitet")
    }

    func stateColor(_ agent: NoyauAgentsAttributes.LiveAgent) -> Color {
        agent.state == "waiting" ? NoyauTheme.orange : NoyauTheme.green
    }

    // What the agent is on, never what was said to it.
    func doing(_ agent: NoyauAgentsAttributes.LiveAgent, stale: Bool = false) -> String {
        // Old content never asks for an answer: it may have been given since.
        if stale && agent.state == "waiting" { return agent.detail.isEmpty ? (agent.project ?? "") : agent.detail }
        if agent.state == "waiting" { return stateText(agent) }
        let detail = agent.detail
        return detail.isEmpty ? (agent.project ?? stateText(agent)) : detail
    }

    var faces: [String] { liveAgents.map { face($0) } }
    func face(_ agent: NoyauAgentsAttributes.LiveAgent) -> String { agent.project.flatMap { $0.isEmpty ? nil : $0 } ?? agent.name }

    var othersText: String? {
        guard others > 0 else { return nil }
        if let value = labels?["moreAgents"], !value.isEmpty { return value.replacingOccurrences(of: "{0}", with: String(others)) }
        return wt("\(others) more", "\(others) autre(s)", "\(others) más", "\(others) weitere")
    }

    // "19:14": the hour the content was written, in the fewest characters.
    var shortTime: String? {
        at.map { Date(timeIntervalSince1970: $0 / 1000).formatted(Date.FormatStyle.dateTime.hour(.defaultDigits(amPM: .omitted)).minute().locale(locale)) }
    }

    // Said instead of a timer once the content is old: the app has not been able to refresh it.
    var asOfText: String {
        guard let at else { return wt("Not up to date", "Pas à jour", "Sin actualizar", "Nicht aktuell") }
        let time = Date(timeIntervalSince1970: at / 1000).formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale))
        if let value = labels?["asOf"], !value.isEmpty { return value.replacingOccurrences(of: "{0}", with: time) }
        return wt("as of \(time)", "à \(time)", "a las \(time)", "Stand \(time)")
    }
}

@available(iOS 16.2, *)
struct NoyauLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: NoyauAgentsAttributes.self) { context in
            NoyauActivityContent(state: context.state, stale: context.isStale)
                .environment(\.locale, context.state.locale)
                .environment(\.colorScheme, .dark)
                .activityBackgroundTint(NoyauTheme.tile.opacity(0.93))
                .activitySystemActionForegroundColor(NoyauTheme.green)
                .widgetURL(context.state.leadURL)
        } dynamicIsland: { context in
            let state = context.state
            let stale = context.isStale
            let lead = state.leadAgent
            return DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) {
                    LiveAgentList(state: state, stale: stale)
                        .padding(.horizontal, 7)
                        .environment(\.locale, state.locale)
                }
            } compactLeading: {
                ProjectAvatar(projectId: lead.projectId, name: state.face(lead), ring: stale ? NoyauTheme.grey : state.stateColor(lead), size: 24, among: state.faces)
            } compactTrailing: {
                LiveTime(state: state, agent: lead, stale: stale, color: state.stateColor(lead), size: 14, short: true)
            } minimal: {
                NoyauLogo(size: 22, color: stale ? NoyauTheme.grey : state.accent)
            }
            .widgetURL(state.leadURL)
            .keylineTint(stale ? NoyauTheme.grey : state.accent)
        }
        .noyauSmallFamily()
    }
}

// CarPlay and the Watch draw the small family when the activity offers one (iOS 18), else the compact island views.
@available(iOS 16.2, *)
extension WidgetConfiguration {
    func noyauSmallFamily() -> some WidgetConfiguration {
        if #available(iOS 18.0, *) {
            return supplementalActivityFamilies([.small])
        } else {
            return self
        }
    }
}

@available(iOS 16.2, *)
struct NoyauActivityContent: View {
    var state: NoyauAgentsAttributes.ContentState
    var stale: Bool

    var body: some View {
        if #available(iOS 18.0, *) {
            NoyauFamilyContent(state: state, stale: stale)
        } else {
            NoyauLockScreenActivity(state: state, stale: stale)
        }
    }
}

@available(iOS 18.0, *)
struct NoyauFamilyContent: View {
    var state: NoyauAgentsAttributes.ContentState
    var stale: Bool
    @Environment(\.activityFamily) private var family

    var body: some View {
        if family == .small {
            NoyauSmallActivity(state: state, stale: stale)
        } else {
            NoyauLockScreenActivity(state: state, stale: stale)
        }
    }
}

// Read in one second: whose project, which agent, working or waiting, since when.
@available(iOS 16.2, *)
struct NoyauSmallActivity: View {
    var state: NoyauAgentsAttributes.ContentState
    var stale: Bool

    var body: some View {
        let lead = state.leadAgent
        let color = stale ? NoyauTheme.grey : state.stateColor(lead)
        HStack(spacing: 9) {
            ProjectAvatar(projectId: lead.projectId, name: state.face(lead), ring: color, size: 42, among: state.faces)
            VStack(alignment: .leading, spacing: 1) {
                Text(lead.name)
                    .font(.system(size: 16, weight: .bold))
                    .foregroundColor(.white)
                    .lineLimit(1)
                Text([stale ? state.asOfText : state.stateText(lead), lead.state == "waiting" ? nil : state.othersText].compactMap { $0 }.joined(separator: ", "))
                    .font(.system(size: 12))
                    .foregroundColor(color)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            Spacer(minLength: 0)
            if !stale { ElapsedText(since: lead.sinceDate, color: color, size: 16) }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 12)
    }
}

// The running time, "Reply" when the agent waits and there is no room for both, nothing once the content is old.
@available(iOS 16.2, *)
struct LiveTime: View {
    var state: NoyauAgentsAttributes.ContentState
    var agent: NoyauAgentsAttributes.LiveAgent
    var stale: Bool
    var color: Color
    var size: CGFloat
    var short = false

    var body: some View {
        if stale {
            // Beside the island only the hour fits; without one, nothing rather than dots.
            if let text = short ? state.shortTime : state.asOfText {
                Text(text)
                    .font(.system(size: size - 1, weight: .semibold))
                    .monospacedDigit()
                    .foregroundColor(NoyauTheme.grey)
                    .lineLimit(1)
                    .fixedSize()
            }
        } else if agent.state == "waiting" {
            Text(state.reply)
                .font(.system(size: size, weight: .semibold))
                .foregroundColor(color)
                .lineLimit(1)
        } else {
            ElapsedText(since: agent.sinceDate, color: color, size: size)
        }
    }
}

// The agent that needs a look first, then up to two others, one line each.
@available(iOS 16.2, *)
struct LiveAgentList: View {
    var state: NoyauAgentsAttributes.ContentState
    var stale: Bool

    var body: some View {
        let lead = state.leadAgent
        let color = stale ? NoyauTheme.grey : state.stateColor(lead)
        VStack(alignment: .leading, spacing: 0) {
            Link(destination: agentLink(lead.id)) {
                HStack(spacing: 10) {
                    ProjectAvatar(projectId: lead.projectId, name: state.face(lead), ring: color, size: 40, among: state.faces)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(lead.name)
                            .font(.system(size: 16, weight: .bold))
                            .foregroundColor(.white)
                            .lineLimit(1)
                        Text(state.doing(lead, stale: stale))
                            .font(.system(size: 13))
                            .foregroundColor(NoyauTheme.grey)
                            .lineLimit(1)
                    }
                    .privacySensitive()
                    Spacer(minLength: 6)
                    LiveTime(state: state, agent: lead, stale: stale, color: color, size: 16)
                }
            }
            ForEach(Array(state.liveAgents.dropFirst().prefix(2).enumerated()), id: \.element.id) { index, agent in
                Link(destination: agentLink(agent.id)) {
                    HStack(spacing: 10) {
                        ProjectAvatar(projectId: agent.projectId, name: state.face(agent), ring: stale ? NoyauTheme.grey : state.stateColor(agent), size: 26, among: state.faces)
                        HStack(alignment: .firstTextBaseline, spacing: 7) {
                            Text(agent.name)
                                .font(.system(size: 13, weight: .bold))
                                .foregroundColor(.white)
                                .lineLimit(1)
                            Text(state.doing(agent, stale: stale))
                                .font(.system(size: 13))
                                .foregroundColor(agent.state == "waiting" && !stale ? NoyauTheme.orange : NoyauTheme.grey)
                                .lineLimit(1)
                        }
                        .privacySensitive()
                        Spacer(minLength: 4)
                        if !stale { ElapsedText(since: agent.sinceDate, color: NoyauTheme.grey, size: 13, weight: .regular) }
                    }
                }
                .padding(.top, index == 0 ? 8 : 5)
            }
        }
    }
}

// Lock screen: the same list, then one quiet line of quotas.
@available(iOS 16.2, *)
struct NoyauLockScreenActivity: View {
    var state: NoyauAgentsAttributes.ContentState
    var stale: Bool

    var body: some View {
        // The system cuts a Lock Screen activity past 160 points.
        VStack(alignment: .leading, spacing: 8) {
            LiveAgentList(state: state, stale: stale)
            QuotaLine(state: state)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }
}

@available(iOS 16.2, *)
struct QuotaLine: View {
    var state: NoyauAgentsAttributes.ContentState

    // The payload carries "Claude 64% · Codex 72%", which older builds also send.
    private var rows: [(name: String, percent: Int)] {
        state.quotaSummary.components(separatedBy: " · ").prefix(2).compactMap { part in
            let words = part.split(separator: " ")
            guard words.count > 1, let percent = Int(words.last!.replacingOccurrences(of: "%", with: "")) else { return nil }
            return (words.dropLast().joined(separator: " "), percent)
        }
    }

    var body: some View {
        if !rows.isEmpty {
            HStack(spacing: 14) {
                ForEach(rows, id: \.name) { row in
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(row.name) \(row.percent)%")
                            .font(.system(size: 12))
                            .foregroundColor(NoyauTheme.grey)
                            .lineLimit(1)
                        GeometryReader { proxy in
                            ZStack(alignment: .leading) {
                                Capsule().fill(Color.white.opacity(0.13))
                                Capsule().fill(NoyauTheme(scheme: .dark).quotaColor(row.percent))
                                    .frame(width: max(4, proxy.size.width * CGFloat(min(max(row.percent, 0), 100)) / 100))
                            }
                        }
                        .frame(height: 4)
                    }
                }
            }
        }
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
