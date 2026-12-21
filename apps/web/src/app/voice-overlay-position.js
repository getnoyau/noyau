// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const KEY = "noyau:voice-overlay-position";
const MARGIN = 8;
export const KEY_STEP = 16;
export const KEY_STEP_LARGE = 64;

function load() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || "null");
    return Number.isFinite(value?.x) && Number.isFinite(value?.y) ? { x: value.x, y: value.y } : null;
  } catch {
    return null;
  }
}

function save(position) {
  try {
    if (position) localStorage.setItem(KEY, JSON.stringify(position));
    else localStorage.removeItem(KEY);
  } catch { /* storage unavailable: the position just is not remembered */ }
}

// CSS pixels of the page: the app may be zoomed, so the viewport is measured in the same unit as left/top.
function viewportSize() {
  const zoom = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ny-zoom")) || 1;
  const viewport = window.visualViewport;
  return { width: (viewport?.width || window.innerWidth) / zoom, height: (viewport?.height || window.innerHeight) / zoom };
}

function clamp(position, element) {
  const { width, height } = viewportSize();
  const maxX = Math.max(MARGIN, width - element.offsetWidth - MARGIN);
  const maxY = Math.max(MARGIN, height - element.offsetHeight - MARGIN);
  return { x: Math.round(Math.min(Math.max(MARGIN, position.x), maxX)), y: Math.round(Math.min(Math.max(MARGIN, position.y), maxY)) };
}

// Where the user parked the voice panel on this device: null means the default spot. Always kept inside the viewport.
export function useOverlayPosition(ref, active, sizeKey) {
  const [stored, setStored] = useState(load);
  const [dragging, setDragging] = useState(false);
  const drag = useRef(null);

  const place = useCallback((next) => {
    const element = ref.current;
    setStored(element && next ? clamp(next, element) : next);
  }, [ref]);

  // Re-clamp when the panel's size or the window changes, without overwriting the remembered spot.
  const [visible, setVisible] = useState(stored);
  useLayoutEffect(() => {
    const element = ref.current;
    setVisible(element && stored ? clamp(stored, element) : stored);
  }, [stored, active, sizeKey, ref]);
  useEffect(() => {
    if (!active) return undefined;
    const refit = () => { const element = ref.current; if (element && stored) setVisible(clamp(stored, element)); };
    window.addEventListener("resize", refit);
    window.visualViewport?.addEventListener("resize", refit);
    return () => { window.removeEventListener("resize", refit); window.visualViewport?.removeEventListener("resize", refit); };
  }, [active, stored, ref]);

  const commit = (next) => { save(next); place(next); };
  const current = () => {
    if (visible) return visible;
    const rect = ref.current.getBoundingClientRect();
    const zoom = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ny-zoom")) || 1;
    return { x: rect.left / zoom, y: rect.top / zoom };
  };

  const handleProps = {
    onPointerDown(event) {
      if (event.button !== 0 || !ref.current) return;
      const origin = current();
      const zoom = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ny-zoom")) || 1;
      drag.current = { dx: event.clientX / zoom - origin.x, dy: event.clientY / zoom - origin.y, zoom };
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    },
    onPointerMove(event) {
      const state = drag.current;
      if (!state) return;
      place({ x: event.clientX / state.zoom - state.dx, y: event.clientY / state.zoom - state.dy });
    },
    onPointerUp(event) {
      if (!drag.current) return;
      drag.current = null;
      setDragging(false);
      event.currentTarget.releasePointerCapture?.(event.pointerId);
      if (ref.current && stored) save(clamp(stored, ref.current));
    },
    onPointerCancel() { drag.current = null; setDragging(false); },
    onDoubleClick() { commit(null); },
    onKeyDown(event) {
      const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      if (event.key === "Home") { if (stored) { event.preventDefault(); commit(null); } return; }
      if (!delta || !ref.current) return;
      event.preventDefault();
      const origin = current();
      commit({ x: origin.x + delta[0], y: origin.y + delta[1] });
    },
  };

  return { position: visible, dragging, handleProps };
}
