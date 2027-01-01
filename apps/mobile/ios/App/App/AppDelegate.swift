// SPDX-License-Identifier: AGPL-3.0-only
import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        #if NOYAU_WIDGET_DEMO
        return true
        #endif
        // iOS also relaunches the app on a location change: polling must restart without a screen.
        NoyauBackgroundAlerts.shared.resumeIfEnabled()
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

// iOS 27 refuses to launch an app without the scene life cycle, and then hands links to the scene, not to the app delegate.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow? {
        didSet { (UIApplication.shared.delegate as? AppDelegate)?.window = window }
    }

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        #if NOYAU_WIDGET_DEMO
        // Before the window shows: the storyboard's web app is never loaded, so nothing looks for a server.
        window?.rootViewController = WidgetDemo.screen()
        return
        #endif
        // Cold start: after this turn of the main loop, so that the plugins listening for links are loaded.
        DispatchQueue.main.async {
            self.open(connectionOptions.urlContexts)
            connectionOptions.userActivities.forEach { self.resume($0) }
        }
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        open(contexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        resume(userActivity)
    }

    private func open(_ contexts: Set<UIOpenURLContext>) {
        for context in contexts {
            var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
            options[.sourceApplication] = context.options.sourceApplication
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: options)
        }
    }

    private func resume(_ userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
    }
}

// Screenshots of the widgets in the simulator, with example data: only scripts/widget-demo-ios.sh builds it, never a release.
#if NOYAU_WIDGET_DEMO
#if !targetEnvironment(simulator)
#error("NOYAU_WIDGET_DEMO is for the simulator only")
#endif
import ActivityKit

// -widgetDemo <words>: waiting, stale, long, logo, alert (opens the island by itself).
enum WidgetDemo {
    static func screen() -> UIViewController {
        let screen = UIViewController()
        screen.view.backgroundColor = UIColor(red: 0.10, green: 0.18, blue: 0.22, alpha: 1)
        if #available(iOS 16.2, *), let words = UserDefaults.standard.string(forKey: "widgetDemo") { start(words) }
        return screen
    }

    @available(iOS 16.2, *)
    private static func start(_ words: String) {
        let now = Date().timeIntervalSince1970 * 1000
        let waiting = words.contains("waiting")
        let long = words.contains("long")
        let agents: [NoyauAgentsAttributes.LiveAgent] = [
            .init(id: "a", name: long ? "Redesign of the whole online shop and its checkout" : "Boutique", state: waiting ? "waiting" : "working", project: "Boutique", task: long ? "Rework the payment page, the addresses and the order summary" : "Checkout page", since: now - (waiting ? 38_000 : 252_000), projectId: "p1"),
            .init(id: "b", name: long ? "Multilingual website of the foundation" : "Site vitrine", state: "working", project: "Site", tool: "Editing code", since: now - 760_000, projectId: "p2"),
            .init(id: "c", name: "Application", state: "working", project: "App", tool: "Running tests", since: now - 95_000, projectId: "p3"),
        ]
        let state = NoyauAgentsAttributes.ContentState(workingCount: waiting ? 2 : 3, waitingCount: waiting ? 1 : 0, totalCount: 3, topAgentName: agents[0].name, topAgentId: "a", topEngine: "Claude", quotaSummary: "Claude 64% · Codex 72%", agents: agents, labels: ["waitingState": "Waiting for you", "working": "Working", "reply": "Reply", "moreAgents": "{0} more", "asOf": "as of {0}"], lang: "en", at: now)
        writeLogo(words.contains("logo"))
        Task {
            for old in Activity<NoyauAgentsAttributes>.activities { await old.end(nil, dismissalPolicy: .immediate) }
            let stale = Date().addingTimeInterval(words.contains("stale") ? 5 : 3600)
            guard let activity = try? Activity.request(attributes: NoyauAgentsAttributes(workspaceLabel: "Noyau"), content: ActivityContent(state: state, staleDate: stale), pushType: nil) else { return NSLog("widgetDemo failed") }
            NSLog("widgetDemo started %@, payload %d bytes", words, (try? JSONEncoder().encode(state))?.count ?? 0)
            if words.contains("alert") {
                let token = await UIApplication.shared.beginBackgroundTask()
                try? await Task.sleep(nanoseconds: 9_000_000_000)
                await activity.update(ActivityContent(state: state, staleDate: stale), alertConfiguration: AlertConfiguration(title: "Noyau", body: "Demo", sound: .default))
                await UIApplication.shared.endBackgroundTask(token)
            }
        }
    }

    // An invented logo for the first project, where the app puts the real ones.
    private static func writeLogo(_ wanted: Bool) {
        guard let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.getnoyau.app")?.appendingPathComponent("project-images") else { return }
        try? FileManager.default.removeItem(at: folder)
        guard wanted else { return }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let png = UIGraphicsImageRenderer(size: CGSize(width: 96, height: 96)).pngData { context in
            UIColor(red: 0.97, green: 0.94, blue: 0.86, alpha: 1).setFill()
            context.fill(CGRect(x: 0, y: 0, width: 96, height: 96))
            UIColor(red: 0.90, green: 0.36, blue: 0.20, alpha: 1).setFill()
            UIBezierPath(roundedRect: CGRect(x: 24, y: 36, width: 48, height: 40), cornerRadius: 8).fill()
            UIColor(red: 0.16, green: 0.20, blue: 0.32, alpha: 1).setStroke()
            let handle = UIBezierPath(arcCenter: CGPoint(x: 48, y: 38), radius: 13, startAngle: .pi, endAngle: 0, clockwise: true)
            handle.lineWidth = 6
            handle.stroke()
        }
        try? png.write(to: folder.appendingPathComponent(noyauImageName("p1")))
    }
}
#endif
