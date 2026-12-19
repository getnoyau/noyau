// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { rememberSessionToken } from "../../session-token.js";
import { isNative } from "../../native-mobile.js";
import { tr } from "../../i18n.js";
import { PROBE_TIMEOUT_MS } from "../../server-link.js";
import { offline, api } from "../api.js";

const AUTO_RECONNECT_MS = 8_000;
// Without a limit, one request lost on a dead connection would hold back every later attempt.
const readSession = () => api("/api/auth/session", { timeoutMs: PROBE_TIMEOUT_MS });

// Leaving the offline mode: by the « Retry » button, or on its own when the network comes back.
export function useReconnect({ offlineMode, setOfflineMode, setAuth, refresh, nativeOfflineExplicitRef }) {
  const [reconnect, setReconnect] = useState({ state: "idle", message: "" });
  // Server reachable but session gone: the sign-in screen is the only way forward, the offline home would hide it. Queued edits stay stored.
  const sessionExpired = useCallback(() => {
    setReconnect({ state: "expired", message: tr("app.sessionExpiredPleaseSignAgain") });
    if (isNative) setAuth(false);
  }, []);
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
      } finally {
        isPending = false;
      }
    };
    window.addEventListener("online", syncIfPossible);
    window.addEventListener("noyau:network-return", syncIfPossible);
    const interval = setInterval(syncIfPossible, AUTO_RECONNECT_MS);
    return () => {
      window.removeEventListener("online", syncIfPossible);
      window.removeEventListener("noyau:network-return", syncIfPossible);
      clearInterval(interval);
    };
  }, [offlineMode, resumeOnline, sessionExpired]);

  return { reconnect, tryReconnect };
}
