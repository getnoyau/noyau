// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { rememberSessionToken, sessionToken } from "../../session-token.js";
import { isNative } from "../../native-mobile.js";
import { tr } from "../../i18n.js";
import { api } from "../api.js";
import { PROFILE_KEY, SIGNED_IN_KEY, activeProfileId } from "../profile.js";
import { applyInstallIdentity, applyTheme } from "../theme.js";

const BOOT_START_PERCENT = 8;
const BOOT_CREEP_CEILING_PERCENT = 70;
const BOOT_CREEP_INTERVAL_MS = 120;
const BOOT_TIMEOUT_MS = 12_000;
const BOOT_MAX_BACKOFF_MS = 15_000;
const BOOT_OFFLINE_AFTER_ATTEMPTS = 3;

// Authenticates the current session at startup with exponential backoff on network errors.
export function useBootAuth({
  setAuth,
  setOfflineMode,
  setProfileId,
  setView,
  startupInteractedRef,
  nativeOfflineExplicitRef,
}) {
  const [bootOffline, setBootOffline] = useState(false);
  const [bootAttempts, setBootAttempts] = useState(0);
  const [bootNonce, setBootNonce] = useState(0);
  const [bootPercent, setBootPercent] = useState(BOOT_START_PERCENT);
  const [bootStep, setBootStep] = useState(tr("app.startingBoot"));
  const [bootDetail, setBootDetail] = useState("");
  const [bootNextRetry, setBootNextRetry] = useState(0);
  const [signInReason, setSignInReason] = useState("");

  const advance = useCallback((percent, step) => {
    setBootPercent((current) => Math.max(current, percent));
    if (step) setBootStep(step);
  }, []);

  useEffect(() => {
    let isDisposed = false;
    let retryTimer = null;
    let creepTimer = null;
    let controller = null;
    let attempt = 0;

    // Gentle progress between real milestones so the bar never looks frozen.
    function creepTo(ceiling) {
      clearInterval(creepTimer);
      creepTimer = setInterval(() => {
        if (isDisposed) return;
        setBootPercent((current) => (current >= ceiling ? current : current + Math.max(0.4, (ceiling - current) / 18)));
      }, BOOT_CREEP_INTERVAL_MS);
    }

    async function authenticate() {
      controller?.abort();
      controller = new AbortController();
      advance(12, attempt ? tr("app.retrying", attempt + 1) : tr("app.contactingServer"));
      creepTo(BOOT_CREEP_CEILING_PERCENT);
      // Waking VPN or Wi-Fi can exceed 4 s: allow 12 s before aborting the attempt.
      const timeout = setTimeout(() => controller.abort(), BOOT_TIMEOUT_MS);
      try {
        const session = await api("/api/auth/session", { signal: controller.signal });
        if (isDisposed) return;
        clearInterval(creepTimer);
        advance(80, tr("app.sessionValidated"));
        setOfflineMode(false);
        if (
          isNative
          && !startupInteractedRef.current
          && !new URLSearchParams(location.search).has("view")
          && !new URLSearchParams(location.search).has("session")
        ) {
          setView((current) => (current === "groceries" ? "dashboard" : current));
        }
        setBootOffline(false);
        setBootDetail("");
        if (session?.profile?.id) {
          setProfileId(session.profile.id);
          try { localStorage.setItem(PROFILE_KEY, session.profile.id); } catch { /* optional storage */ }
          rememberSessionToken(session?.token, localStorage, isNative);
          applyTheme(session.profile.theme, session.profile.appearance);
          applyInstallIdentity(session.profile);
        }
        try { localStorage.setItem(SIGNED_IN_KEY, "1"); } catch { /* optional storage */ }
        setSignInReason("");
        setAuth(true);
      } catch (error) {
        if (isDisposed) return;
        clearInterval(creepTimer);
        if (error.status === 401) {
          if (isNative && nativeOfflineExplicitRef.current) {
            setAuth(true);
            setOfflineMode(true);
            return;
          }
          const hadSession = isNative ? Boolean(sessionToken()) : Boolean(localStorage.getItem(SIGNED_IN_KEY));
          setSignInReason(hadSession ? "ended" : isNative ? "none" : "");
          try { localStorage.removeItem(SIGNED_IN_KEY); } catch { /* optional storage */ }
          if (isNative) setOfflineMode(false);
          advance(100, tr("app.authenticationRequired"));
          setBootOffline(false);
          setAuth(false);
          return;
        }
        if (isNative && activeProfileId()) {
          setOfflineMode(true);
          setAuth(true);
        }
        attempt += 1;
        setBootAttempts(attempt);
        setBootDetail(error.name === "AbortError"
          ? tr("app.noResponseAfter12S")
          : tr("app.networkFailure", error.message));
        // A silent server has already cost the whole deadline: say so now, the retries go on.
        if (attempt >= BOOT_OFFLINE_AFTER_ATTEMPTS || error.name === "AbortError") setBootOffline(true);
        // Backoff: 1 s, 2 s, 4 s… capped at 15 s instead of hammering the network every second.
        const delayMs = Math.min(1000 * 2 ** (attempt - 1), BOOT_MAX_BACKOFF_MS);
        setBootNextRetry(Date.now() + delayMs);
        retryTimer = setTimeout(authenticate, delayMs);
      } finally {
        clearTimeout(timeout);
      }
    }

    authenticate();
    const wake = () => {
      clearTimeout(retryTimer);
      attempt = 0;
      setBootAttempts(0);
      authenticate();
    };
    window.addEventListener("online", wake);
    return () => {
      isDisposed = true;
      controller?.abort();
      window.removeEventListener("online", wake);
      clearTimeout(retryTimer);
      clearInterval(creepTimer);
    };
  }, [bootNonce, advance]);

  const retryBoot = useCallback(() => {
    setBootOffline(false);
    setBootAttempts(0);
    setBootPercent(BOOT_START_PERCENT);
    setBootNonce((value) => value + 1);
  }, []);

  const bumpBootNonce = useCallback(() => setBootNonce((value) => value + 1), []);

  return {
    bootPercent,
    bootStep,
    bootOffline,
    bootDetail,
    bootAttempts,
    bootNextRetry,
    setBootOffline,
    retryBoot,
    bumpBootNonce,
    signInReason,
  };
}
