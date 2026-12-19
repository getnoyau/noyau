// SPDX-License-Identifier: AGPL-3.0-only
// The lifted copy of a card that follows the pointer, and the geometry of a board drag.
import { prefersReducedMotion } from "./board-flip.jsx";

const LANDING_MS = 190;
const EDGE_ZONE_PX = 56;
const EDGE_SPEED_PX = 14;
const LIFTED = " rotate(1.5deg) scale(1.02)";

export function createGhost(card) {
  const rect = card.getBoundingClientRect();
  const layer = document.createElement("div");
  layer.className = "todos-page task-ghost-layer";
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  const copy = card.cloneNode(true);
  for (const name of ["data-todo-id", "data-todo-ref", "tabindex", "role", "aria-label", "aria-describedby"]) copy.removeAttribute(name);
  copy.classList.remove("dragging");
  copy.classList.add("task-ghost");
  copy.style.width = `${rect.width}px`;
  copy.style.height = `${rect.height}px`;
  layer.append(copy);
  document.body.append(layer);
  return { layer, copy, rect };
}

export function placeGhost({ ghost, x, y, offsetX, offsetY }) {
  ghost.left = x - offsetX;
  ghost.top = y - offsetY;
  ghost.copy.style.transform = `translate3d(${ghost.left}px, ${ghost.top}px, 0)${prefersReducedMotion() ? "" : LIFTED}`;
}

/** Glides the ghost onto `card`, or fades it into `target` when the card is not on screen, then removes it. */
export async function landGhost(ghost, card, target) {
  const rect = card?.getBoundingClientRect();
  const isVisible = rect?.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
  const box = isVisible ? null : target?.getBoundingClientRect();
  if (!prefersReducedMotion() && (isVisible || box)) {
    const end = isVisible
      ? { transform: `translate3d(${rect.left}px, ${rect.top}px, 0)` }
      : { transform: `translate3d(${box.left + box.width / 2 - ghost.rect.width / 2}px, ${box.top + box.height / 2 - ghost.rect.height / 2}px, 0) scale(.3)`, opacity: 0 };
    const easing = getComputedStyle(ghost.copy).getPropertyValue("--ny-ease").trim() || "ease-out";
    try { await ghost.copy.animate([{ transform: ghost.copy.style.transform }, end], { duration: LANDING_MS, easing, fill: "forwards" }).finished; } catch { /* removed early */ }
  }
  ghost.layer.remove();
}

/** Column, zone pill or subfolder under the pointer. Columns hug their cards, so the space below one still belongs to it. */
export function dropTargetAt(x, y, board) {
  const hit = document.elementFromPoint(x, y)?.closest("[data-drop-folder], [data-drop-status]");
  if (hit) return hit;
  const area = board.getBoundingClientRect();
  if (y < area.top || x < area.left || x > area.right) return null;
  let nearest = null, distance = Infinity;
  for (const column of board.querySelectorAll(":scope > [data-drop-status]")) {
    const rect = column.getBoundingClientRect();
    if (!rect.width) continue;
    const gap = Math.max(rect.left - x, x - rect.right, 0);
    if (gap < distance) { nearest = column; distance = gap; }
  }
  return nearest;
}

export function verticalScroller(node) {
  for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return document.scrollingElement;
}

const edgeSpeed = (value, start, end) => {
  if (value < start + EDGE_ZONE_PX) return -Math.ceil(EDGE_SPEED_PX * Math.min(1, (start + EDGE_ZONE_PX - value) / EDGE_ZONE_PX));
  if (value > end - EDGE_ZONE_PX) return Math.ceil(EDGE_SPEED_PX * Math.min(1, (value - end + EDGE_ZONE_PX) / EDGE_ZONE_PX));
  return 0;
};

/** Scrolls the board sideways and the page up or down near their edges. Returns true when something moved. */
export function scrollNearEdges({ x, y, board, scroller }) {
  const area = board.getBoundingClientRect();
  const left = board.scrollLeft, top = scroller.scrollTop;
  const sideways = edgeSpeed(x, Math.max(area.left, 0), Math.min(area.right, window.innerWidth));
  const isPage = scroller === document.scrollingElement;
  const frame = isPage ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
  const vertical = edgeSpeed(y, frame.top, frame.bottom);
  if (sideways) board.scrollLeft += sideways;
  if (vertical) scroller.scrollTop += vertical;
  return board.scrollLeft !== left || scroller.scrollTop !== top;
}
