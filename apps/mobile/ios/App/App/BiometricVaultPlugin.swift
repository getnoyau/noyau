// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Capacitor
import LocalAuthentication
import Security
import CryptoKit

// Codes partagés avec Android (BiometricVaultPlugin.java) et src/biometric-errors.js :
// CANCELLED, FAILED, LOCKOUT_PERMANENT, INVALIDATED, NOT_ENROLLED, NO_PASSCODE, UNAVAILABLE, VAULT, BUSY.
@objc(BiometricVaultPlugin)
public class BiometricVaultPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BiometricVaultPlugin"
    public let jsName = "BiometricVault"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "enroll", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]
    private var busy = false
    private func query(_ call: CAPPluginCall) -> [String: Any]? {
        guard let scope = call.getString("scope"), scope.count >= 8, scope.count <= 300 else { return nil }
        let account = SHA256.hash(data: Data(scope.utf8)).map { String(format: "%02x", $0) }.joined()
        return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "com.noyau.biometric", kSecAttrAccount as String: account]
    }
    // Pas de repli sur le code de l'appareil : le secret est lié à la biométrie inscrite (.biometryCurrentSet).
    private func context(_ call: CAPPluginCall? = nil) -> LAContext {
        let context = LAContext()
        context.localizedFallbackTitle = ""
        if let cancel = call?.getString("cancel"), !cancel.isEmpty, cancel.count <= 40 { context.localizedCancelTitle = cancel }
        context.touchIDAuthenticationAllowableReuseDuration = 0
        return context
    }
    private func reason(_ call: CAPPluginCall, _ fallback: String) -> String {
        guard let text = call.getString("reason"), !text.isEmpty, text.count <= 160 else { return fallback }
        return text
    }
    private func kind(_ type: LABiometryType) -> String {
        switch type {
        case .faceID: return "faceid"
        case .touchID: return "touchid"
        default:
            if #available(iOS 17.0, *), type == .opticID { return "opticid" }
            return "biometric"
        }
    }
    private func label(_ type: LABiometryType) -> String {
        switch kind(type) {
        case "faceid": return "Face ID"
        case "touchid": return "Touch ID"
        case "opticid": return "Optic ID"
        default: return "Face ID / Touch ID"
        }
    }
    private func code(_ error: Error?) -> String {
        guard let error = error as? LAError else { return "UNAVAILABLE" }
        switch error.code {
        case .userCancel, .systemCancel, .appCancel, .userFallback: return "CANCELLED"
        case .authenticationFailed: return "FAILED"
        case .biometryLockout: return "LOCKOUT_PERMANENT"
        case .biometryNotEnrolled: return "NOT_ENROLLED"
        case .passcodeNotSet: return "NO_PASSCODE"
        default: return "UNAVAILABLE"
        }
    }
    // Échec du trousseau : la cause précise se lit dans l'état de la biométrie à cet instant.
    private func keychainCode(_ status: OSStatus) -> String {
        switch status {
        case errSecUserCanceled: return "CANCELLED"
        case errSecItemNotFound: return "INVALIDATED"
        case errSecAuthFailed, errSecInteractionNotAllowed, errSecNotAvailable:
            var error: NSError?
            if !LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) { return code(error) }
            return status == errSecAuthFailed ? "FAILED" : "UNAVAILABLE"
        default: return "VAULT"
        }
    }
    @objc func status(_ call: CAPPluginCall) {
        let context = context(); var error: NSError?
        let available = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
        call.resolve(["available": available, "kind": kind(context.biometryType), "label": label(context.biometryType), "reason": available ? "" : code(error), "code": error?.code ?? 0])
    }
    @objc func enroll(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard !self.busy else { call.reject("Authentification déjà en cours.", "BUSY"); return }
            guard let query = self.query(call), let value = call.getString("value"), value.count >= 20, value.count <= 4096 else { call.reject("Association invalide.", "VAULT"); return }
            self.busy = true
            let context = self.context(call)
            context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: self.reason(call, "Activer le déverrouillage de Noyau sur cet appareil")) { success, failure in
                guard success else { let code = self.code(failure); DispatchQueue.main.async { self.busy = false; call.reject("Authentification refusée.", code) }; return }
                var error: Unmanaged<CFError>?
                guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, &error) else { DispatchQueue.main.async { self.busy = false; call.reject("Protection du coffre indisponible.", "NO_PASSCODE") }; return }
                var item = query
                item[kSecValueData as String] = Data(value.utf8)
                item[kSecAttrAccessControl as String] = access
                SecItemDelete(query as CFDictionary)
                let result = SecItemAdd(item as CFDictionary, nil)
                DispatchQueue.main.async { self.busy = false; if result == errSecSuccess { call.resolve() } else { call.reject("Enregistrement sécurisé impossible.", result == errSecDecode || result == errSecParam ? "VAULT" : "NO_PASSCODE") } }
            }
        }
    }
    @objc func unlock(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard !self.busy else { call.reject("Authentification déjà en cours.", "BUSY"); return }
            guard var query = self.query(call) else { call.reject("Association invalide.", "VAULT"); return }
            var availability: NSError?
            let probe = self.context(call)
            if !probe.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &availability) { call.reject("Biométrie indisponible.", self.code(availability)); return }
            self.busy = true
            query[kSecUseAuthenticationContext as String] = probe
            query[kSecUseOperationPrompt as String] = self.reason(call, "Déverrouiller Noyau")
            query[kSecReturnData as String] = true
            query[kSecMatchLimit as String] = kSecMatchLimitOne
            DispatchQueue.global(qos: .userInitiated).async {
                var result: CFTypeRef?
                let status = SecItemCopyMatching(query as CFDictionary, &result)
                let failure = status == errSecSuccess ? "" : self.keychainCode(status)
                DispatchQueue.main.async {
                    self.busy = false
                    if status == errSecSuccess, let data = result as? Data, let value = String(data: data, encoding: .utf8) { call.resolve(["value": value]) }
                    else { call.reject("Déverrouillage refusé.", failure.isEmpty ? "VAULT" : failure) }
                }
            }
        }
    }
    @objc func clear(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard !self.busy else { call.reject("Authentification déjà en cours.", "BUSY"); return }
            guard let query = self.query(call) else { call.reject("Association invalide.", "VAULT"); return }
            let status = SecItemDelete(query as CFDictionary)
            if status == errSecSuccess || status == errSecItemNotFound { call.resolve() } else { call.reject("Suppression du coffre impossible.", "VAULT") }
        }
    }
}
