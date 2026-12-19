// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from "react";
import { isNative } from "../../native-mobile.js";
import { openFrameItem } from "../../plugins/frame-item.js";
import { VERSION_KEY } from "../client-reload.js";

const PENDING_NAVIGATION_MAX_AGE_MS = 180_000;

// Registers the service worker and follows what it sends: notification taps and new builds.
export function useServiceWorker({ setActiveId, setMenu, setView, checkForUpdate }) {
  useEffect(() => {
    if (isNative || !("serviceWorker" in navigator)) return;
    // Notification opened while the app is already running: iOS does not navigate, the app routes it.
    const receiveNavigation = (url) => {
      const target = new URL(url, location.origin);
      const session = target.searchParams.get("session");
      const nextView = target.searchParams.get("view");
      history.replaceState({}, "", `${target.pathname}${target.search}`);
      if (session) {
        setActiveId(session);
        setMenu(false);
        return;
      }
      setActiveId(null);
      openFrameItem(nextView, target.searchParams.get("item"));
      if (nextView) setView(nextView);
      const note = target.searchParams.get("note");
      const todo = target.searchParams.get("todo");
      const share = target.searchParams.get("share");
      if (share) { try { sessionStorage.setItem("noyau:open-share", share); } catch {} window.dispatchEvent(new CustomEvent("noyau:open-share", { detail: { key: share } })); }
      if (note) window.dispatchEvent(new CustomEvent("noyau:navigate-note", { detail: { id: note } }));
      else if (todo) window.dispatchEvent(new CustomEvent("noyau:navigate-todo", { detail: { id: todo } }));
    };
    // Notification tapped while the app was closed: the destination waits in the cache.
    const consumePending = async () => {
      try {
        const cache = await caches.open("pending-navigation");
        const stored = await cache.match("/pending");
        if (!stored) return;
        await cache.delete("/pending");
        const pending = await stored.json();
        if (pending?.url && Date.now() - (pending.at || 0) < PENDING_NAVIGATION_MAX_AGE_MS) receiveNavigation(pending.url);
      } catch { /* no cache available */ }
    };
    const receiveMessage = (event) => {
      if (event.data?.type === "NOYAU_NAVIGATE" && event.data.url) receiveNavigation(event.data.url);
      if (event.data?.type === "NOYAU_UPDATE" && event.data.version) {
        const known = localStorage.getItem(VERSION_KEY);
        // Same rule as the version check: no reload while the page is on screen.
        if (known && known !== event.data.version) checkForUpdate();
        else if (!known) localStorage.setItem(VERSION_KEY, event.data.version);
      }
    };
    // The version check alone handles the reload, with no bounce on activation.
    navigator.serviceWorker.addEventListener("message", receiveMessage);
    navigator.serviceWorker.register("/sw.js").then((registration) => registration.update()).catch(() => {});
    consumePending();
    const consumeWhenVisible = () => document.visibilityState === "visible" && consumePending();
    document.addEventListener("visibilitychange", consumeWhenVisible);
    return () => {
      navigator.serviceWorker.removeEventListener("message", receiveMessage);
      document.removeEventListener("visibilitychange", consumeWhenVisible);
    };
  }, []);
}
