// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { learnVersion, runningVersion } from "../../app-version.js";
import { clientUpdateDecision, editingDraft, reloadNow } from "../../client-version.js";
import { homeReturnUrl, runningBundledShell, shouldReturnHome } from "../../native-home-return.js";
import { isNative, nativeServer } from "../../native-mobile.js";
import { loadBundledHome } from "../../native-connection.js";
import { nativeLiveUi } from "../../live-ui.js";
import { NATIVE_PROFILE } from "../../native-profile.js";
import { nativeDemoActive } from "../../native-store.js";
import { sessionToken } from "../../session-token.js";
import { groceriesStorageKey, pendingChanges } from "../../offline/offline-data.js";
import { offline } from "../api.js";
import { activeProfileId } from "../profile.js";
import { followServerGroup } from "../../group-follow.js";
import { askVersion, createServerProbe, PROBE_TIMEOUT_MS, reconnectNow, restartReads } from "../../server-link.js";
import { VERSION_KEY, RECONNECT_RELOAD_WINDOW_MS, appPath } from "../client-reload.js";

const VERSION_POLL_MS = 10_000;
const LIVE_UI_POLL_MS = 60_000;
const HOME_RETURN_POLL_MS = 5_000;
const HOME_RETURN_TIMEOUT_MS = 5_000;

const runningEntry = () => document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src") || null;

// Keeps the running UI on the server's build: never reloaded under the user's eyes, applied when hidden or on click.
export function useClientUpdates({ auth, offlineMode }) {
  const [updateReady, setUpdateReady] = useState(null);
  // Online but the server stays unreachable: often a reissued local certificate the browser no longer trusts, hidden
  // behind the service worker's cached shell. A reload without it lets the browser show its own warning.
  const [serverLost, setServerLost] = useState(false);
  const [liveUiNeedsApp, setLiveUiNeedsApp] = useState(null);
  const forceUpdateRef = useRef(false);
  const updateCheckRef = useRef(() => {});
  // Page start, or the server answering again after being unreachable: a stale shell from the offline cache may be
  // running, and the user has not started anything yet. Cleared by the first conclusive version check.
  const reconnectedRef = useRef(Date.now());

  // Only a signed-in page may read the exact version from the Internet (app-version.js).
  useEffect(() => {
    if (!auth || offlineMode || runningVersion()) return;
    fetch("/version.json", { cache: "no-store" }).then((response) => (response.ok ? response.json() : null)).then((info) => learnVersion(info)).catch(() => {});
  }, [auth, offlineMode]);

  // Bundled native assets are frozen: reloading them never brings the server's build (see native-home-return.js).
  useEffect(() => {
    if (runningBundledShell({ native: isNative })) return undefined;
    let disposed = false;
    async function applyAnswer(response) {
      try {
        if (!response.ok) return;
        const info = await response.json();
        const version = info.release || info.build || info.version;
        if (!version || disposed) return;
        const known = localStorage.getItem(VERSION_KEY);
        const lastAttempt = sessionStorage.getItem("noyau:version-reload-attempt");
        const decision = clientUpdateDecision({ runningVersion: runningVersion(), serverVersion: info.version, serverRelease: version, knownRelease: known, lastAttempt, runningEntry: runningEntry(), serverEntry: info.entry });
        if (decision.current) { reconnectedRef.current = 0; if (known !== version) localStorage.setItem(VERSION_KEY, version); setUpdateReady(null); return; }
        if (decision.reload) {
          if (document.fullscreenElement) return;
          // Never reloaded under the user's eyes: applied when the tab goes to the background, on click,
          // or right after the network comes back if nothing is being typed (stale offline shell).
          if (!reloadNow({ visible: document.visibilityState === "visible", forced: forceUpdateRef.current, reconnected: Date.now() - reconnectedRef.current < RECONNECT_RELOAD_WINDOW_MS, editing: editingDraft(document) })) { setUpdateReady(version); return; }
          sessionStorage.setItem("noyau:version-reload-attempt", decision.attempt);
          localStorage.setItem(VERSION_KEY, version);
          if (window.caches?.keys) {
            try {
              const keys = await caches.keys();
              await Promise.all(keys.filter((k) => k.startsWith("noyau-")).map((k) => caches.delete(k)));
            } catch {}
          }
          // An update must not close the open conversation: the current destination is kept.
          const current = new URLSearchParams(location.search);
          const keep = Object.fromEntries(["session", "view", "reply"].filter((key) => current.get(key)).map((key) => [key, current.get(key)]));
          location.replace(appPath({ ...keep, v: version }));
          return;
        }
        reconnectedRef.current = 0;
        if (!known) localStorage.setItem(VERSION_KEY, version);
      } catch { /* not a version answer: checked again later */ }
      // Not awaited: an update check that hangs must not hold back the next probe.
      if ("serviceWorker" in navigator) void navigator.serviceWorker.getRegistration().then((reg) => reg?.update()).catch(() => {});
    }
    // A hidden page does not poll: the visibilitychange listener checks on return.
    const probe = createServerProbe({
      // Without credentials the browser gives it its own connections: reads stuck on the six others cannot hold it back.
      ask: () => askVersion(),
      onLost: () => {
        if (navigator.onLine === false) return;
        setServerLost(true);
        // A phone whose computer is away opens the one of its group that took over.
        if (isNative) void followServerGroup({ lost: true });
      },
      onBack: () => { reconnectedRef.current = Date.now(); setServerLost(false); restartReads(); reconnectNow(); if (isNative) void followServerGroup(); },
      onAnswer: applyAnswer,
      pollMs: VERSION_POLL_MS,
    });
    const check = () => probe.check();
    // Connections rarely survive a freeze: answers still awaited are asked again.
    const onResume = () => { restartReads(); check(); };
    updateCheckRef.current = check;
    check();
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    document.addEventListener("resume", onResume);
    document.addEventListener("visibilitychange", check);
    document.addEventListener("fullscreenchange", check);
    return () => {
      disposed = true;
      probe.stop();
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      document.removeEventListener("resume", onResume);
      document.removeEventListener("visibilitychange", check);
      document.removeEventListener("fullscreenchange", check);
    };
  }, []);

  // Store app (apps/web/src/live-ui.js): the UI in the app follows the server's build like a browser tab does, by the same
  // rule: downloaded in the background, switched while the app is hidden or on « Recharger », never under the eyes.
  useEffect(() => {
    if (!runningBundledShell({ native: isNative })) return undefined;
    const liveUiFetch = (path, options = {}) => {
      const token = sessionToken(localStorage, isNative); const profileId = activeProfileId();
      return fetch(path, { ...options, headers: { ...(profileId ? { "X-Noyau-Profile": profileId } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } });
    };
    const liveUi = nativeLiveUi({ fetchImpl: liveUiFetch, runningProfile: NATIVE_PROFILE });
    if (!liveUi) return undefined;
    let disposed = false; let busy = false; let timer = null;
    async function check() {
      if (disposed || busy || nativeDemoActive() || !nativeServer()) return;
      busy = true;
      try {
        const response = await fetch("/version.json", { cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
        if (!response.ok) return;
        const info = await response.json();
        const result = await liveUi.check({ serverEntry: info.entry, runningEntry: runningEntry() });
        if (disposed) return;
        setLiveUiNeedsApp(result.state === "needs-app" ? result.version || info.version : null);
        if (result.state !== "ready") { if (result.state === "current") setUpdateReady(null); return; }
        if (document.fullscreenElement) return;
        if (!reloadNow({ visible: document.visibilityState === "visible", forced: forceUpdateRef.current, editing: editingDraft(document) })) { setUpdateReady(result.version); return; }
        forceUpdateRef.current = false;
        await result.apply(location.search);
      } catch { /* offline or server updating: checked again later */ } finally { busy = false; }
    }
    // Reaching this effect proves the UI started: boot() tells NoyauLiveUi, which stops its rollback watchdog.
    liveUi.boot().then((state) => {
      if (disposed || !state.active) return;
      if (state.search) window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: `/?${state.search}` } }));
      updateCheckRef.current = check;
      check();
      timer = setInterval(check, LIVE_UI_POLL_MS);
      window.addEventListener("focus", check);
      document.addEventListener("visibilitychange", check);
    }).catch(() => {});
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  // Back online from the offline view: check the build right away instead of waiting for the next tick.
  const wasOfflineRef = useRef(false);
  useEffect(() => {
    if (offlineMode) { wasOfflineRef.current = true; return; }
    if (!wasOfflineRef.current) return;
    wasOfflineRef.current = false;
    reconnectedRef.current = Date.now();
    updateCheckRef.current();
  }, [offlineMode]);

  const applyUpdate = async () => { forceUpdateRef.current = true; await updateCheckRef.current(); updateCheckRef.current(); };
  const checkForUpdate = () => updateCheckRef.current();

  return { updateReady, serverLost, liveUiNeedsApp, applyUpdate, checkForUpdate };
}

// iOS instance app: the offline fallback runs the UI bundled in the app. Once the server answers and offline
// changes are synced, go back to the server's UI, so the current build is shown and not the app's frozen one.
export function useBundledHomeReturn({ auth, offlineMode, profileId }) {
  const homeReturnAtRef = useRef(0);
  useEffect(() => {
    if (!runningBundledShell({ native: isNative })) return undefined;
    let disposed = false; let homeUrl = null;
    const groceryPending = () => { try { return JSON.parse(localStorage.getItem(groceriesStorageKey(`${nativeServer() || "unpaired"}:${profileId}`)) || "null")?.pending || []; } catch { return []; } };
    const attempt = async () => {
      if (disposed || !shouldReturnHome({ bundled: true, homeUrl, offlineMode, authenticated: auth, pending: pendingChanges(offline.engine.pending(), groceryPending()).length, editing: editingDraft(document), lastAttemptAt: homeReturnAtRef.current })) return;
      homeReturnAtRef.current = Date.now();
      // The startup state can say "online" before the server was reached: a failed load would leave a blank attempt.
      try { if (!(await fetch(`${homeUrl}/version.json`, { cache: "no-store", signal: AbortSignal.timeout(HOME_RETURN_TIMEOUT_MS) })).ok) return; } catch { return; }
      if (!disposed) location.replace(homeReturnUrl(homeUrl, location.search));
    };
    loadBundledHome().then((home) => { homeUrl = home?.homeUrl || null; attempt(); });
    const timer = setInterval(attempt, HOME_RETURN_POLL_MS);
    return () => { disposed = true; clearInterval(timer); };
  }, [auth, offlineMode, profileId]);
}
