// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import WidgetKit

let noyauAppGroup = "group.com.getnoyau.app"

// Mirror of src/widget-snapshot.js: every field optional so an older or newer app never breaks the widget.
struct WidgetSnapshot: Codable {
    struct Counts: Codable {
        var working: Int?
        var waiting: Int?
        var done: Int?
        var limited: Int?
        var total: Int?
    }
    struct Agent: Codable, Identifiable, Hashable {
        var id: String
        var name: String
        var engine: String?
        var state: String?
        var project: String?
    }
    struct Quota: Codable, Identifiable, Hashable {
        var name: String
        var percent: Int
        var id: String { name }
    }
    struct TodoItem: Codable, Identifiable, Hashable {
        var id: String
        var title: String
        var due: String?
        var overdue: Bool?
        var priority: String?
        var review: Bool?
    }
    var v: Int?
    var updatedAt: Double?
    var counts: Counts?
    var agents: [Agent]?
    var quotas: [Quota]?
    var tasks: [TodoItem]?
    var topQuota: Int?
    var labels: [String: String]?

    var working: Int { counts?.working ?? 0 }
    var waiting: Int { counts?.waiting ?? 0 }
    var done: Int { counts?.done ?? 0 }
    var total: Int { counts?.total ?? 0 }
    var agentList: [Agent] { agents ?? [] }
    var quotaList: [Quota] { quotas ?? [] }
    var taskList: [TodoItem] { tasks ?? [] }
    var updated: Date? { updatedAt.map { Date(timeIntervalSince1970: $0 / 1000) } }

    func label(_ key: String, _ en: String, _ fr: String) -> String {
        if let value = labels?[key], !value.isEmpty { return value }
        return wt(en, fr)
    }

    func stateLabel(_ state: String?) -> String {
        switch state {
        case "working": return label("working", "Working", "Au travail")
        case "waiting": return label("waitingState", "Waiting for you", "Attend ta réponse")
        case "done": return label("done", "Done", "Fini")
        case "limited": return label("limited", "Quota reached", "Quota atteint")
        default: return label("idle", "Available", "Disponible")
        }
    }

    static let preview = WidgetSnapshot(
        v: 1,
        updatedAt: Date().timeIntervalSince1970 * 1000,
        counts: Counts(working: 2, waiting: 1, done: 1, limited: 0, total: 5),
        agents: [
            Agent(id: "a", name: "Refonte site", engine: "Claude", state: "waiting", project: "Site"),
            Agent(id: "b", name: "API paiements", engine: "Codex", state: "working", project: "Backend"),
            Agent(id: "c", name: "Tests mobiles", engine: "Claude", state: "working", project: "App"),
            Agent(id: "d", name: "Docs", engine: "Codex", state: "done", project: "Docs"),
        ],
        quotas: [Quota(name: "Claude", percent: 64), Quota(name: "Codex", percent: 72)],
        tasks: [
            TodoItem(id: "t1", title: wt("Review the pricing page", "Relire la page tarifs"), due: nil, overdue: true, priority: "high", review: false),
            TodoItem(id: "t2", title: wt("Answer the store review", "Répondre à la revue store"), due: nil, overdue: false, priority: "medium", review: true),
            TodoItem(id: "t3", title: wt("Plan the next release", "Préparer la prochaine version"), due: nil, overdue: false, priority: "low", review: false),
        ],
        topQuota: 64,
        labels: nil
    )
}

struct NoyauWidgetEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
    let tab: String
}

struct NoyauWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> NoyauWidgetEntry {
        NoyauWidgetEntry(date: Date(), snapshot: .preview, tab: "agents")
    }

    func getSnapshot(in context: Context, completion: @escaping (NoyauWidgetEntry) -> Void) {
        let entry = Self.load()
        completion(context.isPreview && entry.snapshot == nil ? placeholder(in: context) : entry)
    }

    // The app pushes a reload on every change; the timeline only re-renders the "updated" time and the stale state.
    func getTimeline(in context: Context, completion: @escaping (Timeline<NoyauWidgetEntry>) -> Void) {
        let entry = Self.load()
        let later = Date().addingTimeInterval(20 * 60)
        let entries = [entry, NoyauWidgetEntry(date: later, snapshot: entry.snapshot, tab: entry.tab)]
        completion(Timeline(entries: entries, policy: .after(Date().addingTimeInterval(40 * 60))))
    }

    static func load() -> NoyauWidgetEntry {
        let defaults = UserDefaults(suiteName: noyauAppGroup)
        var snapshot: WidgetSnapshot?
        if let raw = defaults?.string(forKey: "widgetSnapshot"), let data = raw.data(using: .utf8) {
            snapshot = try? JSONDecoder().decode(WidgetSnapshot.self, from: data)
        }
        return NoyauWidgetEntry(date: Date(), snapshot: snapshot, tab: defaults?.string(forKey: "widgetTab") ?? "agents")
    }
}

// English first, French when the phone is set to French; the app sends the other strings already translated.
func wt(_ en: String, _ fr: String) -> String {
    Locale.preferredLanguages.first?.hasPrefix("fr") == true ? fr : en
}

func noyauLink(_ path: String) -> URL {
    URL(string: "noyau://\(path)") ?? URL(string: "noyau://home")!
}

func agentLink(_ id: String?) -> URL {
    guard let id, !id.isEmpty, let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) else { return noyauLink("home") }
    return noyauLink("agent/\(encoded)")
}

func todoLink(_ id: String) -> URL {
    guard !id.isEmpty, let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) else { return noyauLink("todos") }
    return noyauLink("todo/\(encoded)")
}
