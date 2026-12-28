// SPDX-License-Identifier: AGPL-3.0-only
// The state of computer control that every window shares (red markers, conversation card), and the one way into its set-up.
import { useSyncExternalStore } from "react";
import { COMPUTER_SETUP_URL } from "./setup-url.js";

export const SETUP_EVENT = "noyau:computer-setup";

let computer = null;
const listeners = new Set();

export function publishComputer(next) {
  if (JSON.stringify(next) === JSON.stringify(computer)) return;
  computer = next;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export const useComputer = () => useSyncExternalStore(subscribe, () => computer, () => null);

const asksSetup = (url) => { try { return new URL(url, "http://noyau").searchParams.get("setup") === "computer"; } catch { return false; } };

// Read when the app starts, before the address is rewritten.
let isRequested = typeof location !== "undefined" && asksSetup(location.href);
if (typeof navigator !== "undefined") navigator.serviceWorker?.addEventListener?.("message", (event) => { if (event.data?.url && asksSetup(event.data.url)) requestSetup(); });

function requestSetup() {
  isRequested = true;
  window.dispatchEvent(new Event(SETUP_EVENT));
}

/** From anywhere in the app: Settings > Agents, with the set-up window at the missing step. */
export function openComputerSetup() {
  window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: COMPUTER_SETUP_URL } }));
  requestSetup();
}

export function takeSetupRequest() {
  const asked = isRequested;
  isRequested = false;
  return asked;
}
