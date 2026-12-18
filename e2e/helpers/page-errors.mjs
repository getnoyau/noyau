// SPDX-License-Identifier: AGPL-3.0-only
// WebKit reports a fetch that a navigation cancelled as an uncaught "access control checks" error, even when the page caught it.
const CANCELLED_FETCH = /Fetch API cannot load (\S+) due to access control checks\./;

export function isCancelledFetch(error, pageUrl) {
  const match = CANCELLED_FETCH.exec(error?.stack || `${error?.name}: ${error?.message}`);
  if (!match) return false;
  try { return new URL(match[1]).origin === new URL(pageUrl).origin; } catch { return false; }
}

// page.on("pageerror") without that WebKit noise: a same-origin request never fails an access control check for real.
export function onPageError(page, listener) {
  page.on("pageerror", (error) => { if (!isCancelledFetch(error, page.url())) listener(error); });
}
