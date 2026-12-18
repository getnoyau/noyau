// SPDX-License-Identifier: AGPL-3.0-only
// Touch gestures for phone specs.

/** Longer than the app's long-press threshold. */
const LONG_PRESS_MS = 650;
/** One frame between touch moves, like a real finger. */
const MOVE_STEP_MS = 16;
const MOVE_STEPS = 12;

/** Long press via pointer events, `offsetX` px from the left edge, vertically centered. */
export async function longPress(target, { offsetX = 60, scroll = false } = {}) {
  if (scroll) await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  const point = { pointerType: "touch", isPrimary: true, clientX: box.x + offsetX, clientY: box.y + box.height / 2 };
  await target.dispatchEvent("pointerdown", point);
  await target.page().waitForTimeout(LONG_PRESS_MS);
  await target.dispatchEvent("pointerup", point);
  await target.dispatchEvent("click", point);
}

/**
 * Real CDP touch: hold at `from` for `hold` ms, then move vertically to `to.y` and release.
 * `afterHold` runs between the hold and the move; `cancel` ends with touchCancel like iOS after a long hold.
 */
export async function touchDrag(page, from, to, { hold = 450, afterHold, cancel = false } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const point = (x, y) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(from.x, from.y) });
  await page.waitForTimeout(hold);
  if (afterHold) await afterHold();
  for (let step = 1; step <= MOVE_STEPS; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(from.x, from.y + ((to.y - from.y) * step) / MOVE_STEPS) });
    await page.waitForTimeout(MOVE_STEP_MS);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: cancel ? "touchCancel" : "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Why a touch-drag or virtual-authenticator case runs in Chromium only (`test.skip(browserName !== "chromium", CDP_ONLY)`). */
export const CDP_ONLY = "needs the Chrome DevTools Protocol: Playwright has no touch move or virtual authenticator in WebKit and Firefox (WebKit cannot even construct a Touch)";
