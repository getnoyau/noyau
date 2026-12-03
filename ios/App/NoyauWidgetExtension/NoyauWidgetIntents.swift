// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import WidgetKit
#if canImport(AppIntents)
import AppIntents
#endif

#if canImport(AppIntents)
// iOS 17 interactive widget: switching the medium widget's tab stays on the home screen, without opening the app.
@available(iOS 17.0, *)
struct NoyauWidgetTabIntent: AppIntent {
    static let title: LocalizedStringResource = "Noyau widget tab"
    static let isDiscoverable = false

    @Parameter(title: "Tab")
    var tab: String

    init() {}

    init(tab: String) {
        self.tab = tab
    }

    func perform() async throws -> some IntentResult {
        UserDefaults(suiteName: noyauAppGroup)?.set(tab, forKey: "widgetTab")
        return .result()
    }
}

@available(iOS 17.0, *)
struct WidgetTabs: View {
    var snapshot: WidgetSnapshot
    var tab: String
    var theme: NoyauTheme

    var body: some View {
        HStack(spacing: 4) {
            button("agents", snapshot.label("agents", "Agents", "Agents"))
            button("tasks", snapshot.label("tasks", "Tasks", "Tâches"))
            button("quotas", snapshot.label("quotas", "Quotas", "Quotas"))
        }
    }

    private func button(_ id: String, _ title: String) -> some View {
        let selected = tab == id || (id == "agents" && !["tasks", "quotas"].contains(tab))
        return Button(intent: NoyauWidgetTabIntent(tab: id)) {
            Text(title)
                .font(.system(size: 10, weight: .bold))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .foregroundColor(selected ? NoyauTheme.tile : theme.secondary)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 4)
                .background(Capsule().fill(selected ? NoyauTheme.green : theme.card))
        }
        .buttonStyle(.plain)
    }
}
#else
struct WidgetTabs: View {
    var snapshot: WidgetSnapshot
    var tab: String
    var theme: NoyauTheme
    var body: some View { EmptyView() }
}
#endif
