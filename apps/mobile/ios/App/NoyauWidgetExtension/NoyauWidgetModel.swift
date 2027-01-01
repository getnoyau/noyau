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
        var task: String?
        var tool: String?
        var since: Double?
        var projectId: String?

        var sinceDate: Date? { since.map { Date(timeIntervalSince1970: $0 / 1000) } }
        // "Task or tool · project", else the engine.
        var subtitle: String {
            let doing: String = [task ?? "", tool ?? ""].first(where: { !$0.isEmpty }) ?? ""
            let parts: [String] = [doing, project ?? ""].filter { !$0.isEmpty }
            return parts.isEmpty ? (engine ?? "") : parts.joined(separator: " · ")
        }
        // What it is doing, in the order a person cares about: its task, else the tool it runs, else its project.
        var detail: String {
            for text in [task, tool, project, engine] { if let text, !text.isEmpty { return text } }
            return ""
        }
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
    var lang: String?

    var working: Int { counts?.working ?? 0 }
    var waiting: Int { counts?.waiting ?? 0 }
    var done: Int { counts?.done ?? 0 }
    var total: Int { counts?.total ?? 0 }
    var agentList: [Agent] { agents ?? [] }
    var quotaList: [Quota] { quotas ?? [] }
    var taskList: [TodoItem] { tasks ?? [] }
    var updated: Date? { updatedAt.map { Date(timeIntervalSince1970: $0 / 1000) } }

    // The app rewrites the snapshot every 5 minutes while it runs.
    static let staleAfter: TimeInterval = 600

    func isStale(at date: Date) -> Bool {
        guard let updated else { return false }
        return date.timeIntervalSince(updated) > Self.staleAfter
    }

    var asOfText: String {
        let locale = lang.flatMap { $0.isEmpty ? nil : Locale(identifier: $0) } ?? widgetLocale()
        let time = (updated ?? Date()).formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale))
        if let value = labels?["asOf"], !value.isEmpty { return value.replacingOccurrences(of: "{0}", with: time) }
        return wt("as of \(time)", "à \(time)", "a las \(time)", "Stand \(time)")
    }

    func label(_ key: String, _ en: String, _ fr: String, _ es: String? = nil, _ de: String? = nil) -> String {
        if let value = labels?[key], !value.isEmpty { return value }
        return wt(en, fr, es, de)
    }

    func stateLabel(_ state: String?) -> String {
        switch state {
        case "working": return label("working", "Working", "Au travail", "Trabajando", "Arbeitet")
        case "waiting": return label("waitingState", "Waiting for you", "Attend ta réponse", "Espera tu respuesta", "Wartet auf dich")
        case "done": return label("done", "Done", "Fini", "Terminado", "Fertig")
        case "limited": return label("limited", "Quota reached", "Quota atteint", "Cuota alcanzada", "Kontingent erreicht")
        default: return label("idle", "Available", "Disponible", "Disponible", "Verfügbar")
        }
    }

    static let preview = WidgetSnapshot(
        v: 1,
        updatedAt: Date().timeIntervalSince1970 * 1000,
        counts: Counts(working: 2, waiting: 1, done: 1, limited: 0, total: 5),
        agents: [
            Agent(id: "a", name: "Refonte site", engine: "Claude", state: "waiting", project: "Site", task: wt("Review the pricing page", "Relire la page tarifs"), tool: nil, since: (Date().timeIntervalSince1970 - 240) * 1000),
            Agent(id: "b", name: "API paiements", engine: "Codex", state: "working", project: "Backend", task: nil, tool: wt("Editing code", "Modifie le code"), since: (Date().timeIntervalSince1970 - 760) * 1000),
            Agent(id: "c", name: "Tests mobiles", engine: "Claude", state: "working", project: "App", task: nil, tool: wt("Running a command", "Lance une commande"), since: (Date().timeIntervalSince1970 - 95) * 1000),
            Agent(id: "d", name: "Docs", engine: "Codex", state: "done", project: "Docs", task: nil, tool: nil, since: nil),
        ],
        quotas: [Quota(name: "Claude", percent: 64), Quota(name: "Codex", percent: 72)],
        tasks: [
            TodoItem(id: "t1", title: wt("Review the pricing page", "Relire la page tarifs"), due: nil, overdue: true, priority: "high", review: false),
            TodoItem(id: "t2", title: wt("Answer the store review", "Répondre à la revue store"), due: nil, overdue: false, priority: "medium", review: true),
            TodoItem(id: "t3", title: wt("Plan the next release", "Préparer la prochaine version"), due: nil, overdue: false, priority: "low", review: false),
        ],
        topQuota: 64,
        labels: nil,
        lang: nil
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
        var entries = [entry]
        // A second drawing at the moment the snapshot turns old, so no timer keeps running on it.
        if let updated = entry.snapshot?.updated {
            let old = updated.addingTimeInterval(WidgetSnapshot.staleAfter + 1)
            if old > entry.date { entries.append(NoyauWidgetEntry(date: old, snapshot: entry.snapshot, tab: entry.tab)) }
        }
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

// The app's language (sent with each snapshot), else the phone's: decides the extension's own fallback strings and date formats.
func widgetLanguage() -> String {
    if let lang = UserDefaults(suiteName: noyauAppGroup)?.string(forKey: "widgetLang"), !lang.isEmpty { return lang }
    return String((Locale.preferredLanguages.first ?? "en").prefix(2))
}

func widgetLocale() -> Locale {
    Locale(identifier: widgetLanguage())
}

func wt(_ en: String, _ fr: String, _ es: String? = nil, _ de: String? = nil) -> String {
    switch widgetLanguage() {
    case "fr": return fr
    case "es": return es ?? en
    case "de": return de ?? en
    default: return en
    }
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
