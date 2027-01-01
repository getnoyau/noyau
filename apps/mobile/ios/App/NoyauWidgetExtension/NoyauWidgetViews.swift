// SPDX-License-Identifier: AGPL-3.0-only
import ImageIO
import SwiftUI
import WidgetKit

// Noyau palette, as in the approved widget mockup.
struct NoyauTheme {
    let scheme: ColorScheme
    static let green = Color(red: 0.722, green: 1.0, blue: 0.369)        // #b8ff5e
    static let orange = Color(red: 1.0, green: 0.671, blue: 0.290)       // #ffab4a
    static let grey = Color(red: 0.604, green: 0.639, blue: 0.620)       // #9aa39e
    static let tile = Color(red: 0.063, green: 0.086, blue: 0.078)       // #101614
    static let bar = Color(red: 0.875, green: 0.902, blue: 0.886)        // #dfe6e2
    var dark: Bool { scheme == .dark }
    var background: Color { dark ? Self.tile : Color(red: 0.965, green: 0.973, blue: 0.957) }
    var primary: Color { dark ? .white : Color(red: 0.039, green: 0.051, blue: 0.047) }
    var secondary: Color { dark ? Self.grey : Color(red: 0.36, green: 0.39, blue: 0.37) }
    // The bright colours are unreadable as text on a light background: deeper ones carry them there.
    var accent: Color { dark ? Self.green : Color(red: 0.24, green: 0.50, blue: 0.0) }
    var warning: Color { dark ? Self.orange : Color(red: 0.72, green: 0.38, blue: 0.0) }
    var track: Color { dark ? Color.white.opacity(0.13) : Color.black.opacity(0.10) }
    var quotaFill: Color { dark ? Self.bar : Color(red: 0.16, green: 0.20, blue: 0.18) }
    var card: Color { dark ? Color.white.opacity(0.06) : Color.black.opacity(0.04) }

    func stateColor(_ state: String?) -> Color {
        switch state {
        case "working": return accent
        case "waiting": return warning
        case "done": return Color(red: 0.35, green: 0.70, blue: 1.0)
        case "limited": return Color(red: 1.0, green: 0.27, blue: 0.23)
        default: return secondary.opacity(0.7)
        }
    }

    func quotaColor(_ percent: Int) -> Color {
        percent <= 10 ? Color(red: 1.0, green: 0.27, blue: 0.23) : percent <= 25 ? warning : quotaFill
    }
}

// The Noyau mark: a core and two orbit arcs, drawn so it takes any colour and size.
struct OrbitShape: Shape {
    var core: Bool

    func path(in rect: CGRect) -> Path {
        let unit = min(rect.width, rect.height) / 336
        let center = CGPoint(x: rect.midX, y: rect.midY)
        var path = Path()
        if core {
            path.addEllipse(in: CGRect(x: center.x - 64 * unit, y: center.y - 64 * unit, width: 128 * unit, height: 128 * unit))
        } else {
            for start in [-125.0, 55.0] {
                // Without the move, the second arc is joined to the first by a straight line.
                let angle = CGFloat(start) * .pi / 180
                path.move(to: CGPoint(x: center.x + 148 * unit * cos(angle), y: center.y + 148 * unit * sin(angle)))
                path.addArc(center: center, radius: 148 * unit, startAngle: .degrees(start), endAngle: .degrees(start + 120), clockwise: false)
            }
        }
        return path
    }
}

struct NoyauLogo: View {
    var size: CGFloat
    var color: Color = NoyauTheme.green

    var body: some View {
        ZStack {
            OrbitShape(core: true).fill(color)
            OrbitShape(core: false).stroke(color, style: StrokeStyle(lineWidth: size * 32 / 336, lineCap: .round))
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

// The small images the app leaves in the app group, one per project: never part of an activity payload.
enum ProjectImages {
    // Cut to the size it is drawn at: a Live Activity shows a grey disc for an image larger than its place.
    static func image(_ projectId: String?, points: CGFloat) -> UIImage? {
        guard let projectId, !projectId.isEmpty,
              let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: noyauAppGroup) else { return nil }
        let url = folder.appendingPathComponent("project-images/\(noyauImageName(projectId))")
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: Int(points * 3)]
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: image, scale: 3, orientation: .up)
    }
}

// A project's logo, else a coloured disc with its initial, inside a ring that says the agent's state.
struct ProjectAvatar: View {
    var projectId: String?
    var name: String
    var ring: Color
    var size: CGFloat
    // The names of every project drawn beside this one, in order; alone, the name picks its colour.
    var among: [String] = []

    private static let palette: [Color] = [
        Color(red: 0.224, green: 0.349, blue: 0.788), Color(red: 0.659, green: 0.282, blue: 0.373), Color(red: 0.145, green: 0.471, blue: 0.416),
        Color(red: 0.478, green: 0.333, blue: 0.722), Color(red: 0.604, green: 0.420, blue: 0.184), Color(red: 0.165, green: 0.494, blue: 0.635),
        Color(red: 0.698, green: 0.286, blue: 0.612), Color(red: 0.690, green: 0.235, blue: 0.180), Color(red: 0.361, green: 0.420, blue: 0.502),
        Color(red: 0.435, green: 0.451, blue: 0.133),
    ]

    // One colour per project on screen: each name takes its own from a stable hash (Swift's changes at every launch),
    // and the next free one when an earlier project already holds it.
    static func colorIndexes(_ names: [String]) -> [String: Int] {
        var result: [String: Int] = [:]
        for name in names where result[name] == nil {
            var index = Int(name.unicodeScalars.reduce(UInt32(5381)) { $0 &* 33 &+ $1.value } % UInt32(palette.count))
            var tries = 0
            while result.values.contains(index) && tries < palette.count {
                index = (index + 1) % palette.count
                tries += 1
            }
            result[name] = index
        }
        return result
    }

    var body: some View {
        let line: CGFloat = size >= 50 ? 3.5 : size >= 38 ? 2.5 : 2
        let gap: CGFloat = size >= 38 ? 3 : 2
        let inner = size - 2 * (line + gap)
        ZStack {
            Circle().strokeBorder(ring, lineWidth: line)
            if let image = ProjectImages.image(projectId, points: inner) {
                Image(uiImage: image).resizable().aspectRatio(contentMode: .fill).frame(width: inner, height: inner).clipShape(Circle())
            } else {
                Circle().fill(Self.palette[Self.colorIndexes(among + [name])[name] ?? 0]).frame(width: inner, height: inner)
                Text(String(name.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased())
                    .font(.system(size: size * 0.37, weight: .bold))
                    .foregroundColor(.white)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

// Counts up from when the agent started working or waiting; WidgetKit redraws it without the app.
struct ElapsedText: View {
    var since: Date?
    var color: Color
    var size: CGFloat
    var weight: Font.Weight = .semibold
    var alignment: Alignment = .trailing

    // The interval form stays "4:--" on a dimmed lock screen, where the older one spells "4 min…" and gets cut.
    private func timer(_ since: Date) -> Text {
        if #available(iOS 16.0, *) { return Text(timerInterval: since...since.addingTimeInterval(86_400), countsDown: false) }
        return Text(since, style: .timer)
    }

    var body: some View {
        if let since {
            // A timer text takes all the width it is offered: the frame keeps it to "0:00:00".
            timer(since)
                .font(.system(size: size, weight: weight))
                .monospacedDigit()
                .multilineTextAlignment(alignment == .leading ? .leading : .trailing)
                .foregroundColor(color)
                .lineLimit(1)
                .frame(maxWidth: size * 3.8, alignment: alignment)
        }
    }
}

// How an agent reads on a home widget: its ring, its line of text and its time, honest once the snapshot is old.
struct AgentLook {
    var agent: WidgetSnapshot.Agent
    var snapshot: WidgetSnapshot
    var theme: NoyauTheme
    var stale: Bool

    var ring: Color { stale ? theme.secondary : theme.stateColor(agent.state) }
    var waiting: Bool { agent.state == "waiting" }
    var face: String { agent.project.flatMap { $0.isEmpty ? nil : $0 } ?? agent.name }
    var faces: [String] { snapshot.agentList.map { agent in agent.project.flatMap { $0.isEmpty ? nil : $0 } ?? agent.name } }
    var running: Bool { agent.state == "working" || waiting }
    var doing: String {
        if stale && waiting { return agent.detail }
        if agent.state == "working" && !agent.detail.isEmpty { return agent.detail }
        return snapshot.stateLabel(agent.state)
    }
}

// "Reply" when it waits, the running time when it works, the time of the snapshot once it is old.
struct AgentTime: View {
    var look: AgentLook
    var size: CGFloat
    var quiet = false
    var alignment: Alignment = .trailing

    var body: some View {
        if look.stale {
            if !quiet {
                Text(look.snapshot.asOfText)
                    .font(.system(size: size - 2, weight: .semibold))
                    .foregroundColor(look.theme.secondary)
                    .lineLimit(1)
            }
        } else if look.waiting && !quiet {
            Text(look.snapshot.label("reply", "Reply", "Répondre", "Responder", "Antworten"))
                .font(.system(size: size, weight: .semibold))
                .foregroundColor(look.ring)
                .lineLimit(1)
        } else if look.running {
            ElapsedText(since: look.agent.sinceDate, color: quiet ? look.theme.secondary : look.ring, size: size, weight: quiet ? .regular : .semibold, alignment: alignment)
        }
    }
}

struct AgentRow: View {
    var look: AgentLook
    var lead = false
    // A narrow list keeps the names whole and drops what each one does.
    var narrow = false

    var body: some View {
        HStack(spacing: lead ? 10 : 8) {
            ProjectAvatar(projectId: look.agent.projectId, name: look.face, ring: look.ring, size: lead ? 40 : 26, among: look.faces)
            if lead {
                VStack(alignment: .leading, spacing: 2) {
                    Text(look.agent.name).font(.system(size: 16, weight: .bold)).foregroundColor(look.theme.primary).lineLimit(1)
                    Text(look.doing).font(.system(size: 13)).foregroundColor(look.theme.secondary).lineLimit(1)
                }
                .privacySensitive()
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(look.agent.name).font(.system(size: 13, weight: .bold)).foregroundColor(look.theme.primary).lineLimit(1)
                    if !narrow || look.waiting {
                        Text(look.doing).font(.system(size: 12)).foregroundColor(look.waiting && !look.stale ? look.theme.warning : look.theme.secondary).lineLimit(1)
                    }
                }
                .privacySensitive()
            }
            Spacer(minLength: 2)
            AgentTime(look: look, size: lead ? 16 : 12, quiet: !lead)
        }
    }
}

// The square of the mockup: the project and the Noyau mark, then who, on what and for how long.
struct AgentSquare: View {
    var snapshot: WidgetSnapshot
    var theme: NoyauTheme
    var stale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let top = snapshot.agentList.first {
                let look = AgentLook(agent: top, snapshot: snapshot, theme: theme, stale: stale)
                HStack(alignment: .center) {
                    ProjectAvatar(projectId: top.projectId, name: look.face, ring: look.ring, size: 42, among: look.faces)
                    Spacer(minLength: 4)
                    NoyauLogo(size: 30, color: stale ? theme.secondary : look.waiting ? theme.warning : theme.accent)
                }
                Spacer(minLength: 4)
                Text(top.name).font(.system(size: 16, weight: .bold)).foregroundColor(theme.primary).lineLimit(1).privacySensitive()
                Text(look.doing).font(.system(size: 13)).foregroundColor(theme.secondary).lineLimit(1).padding(.top, 2).privacySensitive()
                AgentTime(look: look, size: 14, alignment: .leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 7)
            } else {
                NoyauLogo(size: 30, color: theme.accent)
                Spacer(minLength: 4)
                Text(snapshot.label("noAgents", "No agent", "Aucun agent")).font(.system(size: 14, weight: .semibold)).foregroundColor(theme.secondary)
            }
        }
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
                NoyauLogo(size: 15, color: theme.accent)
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

// MARK: - Families

struct NoyauSmallView: View {
    var snapshot: WidgetSnapshot
    var theme: NoyauTheme
    var stale: Bool

    var body: some View {
        AgentSquare(snapshot: snapshot, theme: theme, stale: stale)
            .widgetURL(agentLink(snapshot.agentList.first?.id))
    }
}

struct NoyauMediumView: View {
    var snapshot: WidgetSnapshot
    var tab: String
    var theme: NoyauTheme
    var stale: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            AgentSquare(snapshot: snapshot, theme: theme, stale: stale)
                .frame(width: 118)
            VStack(alignment: .leading, spacing: 7) {
                if #available(iOS 17.0, *) {
                    WidgetTabs(snapshot: snapshot, tab: tab, theme: theme)
                }
                // The rows share the height left under the tabs.
                VStack(alignment: .leading, spacing: 4) {
                    MediumContent(snapshot: snapshot, tab: currentTab, theme: theme, stale: stale)
                }
                .frame(maxHeight: .infinity)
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
    var stale: Bool

    var body: some View {
        switch tab {
        case "tasks":
            if snapshot.taskList.isEmpty {
                Text(snapshot.label("noTasks", "No open task", "Aucune tâche ouverte")).font(.system(size: 12)).foregroundColor(theme.secondary)
            } else {
                ForEach(snapshot.taskList.prefix(3)) { task in
                    Link(destination: todoLink(task.id)) { TaskRow(task: task, snapshot: snapshot, theme: theme).frame(maxHeight: .infinity) }
                }
            }
        case "quotas":
            if snapshot.quotaList.isEmpty {
                Text("—").font(.system(size: 12)).foregroundColor(theme.secondary)
            } else {
                ForEach(snapshot.quotaList.prefix(3)) { quota in
                    Link(destination: noyauLink("quotas")) { QuotaBar(quota: quota, theme: theme).frame(maxHeight: .infinity) }
                }
            }
        default:
            if snapshot.agentList.isEmpty {
                Text(snapshot.label("noAgents", "No agent", "Aucun agent")).font(.system(size: 12)).foregroundColor(theme.secondary)
            } else {
                // The first agent already fills the square beside this list.
                ForEach(snapshot.agentList.dropFirst().prefix(3)) { agent in
                    Link(destination: agentLink(agent.id)) { AgentRow(look: AgentLook(agent: agent, snapshot: snapshot, theme: theme, stale: stale), narrow: true).frame(maxHeight: .infinity) }
                }
            }
        }
    }
}

struct NoyauLargeView: View {
    var snapshot: WidgetSnapshot
    var theme: NoyauTheme
    var stale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let top = snapshot.agentList.first {
                Link(destination: agentLink(top.id)) { AgentRow(look: AgentLook(agent: top, snapshot: snapshot, theme: theme, stale: stale), lead: true) }
                ForEach(snapshot.agentList.dropFirst().prefix(2)) { agent in
                    Link(destination: agentLink(agent.id)) { AgentRow(look: AgentLook(agent: agent, snapshot: snapshot, theme: theme, stale: stale)) }
                }
            } else {
                HStack(spacing: 8) {
                    NoyauLogo(size: 30, color: theme.accent)
                    Text(snapshot.label("noAgents", "No agent", "Aucun agent")).font(.system(size: 14, weight: .semibold)).foregroundColor(theme.secondary)
                }
            }
            if !snapshot.quotaList.isEmpty {
                HStack(spacing: 14) {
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

// Lock screen (iOS 16+).
struct NoyauAccessoryRectangularView: View {
    var snapshot: WidgetSnapshot?
    var stale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 4) {
                NoyauLogo(size: 13, color: .primary)
                Text(snapshot?.agentList.first?.name ?? "Noyau").font(.headline).lineLimit(1).privacySensitive()
            }
            if let snapshot, let top = snapshot.agentList.first {
                let look = AgentLook(agent: top, snapshot: snapshot, theme: NoyauTheme(scheme: .dark), stale: stale)
                Text(look.doing).font(.caption).lineLimit(1).privacySensitive()
                if stale {
                    Text(snapshot.asOfText).font(.caption).foregroundColor(.secondary).lineLimit(1)
                } else if look.running, let since = top.sinceDate {
                    Text(since, style: .timer).font(.caption).monospacedDigit().foregroundColor(.secondary).lineLimit(1)
                }
            } else {
                Text(snapshot?.label("noAgents", "No agent", "Aucun agent") ?? wt("Open Noyau", "Ouvrez Noyau", "Abre Noyau", "Noyau öffnen")).font(.caption).foregroundColor(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .widgetURL(agentLink(snapshot?.agentList.first?.id))
    }
}

struct NoyauAccessoryCircularView: View {
    var snapshot: WidgetSnapshot?
    var stale: Bool

    // The agents waiting for an answer, else the ones at work.
    private var count: Int {
        guard let snapshot, !stale else { return 0 }
        return snapshot.waiting > 0 ? snapshot.waiting : snapshot.working
    }

    var body: some View {
        ZStack {
            if #available(iOS 16.0, *) { AccessoryWidgetBackground() }
            VStack(spacing: 1) {
                NoyauLogo(size: count > 0 ? 22 : 30, color: .primary)
                if count > 0 { Text("\(count)").font(.system(size: 14, weight: .bold)).monospacedDigit() }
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
            NoyauAccessoryRectangularView(snapshot: entry.snapshot, stale: stale)
        } else if accessory == "circular" {
            NoyauAccessoryCircularView(snapshot: entry.snapshot, stale: stale)
        } else if let snapshot = entry.snapshot {
            switch family {
            case .systemLarge: NoyauLargeView(snapshot: snapshot, theme: theme, stale: stale)
            case .systemMedium: NoyauMediumView(snapshot: snapshot, tab: entry.tab, theme: theme, stale: stale)
            default: NoyauSmallView(snapshot: snapshot, theme: theme, stale: stale)
            }
        } else {
            EmptyStateView(theme: theme).widgetURL(noyauLink("home"))
        }
    }

    private var stale: Bool { entry.snapshot?.isStale(at: entry.date) ?? false }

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
