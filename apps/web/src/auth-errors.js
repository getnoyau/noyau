// SPDX-License-Identifier: AGPL-3.0-only
import { trEnglish } from "./i18n.js";
// Erreur de connexion lisible : un titre court et ce qu'il faut faire. tr injecté pour rester testable sous Node.
export function authError(reason, { tr = trEnglish, host = "", online = true, fallback = "Sign-in failed." } = {}) {
  if (!reason) return null;
  const code = reason.body?.code || reason.code || "";
  if (reason.status === 429) {
    const minutes = Math.max(1, Math.ceil((reason.retryAfter || 60) / 60));
    return { title: tr("auth.tooManyAttempts"), detail: minutes === 1 ? tr("auth.tryAgainMinute") : tr("auth.tryAgainMinutes", minutes) };
  }
  if (code === "profile-disabled") return { title: tr("auth.accountSuspended"), detail: tr("auth.administratorSuspendedAccountDataKept") };
  if (code === "profile-pending") return { title: tr("auth.accountAwaitingApproval"), detail: tr("auth.administratorMustAcceptRequestFirst") };
  if (code === "invalid-credentials") return { title: tr("auth.incorrectUsernamePassword"), detail: tr("auth.checkCapitalLettersKeyboardLayout") };
  if (code === "signup-closed") return { title: tr("auth.signUpsClosed"), detail: tr("auth.askPersonWhoRunsNoyau") };
  if (reason.network || reason.status === 0 || reason.name === "TypeError") {
    return online
      ? { title: tr("auth.noyauNotResponding"), detail: host ? tr("auth.serverCannotReachedTryAgainFew", host) : tr("auth.serverCannotReachedTryAgain") }
      : { title: tr("auth.noNetworkConnection"), detail: tr("auth.deviceNotConnectedAnyNetwork") };
  }
  return { title: reason.message || tr(fallback) };
}

// Écran « Noyau ne répond pas » : distingue l'absence de réseau du serveur injoignable, et dit quoi faire.
export function connectionState({ online = true, native = false, store = false, address = "" } = {}, tr = trEnglish) {
  if (!online) return { kind: "network", title: tr("auth.noNetworkConnection"), lead: tr("auth.deviceNotConnectedAnyNetworkNoyau") };
  return {
    kind: "server",
    title: tr("common.serverUnreachable"),
    lead: native && !store
      ? tr("auth.networkWorksButServerNotAnswering")
      : tr("auth.networkWorksButServerNot"),
    address,
  };
}

// Adresse affichée sans le schéma ni la barre finale : « atlas.local:4242 ».
export function displayAddress(url = "") {
  return String(url || "").replace(/^[a-z]+:\/\//i, "").replace(/\/+$/, "");
}
