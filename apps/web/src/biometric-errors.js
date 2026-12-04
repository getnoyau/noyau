// SPDX-License-Identifier: AGPL-3.0-only
// Capteur réel et erreurs du coffre biométrique : codes natifs (iOS, Android), serveur et réseau ramenés à une phrase claire.
import { tr, trKey } from "./i18n.js";

// « kind » renvoyé par BiometricVault.status (iOS : faceid/touchid/opticid ; Android : fingerprint/face/iris/biometric).
const SENSORS = {
  faceid: { name: "Face ID", with: "Face ID", icon: "faceId" },
  touchid: { name: "Touch ID", with: "Touch ID", icon: "fingerprint" },
  opticid: { name: "Optic ID", with: "Optic ID", icon: "faceId" },
  fingerprint: { name: trKey("biometric.fingerprintLong"), with: trKey("biometric.fingerprint"), icon: "fingerprint" },
  face: { name: trKey("biometric.faceUnlock"), with: trKey("biometric.face"), icon: "faceId" },
  iris: { name: trKey("biometric.irisRecognition"), with: trKey("biometric.iris"), icon: "faceId" },
  biometric: { name: trKey("biometric.biometrics"), with: trKey("biometric.biometrics2"), icon: "fingerprint" },
};

// Anciens libellés enregistrés avant « kind » (« Face ID · ios », « Empreinte · android »…).
export function sensorKind({ kind, label, platform } = {}) {
  if (SENSORS[kind]) return kind;
  const text = String(label || "").toLowerCase();
  if (text.includes("face id")) return "faceid";
  if (text.includes("touch id")) return "touchid";
  if (text.includes("optic id")) return "opticid";
  if (/empreinte \/ visage|fingerprint \/ face/.test(text)) return "biometric";
  if (/empreinte|fingerprint/.test(text)) return "fingerprint";
  if (/faciale|visage|face/.test(text)) return "face";
  if (/iris/.test(text)) return "iris";
  return platform === "ios" || /\bios\b/.test(text) ? "faceid" : "biometric";
}

export function biometricSensor(source) {
  const kind = sensorKind(typeof source === "string" ? { kind: source } : source);
  const sensor = SENSORS[kind];
  const withName = tr(sensor.with);
  return { kind, icon: sensor.icon, name: tr(sensor.name), with: withName, unlock: tr("biometric.unlock", withName) };
}

// tone : quiet = simple rappel (annulation), warning = à corriger côté téléphone, error = l'accès doit être refait.
// action : retry = réessayer la biométrie ; wait = réessayer plus tard ; relogin = mot de passe puis réactivation.
const MESSAGES = {
  CANCELLED: { tone: "quiet", action: "retry", title: "", detail: trKey("biometric.unlockCancelledTapButtonWhen") },
  BUSY: { tone: "quiet", action: "retry", title: "", detail: trKey("biometric.checkAlreadyProgress") },
  FAILED: { tone: "warning", action: "retry", title: trKey("biometric.notRecognised"), detail: trKey("biometric.tryAgainUsePassword") },
  LOCKOUT: { tone: "warning", action: "wait", title: trKey("biometric.tooManyAttempts"), detail: trKey("biometric.biometricsLockedMomentWait30") },
  LOCKOUT_PERMANENT: { tone: "warning", action: "wait", title: trKey("biometric.biometricsLocked"), detail: trKey("biometric.tooManyAttemptsLockPhone") },
  INVALIDATED: { tone: "error", action: "relogin", title: trKey("biometric.biometricsChanged"), detail: trKey("biometric.facesFingerprintsSavedPhoneHave") },
  NOT_ENROLLED: { tone: "warning", action: "retry", title: trKey("biometric.noBiometricsEnrolled"), detail: trKey("biometric.addFaceFingerprintPhonesSettingsThen") },
  NO_PASSCODE: { tone: "warning", action: "retry", title: trKey("biometric.phonePasscodeRequired"), detail: trKey("biometric.setLockPasscodePhonesSettings") },
  UNAVAILABLE: { tone: "warning", action: "retry", title: trKey("biometric.sensorUnavailable"), detail: trKey("biometric.biometricSensorIsntRespondingRight") },
  // A keychain read can fail for a moment (app switch, phone locking): retry, never revoke the phone from here.
  VAULT: { tone: "warning", action: "retry", title: trKey("biometric.vaultUnreadable"), detail: trKey("biometric.secureVaultPhoneCouldNot") },
  EXPIRED: { tone: "error", action: "relogin", title: trKey("biometric.accessExpired"), detail: trKey("biometric.unlockingDeviceExpiredAfter30") },
  REVOKED: { tone: "error", action: "relogin", title: trKey("biometric.accessRevoked"), detail: trKey("biometric.deviceNoLongerAuthorisedAccess") },
  OFFLINE: { tone: "warning", action: "retry", title: trKey("common.serverUnreachable"), detail: trKey("biometric.checkConnectionVpnThenTry") },
  SERVER: { tone: "warning", action: "retry", title: trKey("biometric.serverError"), detail: trKey("biometric.noyauServerRanIntoProblem") },
  RATE_LIMITED: { tone: "warning", action: "wait", title: trKey("biometric.tooManyAttemptsAttempts"), detail: trKey("biometric.serverBlockingAttemptsFewMinutes") },
  WRONG_PASSWORD: { tone: "warning", action: "retry", title: trKey("biometric.wrongPassword"), detail: trKey("biometric.checkAccountsPasswordTryAgain") },
  DEVICE_LIMIT: { tone: "warning", action: "retry", title: trKey("biometric.tenDevicesMaximum"), detail: trKey("biometric.revokeOldDeviceListBelow") },
  UNKNOWN: { tone: "warning", action: "retry", title: trKey("biometric.unlockingDidntWork"), detail: trKey("biometric.tryAgainUsePassword2") },
};
export const BIOMETRIC_ERROR_CODES = Object.keys(MESSAGES);

// Anciennes versions des plugins (CANCELLED fourre-tout) et codes Capacitor génériques.
const ALIASES = { INVALID: "VAULT", STORAGE: "VAULT", UNIMPLEMENTED: "UNAVAILABLE", NOT_ENABLED: "VAULT" };

export function biometricErrorCode(error, { context = "unlock" } = {}) {
  if (!error) return "UNKNOWN";
  const code = typeof error === "string" ? error : String(error.code || "");
  if (MESSAGES[code] && code !== "UNKNOWN") return code;
  if (ALIASES[code]) return ALIASES[code];
  const status = Number(error.status || error.statusCode || 0);
  if (status) {
    if (error.serverCode && MESSAGES[error.serverCode]) return error.serverCode;
    if (status === 429) return "RATE_LIMITED";
    if (status === 401 || status === 403) return context === "enroll" ? "WRONG_PASSWORD" : "REVOKED";
    if (status === 409) return "DEVICE_LIMIT";
    if (status >= 500) return "SERVER";
    return "UNKNOWN";
  }
  // fetch : TypeError (hors ligne), AbortSignal.timeout : TimeoutError / AbortError.
  if (error.name === "TypeError" || error.name === "TimeoutError" || error.name === "AbortError") return "OFFLINE";
  if (error instanceof SyntaxError) return "VAULT";
  return "UNKNOWN";
}

// { code, tone, action, title, detail } prêt à afficher ; jamais le texte technique de l'erreur.
export function describeBiometricError(error, { sensor, context = "unlock" } = {}) {
  const code = biometricErrorCode(error, { context });
  const entry = MESSAGES[code];
  const withName = (sensor || biometricSensor("biometric")).with;
  let detail = tr(entry.detail, withName);
  if (context === "enroll") {
    if (code === "CANCELLED") detail = tr("biometric.activationCancelledCanTryAgain");
    else if (entry.action === "relogin" || code === "UNKNOWN" || code === "VAULT") detail = tr("biometric.activationDidntWorkTryAgain");
  }
  return { code, tone: entry.tone, action: entry.action, title: entry.title ? tr(entry.title) : "", detail };
}

// Capteur absent ou non configuré, d'après status() : raison à afficher dans Réglages.
export function biometricUnavailableReason(status = {}) {
  const code = status.reason;
  if (code === "NOT_ENROLLED") return tr("biometric.addFaceFingerprintPhonesSettings");
  if (code === "NO_PASSCODE") return tr("biometric.firstSetLockPasscodePhones");
  if (code === "LOCKOUT" || code === "LOCKOUT_PERMANENT") return tr("biometric.biometricsLockedAfterTooMany");
  return tr("biometric.phoneHasNoStrongBiometric");
}
