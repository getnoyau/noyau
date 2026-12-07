// SPDX-License-Identifier: AGPL-3.0-only
// Horizontal swipe on a list row: pure decisions, tested without a browser.
import { EDGE_WIDTH } from "./edge-swipe.js";

export const LOCK_DISTANCE = 8;
export const MIN_THRESHOLD = 72;
export const THRESHOLD_RATIO = 0.35;
export const FLICK_SPEED = 0.5; // px/ms
export const FLICK_MIN = 40;
export { EDGE_WIDTH };

// Start near the left edge: reserved for the iOS back gesture.
export const startsOnBackEdge = (x, edge = EDGE_WIDTH) => x <= edge;

// First clear movement: "x" (swipe), "y" (scroll, let go), null (not decided yet).
export function lockDirection(dx, dy, lock = LOCK_DISTANCE) {
  if (Math.abs(dx) < lock && Math.abs(dy) < lock) return null;
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

export const swipeThreshold = (width) => Math.max(MIN_THRESHOLD, (width || 0) * THRESHOLD_RATIO);

// Displayed offset: free up to the limit, then elastic resistance; heavily damped on the side without an action.
export function swipeOffset(dx, { width = 360, leading = true, trailing = true } = {}) {
  const allowed = dx > 0 ? leading : trailing;
  const sign = Math.sign(dx);
  const distance = Math.abs(dx);
  if (!allowed) return sign * Math.min(24, distance * 0.15);
  const limit = width * 0.6;
  return sign * (distance <= limit ? distance : limit + (distance - limit) * 0.25);
}

// On finger lift: "leading" (swiped right), "trailing" (left) or null.
export function swipeDecision(dx, velocity, { width = 360, leading = true, trailing = true } = {}) {
  const side = dx > 0 ? "leading" : dx < 0 ? "trailing" : null;
  if (!side || (side === "leading" ? !leading : !trailing)) return null;
  const distance = Math.abs(dx);
  const flick = Math.abs(velocity) >= FLICK_SPEED && Math.sign(velocity) === Math.sign(dx) && distance >= FLICK_MIN;
  return distance >= swipeThreshold(width) || flick ? side : null;
}
