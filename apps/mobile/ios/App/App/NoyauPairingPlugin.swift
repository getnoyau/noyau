// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import CryptoKit
import Foundation
import Network
import Security
import UIKit

// Per-origin certificate pins for servers paired over the Wi-Fi (see docs/audits/wifi-pairing.md).
// A pin is the base64 SHA-256 of the leaf certificate's DER SubjectPublicKeyInfo, like the server computes it.
enum NoyauPins {
    private static let key = "noyau.pins.v1"
    private static let lock = NSLock()
    private static var observed: [String: String] = [:]

    static func origin(host: String, port: Int) -> String { "https://\(host.lowercased()):\(port)" }

    static func origin(of url: URL) -> String? {
        guard url.scheme?.lowercased() == "https" || url.scheme?.lowercased() == "wss", let host = url.host else { return nil }
        return origin(host: host, port: url.port ?? 443)
    }

    static func isPrivateLan(_ host: String) -> Bool {
        let parts = host.split(separator: ".").compactMap { Int($0) }
        guard parts.count == 4, host.split(separator: ".").count == 4, parts.allSatisfy({ (0...255).contains($0) }) else { return false }
        return parts[0] == 10 || (parts[0] == 192 && parts[1] == 168) || (parts[0] == 172 && (16...31).contains(parts[1]))
    }

    static func pinned(_ origin: String) -> String? {
        (UserDefaults.standard.dictionary(forKey: key) as? [String: String])?[origin]
    }

    static func observe(_ origin: String, _ spki: String) { lock.lock(); observed[origin] = spki; lock.unlock() }

    // Only a key this app measured itself on that origin during this run can become a pin.
    static func store(_ origin: String, _ spki: String) -> Bool {
        lock.lock(); let seen = observed[origin]; lock.unlock()
        guard seen == spki else { return false }
        var pins = (UserDefaults.standard.dictionary(forKey: key) as? [String: String]) ?? [:]
        pins[origin] = spki
        UserDefaults.standard.set(pins, forKey: key)
        return true
    }

    // Handles the challenge when host:port is pinned (strict key match); returns false to let the caller decide otherwise.
    static func validate(_ challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) -> Bool {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let expected = pinned(origin(host: space.host, port: space.port)) else { return false }
        guard let trust = space.serverTrust, measure(trust) == expected else {
            completionHandler(.cancelAuthenticationChallenge, nil); return true
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
        return true
    }

    static func measure(_ trust: SecTrust) -> String? {
        guard let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
              let spki = subjectPublicKeyInfo([UInt8](SecCertificateCopyData(leaf) as Data)) else { return nil }
        return Data(SHA256.hash(data: Data(spki))).base64EncodedString()
    }

    private static func element(_ der: [UInt8], _ at: Int) -> (tag: UInt8, body: Int, end: Int)? {
        guard at + 2 <= der.count else { return nil }
        var length = Int(der[at + 1]); var header = 2
        if length & 0x80 != 0 {
            let count = length & 0x7f
            guard (1...3).contains(count), at + 2 + count <= der.count else { return nil }
            length = 0
            for index in 0..<count { length = (length << 8) | Int(der[at + 2 + index]) }
            header += count
        }
        guard at + header + length <= der.count else { return nil }
        return (der[at], at + header, at + header + length)
    }

    // Certificate ::= SEQUENCE { tbsCertificate SEQUENCE { [0] version?, serial, signature, issuer, validity, subject, spki, ... } }
    static func subjectPublicKeyInfo(_ der: [UInt8]) -> [UInt8]? {
        guard let certificate = element(der, 0), certificate.tag == 0x30,
              let tbs = element(der, certificate.body), tbs.tag == 0x30 else { return nil }
        var cursor = tbs.body
        if let version = element(der, cursor), version.tag == 0xA0 { cursor = version.end }
        for index in 0..<6 {
            guard cursor < tbs.end, let field = element(der, cursor) else { return nil }
            if index == 5 { return field.tag == 0x30 ? Array(der[cursor..<field.end]) : nil }
            cursor = field.end
        }
        return nil
    }
}

// Pairing-only session: accepts the unknown certificate but records its key; no cookies, no cache, no redirects.
private final class NoyauPairingSession: NSObject, URLSessionTaskDelegate {
    let origin: String
    let measureOnly: Bool
    var spki: String?

    init(origin: String, measureOnly: Bool) { self.origin = origin; self.measureOnly = measureOnly }

    static func configuration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 10
        return configuration
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = challenge.protectionSpace.serverTrust, let measured = NoyauPins.measure(trust) else {
            completionHandler(.cancelAuthenticationChallenge, nil); return
        }
        spki = measured
        NoyauPins.observe(origin, measured)
        // The pairing protocol authenticates this key (commitment + code); a probe sends no HTTP request at all.
        if measureOnly { completionHandler(.cancelAuthenticationChallenge, nil) } else { completionHandler(.useCredential, URLCredential(trust: trust)) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@objc(NoyauPairingPlugin)
public class NoyauPairingPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NoyauPairingPlugin"
    public let jsName = "NoyauPairing"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "browse", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "post", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "probe", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pin", returnType: CAPPluginReturnPromise)
    ]
    private let queue = DispatchQueue(label: "noyau.pairing.browse")

    private func target(_ value: String?, pairingPath: Bool) -> (URL, String)? {
        guard let value = value, let url = URL(string: value), url.scheme == "https", let host = url.host,
              NoyauPins.isPrivateLan(host), url.user == nil, url.query == nil,
              !pairingPath || url.path.hasPrefix("/api/pairing/"), let origin = NoyauPins.origin(of: url) else { return nil }
        return (url, origin)
    }

    @objc func info(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["device": UIDevice.current.name]) }
    }

    @objc func post(_ call: CAPPluginCall) {
        guard let (url, origin) = target(call.getString("url"), pairingPath: true), let body = call.getString("body"), body.utf8.count <= 16_384 else {
            call.reject("Adresse de connexion invalide."); return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(body.utf8)
        let delegate = NoyauPairingSession(origin: origin, measureOnly: false)
        let session = URLSession(configuration: NoyauPairingSession.configuration(), delegate: delegate, delegateQueue: nil)
        session.dataTask(with: request) { data, response, error in
            defer { session.finishTasksAndInvalidate() }
            guard error == nil, let response = response as? HTTPURLResponse, let spki = delegate.spki else {
                call.reject(error?.localizedDescription ?? "Serveur injoignable."); return
            }
            call.resolve(["status": response.statusCode, "body": String(data: (data ?? Data()).prefix(65_536), encoding: .utf8) ?? "", "spki": spki])
        }.resume()
    }

    @objc func probe(_ call: CAPPluginCall) {
        guard let (url, origin) = target(call.getString("url"), pairingPath: false) else { call.reject("Adresse invalide."); return }
        let delegate = NoyauPairingSession(origin: origin, measureOnly: true)
        let session = URLSession(configuration: NoyauPairingSession.configuration(), delegate: delegate, delegateQueue: nil)
        var request = URLRequest(url: url); request.httpMethod = "HEAD"
        session.dataTask(with: request) { _, _, _ in
            defer { session.finishTasksAndInvalidate() }
            if let spki = delegate.spki { call.resolve(["spki": spki]) } else { call.reject("Serveur injoignable.") }
        }.resume()
    }

    @objc func pin(_ call: CAPPluginCall) {
        guard let value = call.getString("origin"), let url = URL(string: value), let host = url.host, NoyauPins.isPrivateLan(host),
              let origin = NoyauPins.origin(of: url), let spki = call.getString("spki"), NoyauPins.store(origin, spki) else {
            call.reject("Certificat non vérifié pendant cette connexion."); return
        }
        call.resolve()
    }

    // Bonjour browse for _noyau._tcp, each service resolved to its IPv4 address with a short TCP connect.
    @objc func browse(_ call: CAPPluginCall) {
        #if NOYAU_WIDGET_DEMO
        // The demo build never looks for a server: a real Noyau may be on this network.
        call.resolve(["servers": []])
        return
        #endif
        let timeout = min(max(call.getDouble("timeout") ?? 4000, 1000), 10_000) / 1000
        let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_noyau._tcp", domain: nil), using: .tcp)
        var found: [String: [String: Any]] = [:]
        var pending: [String: NWConnection] = [:]
        var finished = false
        let finish: (String?) -> Void = { failure in
            guard !finished else { return }
            finished = true
            browser.cancel()
            pending.values.forEach { $0.cancel() }
            if let failure = failure { call.reject(failure, "local-network") } else { call.resolve(["servers": Array(found.values)]) }
        }
        let denied = "Accès au réseau local refusé : autorisez Noyau dans Réglages › Confidentialité › Réseau local."
        browser.stateUpdateHandler = { state in
            switch state {
            case .failed: finish(denied)
            // kDNSServiceErr_PolicyDenied: the user refused the local network permission.
            case let .waiting(error): if case let .dns(code) = error, code == -65570 { finish(denied) }
            default: break
            }
        }
        browser.browseResultsChangedHandler = { results, _ in
            for result in results {
                guard case let .service(name, _, _, _) = result.endpoint, pending[name] == nil, found[name] == nil else { continue }
                var txt: [String: String] = [:]
                if case let .bonjour(record) = result.metadata { txt = record.dictionary }
                let parameters = NWParameters.tcp
                (parameters.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options)?.version = .v4
                let connection = NWConnection(to: result.endpoint, using: parameters)
                pending[name] = connection
                connection.stateUpdateHandler = { state in
                    guard case .ready = state else { if case .failed = state { pending[name] = nil }; return }
                    if case let .hostPort(host, port)? = connection.currentPath?.remoteEndpoint, case let .ipv4(address) = host {
                        let ip = "\(address)".split(separator: "%").first.map(String.init) ?? ""
                        found[name] = ["name": txt["name"] ?? name, "id": txt["id"] ?? "", "addresses": txt["a"] ?? "", "host": ip, "port": Int(port.rawValue)]
                    }
                    pending[name] = nil
                    connection.cancel()
                }
                connection.start(queue: self.queue)
            }
        }
        browser.start(queue: queue)
        queue.asyncAfter(deadline: .now() + timeout) { finish(nil) }
    }
}
