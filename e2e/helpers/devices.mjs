// SPDX-License-Identifier: AGPL-3.0-only
// Viewports and browser contexts shared by the specs.

const PHONE_WIDTH_PX = 390;
const PHONE_HEIGHT_PX = 844;
const DESKTOP_HEIGHT_PX = 900;
/** Below this width the app switches to its phone layout. */
const PHONE_BREAKPOINT_PX = 760;

export const PHONE_VIEWPORT = { width: PHONE_WIDTH_PX, height: PHONE_HEIGHT_PX };
export const DESKTOP_VIEWPORT = { width: 1280, height: DESKTOP_HEIGHT_PX };
export const WIDE_VIEWPORT = { width: 1440, height: DESKTOP_HEIGHT_PX };

/** Context options for a touch phone (`test.use` or `browser.newContext`). */
export const PHONE = { viewport: PHONE_VIEWPORT, isMobile: true, hasTouch: true };

export const isPhoneWidth = (width) => width < PHONE_BREAKPOINT_PX;

/** Phone widths get a phone height and touch; wider ones a desktop window. */
function viewportFor(width) {
  const phone = isPhoneWidth(width);
  return { viewport: { width, height: phone ? PHONE_HEIGHT_PX : DESKTOP_HEIGHT_PX }, isMobile: phone, hasTouch: phone };
}

/** New French context without service worker, sized for `width`. */
export function newContextFor(browser, width, options = {}) {
  return browser.newContext({ ...viewportFor(width), locale: "fr-FR", serviceWorkers: "block", ...options });
}
