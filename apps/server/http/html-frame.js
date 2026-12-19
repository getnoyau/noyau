// SPDX-License-Identifier: AGPL-3.0-only
// Host page of agent-written HTML (apps/web/public/html-frame.html): it needs its own CSP, because the app's blocks
// inline scripts. What the content may load is in the page's meta tag; a header alone can force the opaque origin.
export const HTML_FRAME_PATH = "/html-frame.html";
export const HTML_FRAME_CSP = "sandbox allow-scripts; frame-ancestors 'self'";

/** @type {import("express").RequestHandler} */
export function htmlFrameHeaders(_request, response, next) {
  response.setHeader("Content-Security-Policy", HTML_FRAME_CSP);
  response.setHeader("X-Frame-Options", "SAMEORIGIN");
  next();
}
