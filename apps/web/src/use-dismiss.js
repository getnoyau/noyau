// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from "react";
import { LAYER_SELECTOR, topLayer } from "./overlay-layers.js";

// Closes a menu or popover on Escape and on a press outside `ref` (its button included in ref keeps toggling).
// A modal opened from the menu sits above it: Escape and presses inside that modal belong to the modal.
// `extra` covers a menu drawn in a portal, outside `ref`.
export function useDismiss(open, close, ref, extra = null) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return undefined;
    const coveredByLayer = () => { const layer = topLayer(); return Boolean(layer && !layer.contains(ref.current)); };
    const onKey = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || coveredByLayer()) return;
      event.preventDefault(); event.stopPropagation(); latest.current();
    };
    const onDown = (event) => {
      if (!ref.current || ref.current.contains(event.target) || extra?.current?.contains(event.target)) return;
      const layer = event.target.closest?.(LAYER_SELECTOR);
      if (layer && !layer.contains(ref.current)) return;
      latest.current();
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); };
  }, [open, ref, extra]);
}

// Escape alone, for popovers that already close on their own backdrop.
export function useEscape(open, close) {
  const latest = useRef(close); latest.current = close;
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key !== "Escape" || event.defaultPrevented || topLayer()) return; event.preventDefault(); latest.current(); };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);
}
