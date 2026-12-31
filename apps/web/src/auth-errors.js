// SPDX-License-Identifier: AGPL-3.0-only
import { trEnglish } from "./i18n.js";
// Readable sign-in error: a short title and what to do. tr injected to stay testable under Node.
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
  if (reason.network || reason.status === 0 || reason.name === "TypeError" || reason.name === "TimeoutError") {
    return online
      ? { title: tr("auth.noyauNotResponding"), detail: host ? tr("auth.serverCannotReachedTryAgainFew", host) : tr("auth.serverCannotReachedTryAgain") }
      : { title: tr("auth.noNetworkConnection"), detail: tr("auth.deviceNotConnectedAnyNetwork") };
  }
  return { title: reason.message || tr(fallback) };
}

// "Noyau is not responding" screen: tells no network apart from an unreachable server, and says what to do.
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

// Address shown without the scheme or the trailing slash: "atlas.local:4242".
export function displayAddress(url = "") {
  return String(url || "").replace(/^[a-z]+:\/\//i, "").replace(/\/+$/, "");
}
