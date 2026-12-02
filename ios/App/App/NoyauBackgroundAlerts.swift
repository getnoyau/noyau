// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import CoreLocation
import Foundation
import Security
import UIKit
import UserNotifications

// Sans cle APNs le serveur ne peut pas reveiller l'iPhone: le mode "position" garde l'app active,
// elle releve les alertes et les affiche en notifications locales.
final class NoyauBackgroundAlerts: NSObject, CLLocationManagerDelegate {
    static let shared = NoyauBackgroundAlerts()

    private static let serverKey = "noyau.background.server"
    private static let cursorKey = "noyau.background.cursor"
    private static let tokenAccount = "noyau.background.token"
    private static let pollInterval: TimeInterval = 30
    private static let maxBackoffTicks = 6

    private let location = CLLocationManager()
    private let session = URLSession(configuration: .ephemeral, delegate: NoyauPinnedHttpHandler(), delegateQueue: nil)
    private var timer: Timer?
    private var polling = false
    private var lastPollAt = Date.distantPast
    private var failures = 0
    private var skippedTicks = 0

    private override init() {
        super.init()
        location.delegate = self
    }

    // Build des stores : pas de mode « location » dans Info.plist, et allowsBackgroundLocationUpdates planterait sans lui.
    static var backgroundLocationDeclared: Bool { (Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String])?.contains("location") == true }

    var isEnabled: Bool { Self.backgroundLocationDeclared && UserDefaults.standard.string(forKey: Self.serverKey) != nil && Self.readToken() != nil }

    var locationStatus: String {
        switch location.authorizationStatus {
        case .authorizedAlways: return "always"
        case .authorizedWhenInUse: return "whenInUse"
        case .denied, .restricted: return "denied"
        case .notDetermined: return "notDetermined"
        @unknown default: return "unknown"
        }
    }

    // requestLocation false: silent resume at launch, the permission prompt only follows the user turning alerts on.
    func enable(server: URL, token: String, cursor: Int, requestLocation: Bool) {
        guard Self.backgroundLocationDeclared else { return }
        UserDefaults.standard.set(server.absoluteString, forKey: Self.serverKey)
        UserDefaults.standard.set(cursor, forKey: Self.cursorKey)
        Self.saveToken(token)
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
        DispatchQueue.main.async {
            if requestLocation { self.location.requestAlwaysAuthorization() }
            self.startIfAuthorized()
        }
    }

    func disable() {
        UserDefaults.standard.removeObject(forKey: Self.serverKey)
        UserDefaults.standard.removeObject(forKey: Self.cursorKey)
        Self.deleteToken()
        DispatchQueue.main.async { self.stop() }
    }

    func resumeIfEnabled() {
        guard isEnabled else { return }
        startIfAuthorized()
    }

    private func startIfAuthorized() {
        let status = location.authorizationStatus
        guard isEnabled, status == .authorizedAlways || status == .authorizedWhenInUse else { return }
        location.allowsBackgroundLocationUpdates = true
        location.pausesLocationUpdatesAutomatically = false
        location.showsBackgroundLocationIndicator = false
        location.desiredAccuracy = kCLLocationAccuracyThreeKilometers
        location.distanceFilter = 1000
        location.startUpdatingLocation()
        if status == .authorizedAlways { location.startMonitoringSignificantLocationChanges() }
        if timer == nil {
            let tick = Timer(timeInterval: Self.pollInterval, repeats: true) { [weak self] _ in self?.tick() }
            RunLoop.main.add(tick, forMode: .common)
            timer = tick
        }
        poll()
    }

    private func stop() {
        timer?.invalidate()
        timer = nil
        location.stopUpdatingLocation()
        location.stopMonitoringSignificantLocationChanges()
        location.allowsBackgroundLocationUpdates = false
    }

    private func tick() {
        // Serveur injoignable (hors VPN): on espace les essais pour la batterie.
        if failures > 0 && skippedTicks < min(failures, Self.maxBackoffTicks) { skippedTicks += 1; return }
        skippedTicks = 0
        poll()
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) { startIfAuthorized() }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if Date().timeIntervalSince(lastPollAt) >= Self.pollInterval { poll() }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    private func poll() {
        guard Thread.isMainThread else { DispatchQueue.main.async { self.poll() }; return }
        guard !polling, let base = UserDefaults.standard.string(forKey: Self.serverKey), let token = Self.readToken(),
              var components = URLComponents(string: base) else { return }
        components.path = "/api/mobile/background-alerts/poll"
        components.queryItems = [URLQueryItem(name: "after", value: String(UserDefaults.standard.integer(forKey: Self.cursorKey)))]
        guard let url = components.url else { return }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        polling = true
        lastPollAt = Date()
        let application = UIApplication.shared
        var background = UIBackgroundTaskIdentifier.invalid
        background = application.beginBackgroundTask(withName: "noyau-alerts") {
            application.endBackgroundTask(background)
            background = .invalid
        }
        session.dataTask(with: request) { [weak self] data, response, error in
            DispatchQueue.main.async {
                self?.finish(data: data, response: response, error: error)
                if background != .invalid { application.endBackgroundTask(background); background = .invalid }
            }
        }.resume()
    }

    private func finish(data: Data?, response: URLResponse?, error: Error?) {
        polling = false
        guard error == nil, let http = response as? HTTPURLResponse else { failures += 1; return }
        if http.statusCode == 401 { disable(); return }
        guard http.statusCode == 200, let data = data,
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let cursor = json["cursor"] as? Int else { failures += 1; return }
        failures = 0
        UserDefaults.standard.set(cursor, forKey: Self.cursorKey)
        // Au premier plan l'app signale deja elle-meme la fin de l'agent.
        guard UIApplication.shared.applicationState != .active else { return }
        for item in json["items"] as? [[String: Any]] ?? [] { show(item) }
    }

    private func show(_ item: [String: Any]) {
        let content = UNMutableNotificationContent()
        content.title = item["title"] as? String ?? "Noyau"
        content.body = item["body"] as? String ?? ""
        content.sound = .default
        content.userInfo = ["cap_extra": ["module": "server", "url": item["url"] as? String ?? "/"]]
        let tag = item["tag"] as? String ?? ""
        let identifier = "noyau-bg-" + (tag.isEmpty ? String(item["id"] as? Int ?? 0) : tag)
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: identifier, content: content, trigger: nil))
    }

    private static func tokenQuery() -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: tokenAccount]
    }

    private static func saveToken(_ token: String) {
        deleteToken()
        var query = tokenQuery()
        query[kSecValueData as String] = Data(token.utf8)
        // Lisible en arriere-plan apres le premier deverrouillage: l'iPhone reste verrouille la plupart du temps.
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(query as CFDictionary, nil)
    }

    private static func readToken() -> String? {
        var query = tokenQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static func deleteToken() { SecItemDelete(tokenQuery() as CFDictionary) }
}

@objc(NoyauBackgroundAlertsPlugin)
public class NoyauBackgroundAlertsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NoyauBackgroundAlertsPlugin"
    public let jsName = "NoyauBackgroundAlerts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "enable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise)
    ]

    @objc func enable(_ call: CAPPluginCall) {
        guard let value = call.getString("server"), let server = URL(string: value), let token = call.getString("token"), !token.isEmpty,
              let home = NoyauPinnedHttpHandler.bundledOrigin(), server.scheme == "https", server.host?.lowercased() == home.host?.lowercased(),
              (server.port ?? 443) == (home.port ?? 443) else { call.reject("Serveur d’alertes invalide."); return }
        NoyauBackgroundAlerts.shared.enable(server: server, token: token, cursor: call.getInt("cursor") ?? 0, requestLocation: call.getBool("requestLocation") ?? true)
        call.resolve()
    }

    @objc func disable(_ call: CAPPluginCall) {
        NoyauBackgroundAlerts.shared.disable()
        call.resolve()
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["enabled": NoyauBackgroundAlerts.shared.isEnabled, "location": NoyauBackgroundAlerts.shared.locationStatus])
        }
    }
}
