// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import WidgetKit
#if canImport(ActivityKit)
import ActivityKit
#endif

struct NoyauWidgetEntry: TimelineEntry {
    let date: Date
    let workingCount: Int
    let waitingCount: Int
    let totalCount: Int
    let topAgentName: String
    let topAgentId: String
    let topEngine: String
    let quotaSummary: String
}

struct NoyauWidgetProvider: TimelineProvider {
    private let groupId = "group.com.getnoyau.app"

    func placeholder(in context: Context) -> NoyauWidgetEntry {
        NoyauWidgetEntry(
            date: Date(),
            workingCount: 2,
            waitingCount: 1,
            totalCount: 4,
            topAgentName: "Noyau",
            topAgentId: "",
            topEngine: "Claude",
            quotaSummary: "Claude 82% · Codex 95%"
        )
    }

    func getSnapshot(in context: Context, completion: @escaping (NoyauWidgetEntry) -> Void) {
        completion(loadEntry())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NoyauWidgetEntry>) -> Void) {
        let entry = loadEntry()
        let next = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
        completion(Timeline(entries: [entry], policy: .after(next)))
    }

    private func loadEntry() -> NoyauWidgetEntry {
        let defaults = UserDefaults(suiteName: groupId)
        return NoyauWidgetEntry(
            date: Date(),
            workingCount: defaults?.integer(forKey: "workingCount") ?? 0,
            waitingCount: defaults?.integer(forKey: "waitingCount") ?? 0,
            totalCount: defaults?.integer(forKey: "totalCount") ?? 0,
            topAgentName: defaults?.string(forKey: "topAgentName") ?? "",
            topAgentId: defaults?.string(forKey: "topAgentId") ?? "",
            topEngine: defaults?.string(forKey: "topEngine") ?? "",
            quotaSummary: defaults?.string(forKey: "quotaSummary") ?? ""
        )
    }
}

struct NoyauStatusWidgetView: View {
    var entry: NoyauWidgetEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("NOYAU")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color(red: 0.72, green: 1.0, blue: 0.37))
                Spacer()
                if entry.waitingCount > 0 {
                    Text(wt("\(entry.waitingCount) waiting", "\(entry.waitingCount) en attente"))
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.orange)
                }
            }
            Text(entry.workingCount > 0 ? wt("\(entry.workingCount) active", "\(entry.workingCount) actif(s)") : wt("\(entry.totalCount) agent(s)", "\(entry.totalCount) agent(s)"))
                .font(.headline)
                .foregroundStyle(.white)
            if !entry.topAgentName.isEmpty {
                Text("\(entry.topAgentName)\(entry.topEngine.isEmpty ? "" : " · \(entry.topEngine)")")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            if !entry.quotaSummary.isEmpty {
                Spacer(minLength: 2)
                Text(entry.quotaSummary)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .padding(12)
        .modifier(NoyauWidgetBackground())
        .widgetURL(URL(string: entry.topAgentId.isEmpty ? "noyau://" : "noyau://agent/\(entry.topAgentId)"))
    }
}

// English first, French when the phone is set to French.
func wt(_ en: String, _ fr: String) -> String {
    Locale.preferredLanguages.first?.hasPrefix("fr") == true ? fr : en
}

// containerBackground is required from iOS 17 and missing before it.
struct NoyauWidgetBackground: ViewModifier {
    private let color = Color(red: 0.04, green: 0.05, blue: 0.04)
    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) {
            content.containerBackground(color, for: .widget)
        } else {
            content.background(color)
        }
    }
}

struct NoyauStatusWidget: Widget {
    let kind: String = "NoyauStatusWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: NoyauWidgetProvider()) { entry in
            NoyauStatusWidgetView(entry: entry)
        }
        .configurationDisplayName("Noyau · Agents & Quotas")
        .description(wt("Your active agents, the ones waiting for you, and your AI quotas.", "Suivez vos agents actifs, ceux qui attendent une réponse et vos quotas IA."))
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

#if canImport(ActivityKit)
@available(iOS 16.2, *)
struct NoyauLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: NoyauAgentsAttributes.self) { context in
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(context.state.topAgentName.isEmpty ? "Noyau" : context.state.topAgentName)
                        .font(.headline)
                        .foregroundStyle(.white)
                    Text(wt("\(context.state.workingCount) active · \(context.state.waitingCount) waiting", "\(context.state.workingCount) actif(s) · \(context.state.waitingCount) en attente") + (context.state.topEngine.isEmpty ? "" : " · \(context.state.topEngine)"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    if !context.state.quotaSummary.isEmpty {
                        Text(context.state.quotaSummary)
                            .font(.caption2)
                            .foregroundStyle(Color(red: 0.72, green: 1.0, blue: 0.37))
                    }
                }
                Spacer()
            }
            .padding(14)
            .activityBackgroundTint(Color(red: 0.05, green: 0.07, blue: 0.06))
            .widgetURL(URL(string: context.state.topAgentId.isEmpty ? "noyau://" : "noyau://agent/\(context.state.topAgentId)"))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Text(context.state.topAgentName.isEmpty ? "Noyau" : context.state.topAgentName)
                        .font(.headline)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text("\(context.state.workingCount)⚡ \(context.state.waitingCount)⏳")
                        .font(.subheadline.weight(.semibold))
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if !context.state.quotaSummary.isEmpty {
                        Text(context.state.quotaSummary).font(.caption2)
                    }
                }
            } compactLeading: {
                Text("N").font(.caption.weight(.bold)).foregroundStyle(Color(red: 0.72, green: 1.0, blue: 0.37))
            } compactTrailing: {
                Text("\(context.state.workingCount + context.state.waitingCount)")
                    .font(.caption2.weight(.semibold))
            } minimal: {
                Text("\(context.state.workingCount)")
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
