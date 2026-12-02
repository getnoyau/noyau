// SPDX-License-Identifier: AGPL-3.0-only
// Capteur réel et erreurs du coffre biométrique : codes natifs (iOS, Android), serveur et réseau ramenés à une phrase claire.
import { tr, trKey } from "./i18n.js";

// « kind » renvoyé par BiometricVault.status (iOS : faceid/touchid/opticid ; Android : fingerprint/face/iris/biometric).
const SENSORS = {
  faceid: { name: "Face ID", with: "Face ID", icon: "faceId" },
  touchid: { name: "Touch ID", with: "Touch ID", icon: "fingerprint" },
  opticid: { name: "Optic ID", with: "Optic ID", icon: "faceId" },
  fingerprint: { name: trKey("Empreinte digitale"), with: trKey("ton empreinte"), icon: "fingerprint" },
  face: { name: trKey("Reconnaissance faciale"), with: trKey("ton visage"), icon: "faceId" },
  iris: { name: trKey("Reconnaissance de l’iris"), with: trKey("ton iris"), icon: "faceId" },
  biometric: { name: trKey("Biométrie"), with: trKey("la biométrie"), icon: "fingerprint" },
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
  return { kind, icon: sensor.icon, name: tr(sensor.name), with: withName, unlock: tr("Déverrouiller avec {0}", withName) };
}

// tone : quiet = simple rappel (annulation), warning = à corriger côté téléphone, error = l'accès doit être refait.
// action : retry = réessayer la biométrie ; wait = réessayer plus tard ; relogin = mot de passe puis réactivation.
const MESSAGES = {
  CANCELLED: { tone: "quiet", action: "retry", title: "", detail: trKey("Déverrouillage annulé. Touche le bouton quand tu es prêt.") },
  BUSY: { tone: "quiet", action: "retry", title: "", detail: trKey("Une vérification est déjà en cours.") },
  FAILED: { tone: "warning", action: "retry", title: trKey("Non reconnu"), detail: trKey("Réessaie avec {0}, ou utilise ton mot de passe.") },
  LOCKOUT: { tone: "warning", action: "wait", title: trKey("Trop d’essais"), detail: trKey("La biométrie est bloquée quelques instants. Patiente 30 secondes puis réessaie, ou utilise ton mot de passe.") },
  LOCKOUT_PERMANENT: { tone: "warning", action: "wait", title: trKey("Biométrie bloquée"), detail: trKey("Trop d’essais : verrouille puis déverrouille ton téléphone avec son code, puis réessaie. Ou utilise ton mot de passe.") },
  INVALIDATED: { tone: "error", action: "relogin", title: trKey("Biométrie modifiée"), detail: trKey("Les visages ou empreintes enregistrés sur ce téléphone ont changé. Par sécurité, reconnecte-toi avec ton mot de passe, puis réactive le déverrouillage dans Réglages.") },
  NOT_ENROLLED: { tone: "warning", action: "retry", title: trKey("Aucune biométrie enregistrée"), detail: trKey("Ajoute un visage ou une empreinte dans les réglages du téléphone, puis réessaie. Ou utilise ton mot de passe.") },
  NO_PASSCODE: { tone: "warning", action: "retry", title: trKey("Code du téléphone requis"), detail: trKey("Définis un code de verrouillage dans les réglages du téléphone pour utiliser la biométrie, ou utilise ton mot de passe.") },
  UNAVAILABLE: { tone: "warning", action: "retry", title: trKey("Capteur indisponible"), detail: trKey("Le capteur biométrique ne répond pas pour le moment. Réessaie dans un instant, ou utilise ton mot de passe.") },
  // A keychain read can fail for a moment (app switch, phone locking): retry, never revoke the phone from here.
  VAULT: { tone: "warning", action: "retry", title: trKey("Coffre illisible"), detail: trKey("Le coffre sécurisé de ce téléphone n’a pas pu être lu. Réessaie ; si ça continue, utilise ton mot de passe.") },
  EXPIRED: { tone: "error", action: "relogin", title: trKey("Accès expiré"), detail: trKey("Le déverrouillage de cet appareil a expiré après 30 jours. Reconnecte-toi avec ton mot de passe pour le renouveler.") },
  REVOKED: { tone: "error", action: "relogin", title: trKey("Accès révoqué"), detail: trKey("Cet appareil n’est plus autorisé : son accès a été révoqué ou a expiré. Reconnecte-toi avec ton mot de passe.") },
  OFFLINE: { tone: "warning", action: "retry", title: trKey("Serveur injoignable"), detail: trKey("Vérifie ta connexion ou ton VPN, puis réessaie.") },
  SERVER: { tone: "warning", action: "retry", title: trKey("Erreur du serveur"), detail: trKey("Le serveur Noyau a rencontré un problème. Réessaie dans un instant.") },
  RATE_LIMITED: { tone: "warning", action: "wait", title: trKey("Trop de tentatives"), detail: trKey("Le serveur bloque les essais quelques minutes. Patiente avant de réessayer.") },
  WRONG_PASSWORD: { tone: "warning", action: "retry", title: trKey("Mot de passe incorrect"), detail: trKey("Vérifie le mot de passe de ce compte et réessaie.") },
  DEVICE_LIMIT: { tone: "warning", action: "retry", title: trKey("Dix appareils maximum"), detail: trKey("Révoque un ancien appareil dans la liste ci-dessous, puis réessaie.") },
  UNKNOWN: { tone: "warning", action: "retry", title: trKey("Le déverrouillage n’a pas abouti"), detail: trKey("Réessaie, ou utilise ton mot de passe.") },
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
    if (code === "CANCELLED") detail = tr("Activation annulée. Tu peux réessayer quand tu veux.");
    else if (entry.action === "relogin" || code === "UNKNOWN" || code === "VAULT") detail = tr("L’activation n’a pas abouti. Réessaie ; si le problème continue, redémarre l’application.");
  }
  return { code, tone: entry.tone, action: entry.action, title: entry.title ? tr(entry.title) : "", detail };
}

// Capteur absent ou non configuré, d'après status() : raison à afficher dans Réglages.
export function biometricUnavailableReason(status = {}) {
  const code = status.reason;
  if (code === "NOT_ENROLLED") return tr("Ajoute un visage ou une empreinte dans les réglages du téléphone pour l’activer ici.");
  if (code === "NO_PASSCODE") return tr("Définis d’abord un code de verrouillage dans les réglages du téléphone.");
  if (code === "LOCKOUT" || code === "LOCKOUT_PERMANENT") return tr("Biométrie bloquée après trop d’essais : déverrouille ton téléphone avec son code, puis reviens ici.");
  return tr("Ce téléphone n’a pas de capteur biométrique fort disponible.");
}
