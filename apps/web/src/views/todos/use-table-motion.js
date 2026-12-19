// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef } from "react";

export const MOVE_DURATION_MS = 200;
export const MOVE_EASING = "cubic-bezier(.32, .72, 0, 1)";

export const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Never under a sliding neighbour: a finger on the row that just came back would act on the neighbour instead.
const COVER = { zIndex: 1, background: "var(--ny-surface)" };

// Rows slide from where they were to where they are when the order changes. A new row fades in,
// or covers its place at once when others slide out of it.
export function useRowMotion(bodyRef, orderKey) {
  const tops = useRef(new Map());
  useLayoutEffect(() => {
    const rows = [...(bodyRef.current?.querySelectorAll("[data-row-id]") || [])];
    const next = new Map(rows.map((row) => [row.dataset.rowId, row.offsetTop]));
    const previous = tops.current;
    tops.current = next;
    if (!previous.size || prefersReducedMotion()) return;
    const timing = { duration: MOVE_DURATION_MS, easing: MOVE_EASING };
    const shiftOf = (row) => (previous.has(row.dataset.rowId) ? previous.get(row.dataset.rowId) - next.get(row.dataset.rowId) : 0);
    const entrance = rows.some(shiftOf) ? [COVER, COVER] : [{ opacity: 0 }, { opacity: 1 }];
    for (const row of rows) {
      const shift = shiftOf(row);
      if (!previous.has(row.dataset.rowId)) row.animate(entrance, timing);
      else if (shift) row.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], timing);
    }
  }, [bodyRef, orderKey]);
}
