// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef } from "react";

export const MOVE_DURATION_MS = 200;
export const MOVE_EASING = "cubic-bezier(.32, .72, 0, 1)";

export const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Rows slide from where they were to where they are when the order changes; a new row fades in.
export function useRowMotion(bodyRef, orderKey) {
  const tops = useRef(new Map());
  useLayoutEffect(() => {
    const rows = [...(bodyRef.current?.querySelectorAll("[data-row-id]") || [])];
    const next = new Map(rows.map((row) => [row.dataset.rowId, row.offsetTop]));
    const previous = tops.current;
    tops.current = next;
    if (!previous.size || prefersReducedMotion()) return;
    const timing = { duration: MOVE_DURATION_MS, easing: MOVE_EASING };
    for (const row of rows) {
      const before = previous.get(row.dataset.rowId);
      const shift = before === undefined ? 0 : before - next.get(row.dataset.rowId);
      if (before === undefined) row.animate([{ opacity: 0 }, { opacity: 1 }], timing);
      else if (shift) row.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], timing);
    }
  }, [bodyRef, orderKey]);
}
