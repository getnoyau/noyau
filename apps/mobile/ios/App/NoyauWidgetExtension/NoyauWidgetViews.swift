// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import WidgetKit

// Noyau palette (public/icon.svg, scripts/showcase/phone.html).
struct NoyauTheme {
    let scheme: ColorScheme
    static let green = Color(red: 0.722, green: 1.0, blue: 0.369)        // #b8ff5e
    static let orange = Color(red: 1.0, green: 0.624, blue: 0.039)       // #ff9f0a
    static let tile = Color(red: 0.039, green: 0.051, blue: 0.047)       // #0a0d0c
    var dark: Bool { scheme == .dark }
    var background: Color { dark ? Color(red: 0.039, green: 0.051, blue: 0.039) : Color(red: 0.965, green: 0.973, blue: 0.957) }
    var primary: Color { dark ? .white : Color(red: 0.039, green: 0.051, blue: 0.047) }
    var secondary: Color { dark ? Color(red: 0.604, green: 0.635, blue: 0.616) : Color(red: 0.36, green: 0.39, blue: 0.37) }
    // The bright green is unreadable as text on a light background: a deeper green carries the brand there.
    var accent: Color { dark ? Self.green : Color(red: 0.24, green: 0.50, blue: 0.0) }
    var track: Color { dark ? Color.white.opacity(0.10) : Color.black.opacity(0.08) }
    var card: Color { dark ? Color.white.opacity(0.06) : Color.black.opacity(0.04) }

    func stateColor(_ state: String?) -> Color {
        switch state {
        case "working": return dark ? Self.green : Color(red: 0.30, green: 0.62, blue: 0.0)
        case "waiting": return Self.orange
        case "done": return Color(red: 0.35, green: 0.70, blue: 1.0)
        case "limited": return Color(red: 1.0, green: 0.27, blue: 0.23)
        default: return secondary.opacity(0.7)
        }
    }

    func quotaColor(_ percent: Int) -> Color {
        percent <= 10 ? Color(red: 1.0, green: 0.27, blue: 0.23) : percent <= 25 ? Self.orange : accent
    }
}

// The "a" (core plus two orbits) from public/icon.svg, shipped as a vector template PDF so it takes any tint and stays sharp.
struct NoyauLogo: View {
    var size: CGFloat
    var color: Color = NoyauTheme.green

    var body: some View {
        Image("NoyauLogo")
            .renderingMode(.template)
            .resizable()
            .aspectRatio(contentMode: .fit)
            .foregroundColor(color)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

// Counts up from when the agent started working or waiting; WidgetKit redraws it without the app.
struct SinceTimer: View {
    var date: Date?
    var color: Color
    var size: CGFloat = 10

    var body: some View {
        if let date {
            Text(date, style: .timer)
                .font(.system(size: size, weight: .semibold))
                .monospacedDigit()
                .multilineTextAlignment(.trailing)
                .foregroundColor(color)
                .frame(maxWidth: size * 4.4, alignment: .trailing)
                .lineLimit(1)
        }
    }
}

// On a light widget the logo sits on its dark app-icon tile, as on the home screen.
struct NoyauMark: View {
    var size: CGFloat
    var theme: NoyauTheme

    var body: some View {
        if theme.dark {
            NoyauLogo(size: size)
        } else {
            NoyauLogo(size: size * 0.72)
                .frame(width: size, height: size)
                .background(RoundedRectangle(cornerRadius: size * 0.26, style: .continuous).fill(NoyauTheme.tile))
        }
    }
}

struct NoyauHeader: View {
    var snapshot: WidgetSnapshot
    var theme: NoyauTheme
    var showTime = false

    var body: some View {
        HStack(spacing: 6) {
            NoyauMark(size: 15, theme: theme)
            Text(snapshot.label("brand", "NOYAU", "NOYAU"))
                .font(.system(size: 11, weight: .heavy))
                .tracking(0.6)
                .foregroundColor(theme.accent)
            Spacer(minLength: 4)
            if showTime, let updated = snapshot.updated {
                UpdatedLabel(date: updated, theme: theme)
            } else if snapshot.waiting > 0 {
                WaitingBadge(count: snapshot.waiting)
            }
        }
    }
}

struct WaitingBadge: View {
    var count: Int

    var body: some View {
        HStack(spacing: 3) {
            Image(systemName: "hourglass").font(.system(size: 9, weight: .bold))
            Text("\(count)").font(.system(size: 11, weight: .bold)).monospacedDigit()
        }
        .foregroundColor(NoyauTheme.orange)
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(Capsule().fill(NoyauTheme.orange.opacity(0.16)))
    }
}

struct UpdatedLabel: View {
    var date: Date
    var theme: NoyauTheme

    var body: some View {
        let stale = Date().timeIntervalSince(date) > 30 * 60
        HStack(spacing: 3) {
            Image(systemName: stale ? "exclamationmark.arrow.circlepath" : "clock")
            Text(date, style: .relative)
        }
        .font(.system(size: 10, weight: .medium))
        .foregroundColor(stale ? NoyauTheme.orange : theme.secondary)
        .lineLimit(1)
    }
}

struct StateDot: View {
    var state: String?
    var theme: NoyauTheme
    var size: CGFloat = 7

    var body: some View {
        Circle().fill(theme.stateColor(state)).frame(width: size, height: size)
    }
}

struct QuotaBar: View {
    var quota: WidgetSnapshot.Quota
    var theme: NoyauTheme
    var compact = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 4) {
                Text(quota.name).foregroundColor(theme.secondary)
                Spacer(minLength: 2)
                Text("\(quota.percent)%").foregroundColor(theme.primary).monospacedDigit()
            }
            .font(.system(size: compact ? 10 : 11, weight: .semibold))
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(theme.track)
                    Capsule().fill(theme.quotaColor(quota.percent)).frame(width: max(4, proxy.size.width * CGFloat(min(max(quota.percent, 0), 100)) / 100))
                }
            }
            .frame(height: 4)
        }
        .accessibilityElement(children: .combine)
    }
}

struct AgentRow: View {
    var agent: WidgetSnapshot.Agent
    var snapshot: WidgetSnapshot
    var theme: NoyauTheme
    var detailed = true

    var body: some View {
        HStack(spacing: 7) {
            StateDot(state: agent.state, theme: theme)
            VStack(alignment: .leading, spacing: 0) {
                Text(agent.name)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundColor(theme.primary)
                    .lineLimit(1)
                    .privacySensitive()
                if detailed {
                    Text(agent.subtitle)
                        .font(.system(size: 10))
                        .foregroundColor(theme.secondary)
                        .lineLimit(1)
                        .privacySensitive()
                }
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 1) {
                Text(snapshot.stateLabel(agent.state))
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundColor(theme.stateColor(agent.state))
                    .lineLimit(1)
                if detailed {
                    SinceTimer(date: agent.sinceDate, color: theme.secondary, size: 9)
                }
            }
        }
    }
}

struct TaskRow: View {
    var task: WidgetSnapshot.TodoItem
    var snapshot: WidgetSnapshot
    var theme: NoyauTheme

    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: task.review == true ? "eye.circle" : "circle")
                .font(.system(size: 11, weight: .semibold))
                .foregroundColor(task.priority == "high" ? NoyauTheme.orange : theme.secondary)
            Text(task.title)
                .font(.system(size: 12, weight: .medium))
                .foregroundColor(theme.primary)
                .lineLimit(1)
                .privacySensitive()
            Spacer(minLength: 4)
            if task.overdue == true {
                Text(snapshot.label("overdue", "Overdue", "En retard"))
                    .font(.system(size: 9, weight: .bold))
                    .foregroundColor(NoyauTheme.orange)
            }
        }
    }
}

struct ShortcutButton: View {
    var symbol: String
    var title: String
    var url: URL
    var theme: NoyauTheme
    var prominent = false

    var body: some View {
        Link(destination: url) {
            HStack(spacing: 4) {
                Image(systemName: symbol).font(.system(size: 11, weight: .bold))
                Text(title).font(.system(size: 11, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.8)
            }
            .foregroundColor(prominent ? NoyauTheme.tile : theme.primary)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 7)
            .background(Capsule().fill(prominent ? NoyauTheme.green : theme.card))
        }
    }
}

struct EmptyStateView: View {
    var theme: NoyauTheme

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                NoyauMark(size: 15, theme: theme)
                Text("NOYAU").font(.system(size: 11, weight: .heavy)).tracking(0.6).foregroundColor(theme.accent)
            }
            Spacer(minLength: 0)
            Text(wt("Open Noyau to see your agents here.", "Ouvrez Noyau pour voir vos agents ici.", "Abre Noyau para ver aquí tus agentes.", "Öffne Noyau, um deine Agenten hier zu sehen."))
                .font(.system(size: 13, weight: .semibold))
                .foregroundColor(theme.primary)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

struct HeadlineView: View {
    var snapshot: WidgetSnapshot
    var theme: NoyauTheme
    var size: CGFloat = 20

    var body: some View {
        Text(snapshot.label("headline", "\(snapshot.working) active", "\(snapshot.working) actif(s)"))
            .font(.system(size: size, weight: .bold))
            .foregroundColor(theme.primary)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
    }
}

// MARK: - Families

struct NoyauSmallView: View {
    var snapshot: WidgetSnapshot
    var theme: NoyauTheme

    var body: some View {
        let top = snapshot.agentList.first
        VStack(alignment: .leading, spacing: 5) {
            NoyauHeader(snapshot: snapshot, theme: theme)
            HeadlineView(snapshot: snapshot, theme: theme)
                .padding(.top, 2)
            if let top {
                HStack(spacing: 5) {
                    StateDot(state: top.state, theme: theme, size: 6)
                    Text(top.name).font(.system(size: 12, weight: .semibold)).foregroundColor(theme.primary).lineLimit(1).privacySensitive()
                }
                Text(top.detail.isEmpty ? snapshot.stateLabel(top.state) : top.detail)
                    .font(.system(size: 11))
                    .foregroundColor(top.state == "waiting" ? NoyauTheme.orange : theme.secondary)
                    .lineLimit(1)
                    .privacySensitive()
            }
            Spacer(minLength: 0)
            ForEach(snapshot.quotaList.prefix(2)) { quota in
                QuotaBar(quota: quota, theme: theme, compact: true)
            }
        }
        .widgetURL(agentLink(top?.id))
    }
}

struct NoyauMediumView: View {
    var snapshot: WidgetSnapshot
    var tab: String
    var theme: NoyauTheme

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 5) {
                NoyauHeader(snapshot: snapshot, theme: theme)
                HeadlineView(snapshot: snapshot, theme: theme)
                if snapshot.waiting > 0 {
                    Text(snapshot.label("waiting", "\(snapshot.waiting) waiting", "\(snapshot.waiting) en attente"))
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundColor(NoyauTheme.orange)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                ForEach(snapshot.quotaList.prefix(2)) { quota in
                    QuotaBar(quota: quota, theme: theme, compact: true)
                }
            }
            .frame(maxWidth: .infinity)
            VStack(alignment: .leading, spacing: 6) {
                if #available(iOS 17.0, *) {
                    WidgetTabs(snapshot: snapshot, tab: tab, theme: theme)
                }
                MediumContent(snapshot: snapshot, tab: currentTab, theme: theme)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity)
        }
        .widgetURL(noyauLink("home"))
    }

    // Before iOS 17 a widget cannot switch tabs: it keeps to the agents.
    private var currentTab: String {
        if #available(iOS 17.0, *) { return tab }
        return "agents"
    }
}

struct MediumContent: View {
    var snapshot: WidgetSnapshot
    var tab: String
    var theme: NoyauTheme

    var body: some View {
        switch tab {
        case "tasks":
            if snapshot.taskList.isEmpty {
                Text(snapshot.label("noTasks", "No open task", "Aucune tâche ouverte")).font(.system(size: 12)).foregroundColor(theme.secondary)
            } else {
                ForEach(snapshot.taskList.prefix(3)) { task in
                    Link(destination: todoLink(task.id)) { TaskRow(task: task, snapshot: snapshot, theme: theme) }
                }
            }
        case "quotas":
            if snapshot.quotaList.isEmpty {
                Text("—").font(.system(size: 12)).foregroundColor(theme.secondary)
            } else {
                ForEach(snapshot.quotaList.prefix(3)) { quota in
                    Link(destination: noyauLink("quotas")) { QuotaBar(quota: quota, theme: theme) }
                }
            }
        default:
            if snapshot.agentList.isEmpty {
                Text(snapshot.label("noAgents", "No agent", "Aucun agent")).font(.system(size: 12)).foregroundColor(theme.secondary)
            } else {
                ForEach(snapshot.agentList.prefix(3)) { agent in
                    Link(destination: agentLink(agent.id)) { AgentRow(agent: agent, snapshot: snapshot, theme: theme, detailed: false) }
                }
            }
        }
    }
}

struct NoyauLargeView: View {
    var snapshot: WidgetSnapshot
    var theme: NoyauTheme

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            NoyauHeader(snapshot: snapshot, theme: theme, showTime: true)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                HeadlineView(snapshot: snapshot, theme: theme, size: 22)
                Spacer(minLength: 4)
                CountChip(count: snapshot.waiting, symbol: "hourglass", color: NoyauTheme.orange)
                CountChip(count: snapshot.done, symbol: "checkmark", color: theme.stateColor("done"))
            }
            SectionTitle(text: snapshot.label("agents", "Agents", "Agents"), theme: theme)
            if snapshot.agentList.isEmpty {
                Text(snapshot.label("noAgents", "No agent", "Aucun agent")).font(.system(size: 12)).foregroundColor(theme.secondary)
            } else {
                ForEach(snapshot.agentList.prefix(3)) { agent in
                    Link(destination: agentLink(agent.id)) { AgentRow(agent: agent, snapshot: snapshot, theme: theme) }
                }
            }
            if !snapshot.quotaList.isEmpty {
                HStack(spacing: 10) {
                    ForEach(snapshot.quotaList.prefix(3)) { quota in
                        Link(destination: noyauLink("quotas")) { QuotaBar(quota: quota, theme: theme, compact: true) }
                    }
                }
                .padding(.top, 2)
            }
            SectionTitle(text: snapshot.label("tasks", "Tasks", "Tâches"), theme: theme)
            if snapshot.taskList.isEmpty {
                Text(snapshot.label("noTasks", "No open task", "Aucune tâche ouverte")).font(.system(size: 12)).foregroundColor(theme.secondary)
            } else {
                ForEach(snapshot.taskList.prefix(3)) { task in
                    Link(destination: todoLink(task.id)) { TaskRow(task: task, snapshot: snapshot, theme: theme) }
                }
            }
            Spacer(minLength: 0)
            HStack(spacing: 6) {
                ShortcutButton(symbol: "square.and.pencil", title: snapshot.label("newMessage", "Message", "Message"), url: noyauLink("message"), theme: theme)
                ShortcutButton(symbol: "mic.fill", title: snapshot.label("dictate", "Dictate", "Dicter"), url: noyauLink("dictate"), theme: theme)
                ShortcutButton(symbol: "plus", title: snapshot.label("newAgent", "New agent", "Nouvel agent"), url: noyauLink("new"), theme: theme, prominent: true)
            }
        }
        .widgetURL(noyauLink("home"))
    }
}

struct SectionTitle: View {
    var text: String
    var theme: NoyauTheme

    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 10, weight: .bold))
            .tracking(0.5)
            .foregroundColor(theme.secondary)
            .padding(.top, 2)
    }
}

struct CountChip: View {
    var count: Int
    var symbol: String
    var color: Color

    var body: some View {
        if count > 0 {
            HStack(spacing: 3) {
                Image(systemName: symbol).font(.system(size: 9, weight: .bold))
                Text("\(count)").font(.system(size: 12, weight: .bold)).monospacedDigit()
            }
            .foregroundColor(color)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(Capsule().fill(color.opacity(0.16)))
        }
    }
}

// Lock screen (iOS 16+).
struct NoyauAccessoryRectangularView: View {
    var snapshot: WidgetSnapshot?

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 4) {
                NoyauLogo(size: 12, color: .primary)
                Text(snapshot?.label("headline", "Noyau", "Noyau") ?? "Noyau").font(.headline).lineLimit(1)
            }
            if let snapshot, snapshot.waiting > 0 {
                Text(snapshot.label("waiting", "\(snapshot.waiting) waiting", "\(snapshot.waiting) en attente")).font(.caption).lineLimit(1)
            }
            if let top = snapshot?.agentList.first {
                Text([top.name, top.detail].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundColor(.secondary).lineLimit(1).privacySensitive()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .widgetURL(agentLink(snapshot?.agentList.first?.id))
    }
}

struct NoyauAccessoryCircularView: View {
    var snapshot: WidgetSnapshot?

    var body: some View {
        ZStack {
            if #available(iOS 16.0, *) { AccessoryWidgetBackground() }
            VStack(spacing: 0) {
                NoyauLogo(size: 14, color: .primary)
                Text("\((snapshot?.working ?? 0) + (snapshot?.waiting ?? 0))").font(.system(size: 15, weight: .bold)).monospacedDigit()
            }
        }
        .widgetURL(noyauLink("home"))
    }
}

struct NoyauWidgetView: View {
    var entry: NoyauWidgetEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let theme = NoyauTheme(scheme: scheme)
        content(theme: theme)
            .modifier(NoyauWidgetBackground(theme: theme, accessory: accessory != nil))
            .environment(\.locale, widgetLocale())
    }

    @ViewBuilder
    private func content(theme: NoyauTheme) -> some View {
        if accessory == "rectangular" {
            NoyauAccessoryRectangularView(snapshot: entry.snapshot)
        } else if accessory == "circular" {
            NoyauAccessoryCircularView(snapshot: entry.snapshot)
        } else if let snapshot = entry.snapshot {
            switch family {
            case .systemLarge: NoyauLargeView(snapshot: snapshot, theme: theme)
            case .systemMedium: NoyauMediumView(snapshot: snapshot, tab: entry.tab, theme: theme)
            default: NoyauSmallView(snapshot: snapshot, theme: theme)
            }
        } else {
            EmptyStateView(theme: theme).widgetURL(noyauLink("home"))
        }
    }

    // Lock-screen families only exist from iOS 16: resolved outside the view builder.
    private var accessory: String? {
        if #available(iOS 16.0, *) {
            switch family {
            case .accessoryRectangular: return "rectangular"
            case .accessoryCircular, .accessoryInline: return "circular"
            default: return nil
            }
        }
        return nil
    }
}

// containerBackground is required from iOS 17 (which also adds its own margins) and missing before it.
struct NoyauWidgetBackground: ViewModifier {
    var theme: NoyauTheme
    var accessory = false

    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) {
            content.containerBackground(for: .widget) { accessory ? Color.clear : theme.background }
        } else if accessory {
            content
        } else {
            content.padding(14).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(theme.background)
        }
    }
}
