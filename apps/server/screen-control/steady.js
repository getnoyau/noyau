// SPDX-License-Identifier: AGPL-3.0-only
// "The screen changed under the target": a click made from a screenshot must land on what the agent saw. Compares a small crop
// of the screenshot it last looked at with the same region captured now.
const RADIUS_PX = 48;
const PIXEL_DELTA = 32;
export const CHANGED_FRACTION = 0.05;

export const STALE_TARGET = "The screen changed under the target (the page moved or loaded something), so nothing was clicked. Take a new screenshot, look again, then click.";

// point: screen pixels. -> the box to compare, clamped to the screen, or null when the reference does not cover it.
export function targetBox(point, screen, reference) {
  const x = Math.max(0, Math.round(point.x) - RADIUS_PX);
  const y = Math.max(0, Math.round(point.y) - RADIUS_PX);
  const box = { x, y, width: Math.min(screen.widthPx, Math.round(point.x) + RADIUS_PX) - x, height: Math.min(screen.heightPx, Math.round(point.y) + RADIUS_PX) - y };
  const area = reference.area || { x: 0, y: 0, width: reference.capture.widthPx, height: reference.capture.heightPx };
  const isCovered = box.x >= area.x && box.y >= area.y && box.x + box.width <= area.x + area.width && box.y + box.height <= area.y + area.height;
  return box.width > 0 && box.height > 0 && isCovered ? box : null;
}

// reference: { capture: { data, widthPx }, area }; fresh: { data } of exactly `box`. -> share of pixels that differ clearly.
export function changedFraction(reference, fresh, box) {
  const area = reference.area || { x: 0, y: 0 };
  const stride = reference.capture.widthPx * 4;
  let changed = 0;
  for (let row = 0; row < box.height; row += 1) {
    const before = (box.y - area.y + row) * stride + (box.x - area.x) * 4;
    const now = row * box.width * 4;
    for (let column = 0; column < box.width; column += 1) {
      const a = before + column * 4;
      const b = now + column * 4;
      if (Math.abs(reference.capture.data[a] - fresh.data[b]) > PIXEL_DELTA || Math.abs(reference.capture.data[a + 1] - fresh.data[b + 1]) > PIXEL_DELTA || Math.abs(reference.capture.data[a + 2] - fresh.data[b + 2]) > PIXEL_DELTA) changed += 1;
    }
  }
  return changed / (box.width * box.height);
}

// Whether two pictures of the whole screen differ anywhere. A blinking caret or a clock counts: only "nothing at all" is sure.
export function hasChanged(before, after) {
  if (before.widthPx !== after.widthPx || before.heightPx !== after.heightPx) return true;
  if (before.data.equals(after.data)) return false;
  for (let at = 0; at < before.data.length; at += 4) {
    if (Math.abs(before.data[at] - after.data[at]) > PIXEL_DELTA || Math.abs(before.data[at + 1] - after.data[at + 1]) > PIXEL_DELTA || Math.abs(before.data[at + 2] - after.data[at + 2]) > PIXEL_DELTA) return true;
  }
  return false;
}
