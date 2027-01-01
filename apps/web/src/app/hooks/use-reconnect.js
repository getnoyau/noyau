// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { rememberSessionToken } from "../../session-token.js";
import { isNative, nativeServer } from "../../native-mobile.js";
import { knownServer } from "../../known-servers.js";
import { certificateProblem, nativePairing } from "../../wifi-pairing-native.js";
import { tr } from "../../i18n.js";
import { PROBE_TIMEOUT_MS, reconnectNow } from "../../server-link.js";
import { SIGNED_IN_KEY } from "../profile.js";
import { SIGNED_OUT_EVENT } from "../../signed-out.js";
import { offline, api } from "../api.js";

const AUTO_RECONNECT_MS = 8_000;
// Still signed in although a socket said otherwise: it tries again, without hammering.
const SOCKET_RETRY_MS = 5_000;
// Without a limit, one request lost on a dead connection would hold back every later attempt.
const readSession = () => api("/api/auth/session", { timeoutMs: PROBE_TIMEOUT_MS });

// The computer answers with another key than the one paired: trying again cannot help, only pairing again can.
async function hasNewIdentity() {
  if (!isNative) return false;
  const origin = nativeServer(); const pin = origin ? knownServer(origin)?.pin : null;
  return Boolean(pin) && await certificateProblem({ origin, pin, pairing: nativePairing() }) === "changed";
}

// The warning about another key is dropped once it no longer describes what answers.
const withoutIdentity = (current) => (current.state === "identity" ? { state: "idle", message: "" } : current);

// Leaving the offline mode: by the « Retry » button, or on its own when the network comes back.
export function useReconnect({ offlineMode, setOfflineMode, setAuth, refresh, nativeOfflineExplicitRef }) {
  const [reconnect, setReconnect] = useState({ state: "idle", message: "" });
  // Server reachable but session gone: the sign-in screen is the only way forward, the offline home would hide it. Queued edits stay stored.
  const sessionExpired = useCallback(() => {
    setReconnect({ state: "expired", message: tr("app.sessionExpiredPleaseSignAgain") });
    if (isNative) setAuth(false);
  }, []);
  // Whatever brought the app back online (this hook or the startup retries), the next cut is a new story.
  useEffect(() => { if (!offlineMode) setReconnect(withoutIdentity); }, [offlineMode]);
  // Edits made offline are sent before the fresh lists are loaded.
  const resumeOnline = useCallback(async (session) => {
    rememberSessionToken(session?.token, localStorage, isNative);
    nativeOfflineExplicitRef.current = false;
    setOfflineMode(false);
    await offline.sync();
    await refresh();
    window.dispatchEvent(new Event("noyau:todos-refresh"));
  }, [refresh]);

  const tryReconnect = useCallback(async () => {
    setReconnect({ state: "checking", message: "" });
    try {
      const session = await readSession();
      if (session?.authenticated) {
        setReconnect({ state: "idle", message: "" });
        await resumeOnline(session);
      } else sessionExpired();
    } catch (error) {
      if (error.status === 401) sessionExpired();
      else if (await hasNewIdentity()) setReconnect({ state: "identity", message: tr("offline.identityChanged") });
      else setReconnect({ state: "failed", message: tr("app.noyauNotRespondingYetCheck") });
    }
  }, [resumeOnline, sessionExpired]);

  useEffect(() => {
    let isPending = false;
    const syncIfPossible = async () => {
      if (!offlineMode || isPending) return;
      isPending = true;
      try {
        const session = await readSession();
        if (session?.authenticated) await resumeOnline(session);
        else if (session) sessionExpired();
      } catch (error) {
        // No alert on an automatic attempt: only an expired session is worth saying.
        if (error.status === 401) sessionExpired();
        else if (await hasNewIdentity()) setReconnect({ state: "identity", message: tr("offline.identityChanged") });
        else setReconnect(withoutIdentity);
      } finally {
        isPending = false;
      }
    };
    if (offlineMode) void syncIfPossible();
    window.addEventListener("online", syncIfPossible);
    window.addEventListener("noyau:network-return", syncIfPossible);
    const interval = setInterval(syncIfPossible, AUTO_RECONNECT_MS);
    return () => {
      window.removeEventListener("online", syncIfPossible);
      window.removeEventListener("noyau:network-return", syncIfPossible);
      clearInterval(interval);
    };
  }, [offlineMode, resumeOnline, sessionExpired]);

  // Signed out from another device or by a password change: ask the server once, then show the sign-in screen.
  useEffect(() => {
    let isPending = false;
    let retry = null;
    const signedOut = () => {
      try { localStorage.removeItem(SIGNED_IN_KEY); } catch { /* optional storage */ }
      setAuth(false);
    };
    const check = async ({ detail }) => {
      if (isPending || nativeOfflineExplicitRef.current) return;
      isPending = true;
      try {
        const session = await readSession();
        if (session?.authenticated === false) signedOut();
        else if (detail === "socket") retry = setTimeout(reconnectNow, SOCKET_RETRY_MS);
      } catch (error) {
        if (error.status === 401) signedOut();
      } finally {
        isPending = false;
      }
    };
    window.addEventListener(SIGNED_OUT_EVENT, check);
    return () => { clearTimeout(retry); window.removeEventListener(SIGNED_OUT_EVENT, check); };
  }, []);

  return { reconnect, tryReconnect };
}
