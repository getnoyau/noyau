// SPDX-License-Identifier: AGPL-3.0-only
import { rangeBetween } from "../../../../packages/shared/thread-lanes.js";

// « Glisser pour régler » : appui sur le bouton d'action d'une ligne puis glissé vers le haut ou le bas
// sur les lignes de la même section ; relâcher applique l'action à toute la plage, Échap annule.
export function startDragRange(event, { anchorId, laneSelector = "[data-thread-lane]", onCommit }) {
  if (event.button !== undefined && event.button !== 0) return;
  const lane = event.currentTarget.closest(laneSelector);
  if (!lane) return;
  const ids = () => [...lane.querySelectorAll("[data-thread-id]")].map((row) => row.dataset.threadId);
  let range = [anchorId];
  let moved = false;
  const startY = event.clientY;
  const paint = () => lane.querySelectorAll("[data-thread-id]").forEach((row) => row.classList.toggle("ny-drag-range", moved && range.includes(row.dataset.threadId)));
  const move = (moveEvent) => {
    if (!moved && Math.abs(moveEvent.clientY - startY) < 6) return;
    moved = true;
    document.body.classList.add("ny-dragging-range");
    const row = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)?.closest?.("[data-thread-id]");
    if (row && lane.contains(row)) range = rangeBetween(ids(), anchorId, row.dataset.threadId);
    paint();
  };
  const finish = (commit) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("keydown", key, true);
    document.body.classList.remove("ny-dragging-range");
    const wasMoved = moved;
    moved = false;
    paint();
    if (commit) onCommit(wasMoved ? range : [anchorId]);
    if (wasMoved) window.addEventListener("click", swallow, { capture: true, once: true });
  };
  const swallow = (clickEvent) => { clickEvent.stopPropagation(); clickEvent.preventDefault(); };
  const up = () => finish(true);
  const key = (keyEvent) => { if (keyEvent.key === "Escape") { keyEvent.preventDefault(); finish(false); } };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("keydown", key, true);
  event.preventDefault();
}
