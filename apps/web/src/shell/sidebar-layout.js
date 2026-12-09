// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";

// Width and side of the desktop navigation, specific to this device. The conversation panel takes the other side.
export const SIDEBAR_WIDTH = { min: 208, max: 440, initial: 272, collapseBelow: 160 };
export const SIDEBAR_WIDTH_KEY = "noyau:sidebar-width";
export const SIDEBAR_SIDE_KEY = "noyau:sidebar-side";
// The page keeps at least this much room beside the navigation.
const CONTENT_MIN = 640;

export function clampSidebarWidth(value, viewport = typeof window === "undefined" ? 1440 : window.innerWidth) {
  const max = Math.max(SIDEBAR_WIDTH.min, Math.min(SIDEBAR_WIDTH.max, viewport - CONTENT_MIN));
  const width = Number(value) || SIDEBAR_WIDTH.initial;
  return Math.round(Math.min(max, Math.max(SIDEBAR_WIDTH.min, width)));
}

export function readSidebarLayout(storage = globalThis.localStorage) {
  let width = null;
  let side = "left";
  try {
    const saved = Number(storage?.getItem(SIDEBAR_WIDTH_KEY));
    if (saved > 0) width = clampSidebarWidth(saved);
    if (storage?.getItem(SIDEBAR_SIDE_KEY) === "right") side = "right";
  } catch { /* storage denied: defaults */ }
  return { width: width || SIDEBAR_WIDTH.initial, custom: Boolean(width), side };
}

let snapshot = null;
const listeners = new Set();
const current = () => (snapshot ||= readSidebarLayout());
const emit = () => { for (const listener of listeners) listener(); };

// Another tab of this device changed the layout.
function onStorage(event) {
  if (event.key !== SIDEBAR_WIDTH_KEY && event.key !== SIDEBAR_SIDE_KEY) return;
  snapshot = readSidebarLayout();
  emit();
}

function subscribe(listener) {
  if (!listeners.size) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("storage", onStorage);
  };
}

function save(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
  } catch { /* storage full or denied: kept for the session */ }
}

export function setSidebarWidth(value) {
  const width = clampSidebarWidth(value);
  if (width === current().width && current().custom) return;
  snapshot = { ...current(), width, custom: true };
  save(SIDEBAR_WIDTH_KEY, width);
  emit();
}

export function resetSidebarWidth() {
  snapshot = { ...current(), width: SIDEBAR_WIDTH.initial, custom: false };
  save(SIDEBAR_WIDTH_KEY, null);
  emit();
}

export function setSidebarSide(side) {
  const next = side === "right" ? "right" : "left";
  if (next === current().side) return;
  snapshot = { ...current(), side: next };
  save(SIDEBAR_SIDE_KEY, next === "right" ? next : null);
  emit();
}

export function useSidebarLayout() {
  return useSyncExternalStore(subscribe, current, current);
}
