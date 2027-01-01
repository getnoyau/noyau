// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";

// Order and hidden sections of the side navigation, specific to this device.
export const NAV_LAYOUT_KEY = "noyau:nav-layout";

export function readNavLayout(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(NAV_LAYOUT_KEY) || "null");
    const list = (items) => (Array.isArray(items) ? [...new Set(items.filter((id) => typeof id === "string" && id.length < 80))].slice(0, 60) : []);
    return { order: list(value?.order), hidden: list(value?.hidden) };
  } catch {
    return { order: [], hidden: [] };
  }
}

// Already ordered sections first, in the chosen order; a new section (plugin, enabled module) keeps its original place after them.
export function arrangeNav(items, layout) {
  const rank = new Map(layout.order.map((id, index) => [id, index]));
  const known = items.filter((item) => rank.has(item.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
  return [...known, ...items.filter((item) => !rank.has(item.id))];
}

export function moveNav(ids, id, delta) {
  const from = ids.indexOf(id);
  const to = Math.max(0, Math.min(ids.length - 1, from + delta));
  if (from < 0 || from === to) return ids;
  const next = [...ids];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

// Drag by finger or mouse: onOver gets the row under the pointer, or the cell in a grid.
export function startNavDrag(event, id, { onStart, onOver, onEnd }) {
  if (event.button !== undefined && event.button !== 0) return;
  const list = event.currentTarget.closest(".ny-nav-edit, .nycl-favorites");
  if (!list) return;
  const isColumn = list.matches(".ny-nav-edit");
  event.preventDefault();
  event.currentTarget.setPointerCapture?.(event.pointerId);
  onStart();
  const onMove = (moveEvent) => {
    const rows = [...list.querySelectorAll("[data-nav-id]")];
    const over = rows.find((row) => { const box = row.getBoundingClientRect(); return moveEvent.clientY >= box.top && moveEvent.clientY < box.bottom && (isColumn || (moveEvent.clientX >= box.left && moveEvent.clientX < box.right)); });
    if (over && over.dataset.navId !== id) onOver(over.dataset.navId);
  };
  const onUp = () => { onEnd(); window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onUp); };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

export function useNavLayout() {
  const [layout, setLayout] = useState(() => readNavLayout());
  useEffect(() => {
    const sync = (event) => { if (event.key === NAV_LAYOUT_KEY) setLayout(readNavLayout()); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const save = useCallback((next) => {
    setLayout(next);
    try {
      if (!next.order.length && !next.hidden.length) localStorage.removeItem(NAV_LAYOUT_KEY);
      else localStorage.setItem(NAV_LAYOUT_KEY, JSON.stringify(next));
    } catch { /* storage full or denied: setting kept for the session */ }
  }, []);
  return [layout, save];
}
