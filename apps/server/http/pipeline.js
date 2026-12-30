// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Request pipeline middleware that runs before any route: cache invalidation, security headers, HTTPS redirect, activity.

const EASY_HOST = /^noyau(-[2-9])?\.local(:\d+)?$/i;

/** @typedef {import("express").RequestHandler} RequestHandler */

/**
 * Invalidate cached reads after an action by a user or an agent.
 * @param {{ heavyReads: { clear(): void } }} deps
 * @returns {RequestHandler}
 */
export function heavyReadsInvalidation({ heavyReads }) {
  return (request, response, next) => {
    if (request.method !== "GET" && request.method !== "HEAD" && request.path.startsWith("/api/") && !/^\/api\/(?:hooks|presence|voice\/events|client-log)/.test(request.path)) {
      heavyReads.clear();
      response.on("finish", () => heavyReads.clear());
    }
    next();
  };
}

/**
 * @param {import("express").Request} request
 * @param {import("express").Response} response
 * @param {import("express").NextFunction} next
 */
export function securityHeaders(request, response, next) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(self)");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'",
  );
  // The easy address can be switched off: a browser told to insist on HTTPS would then keep the name unusable for a year.
  if (request.secure) response.setHeader("Strict-Transport-Security", EASY_HOST.test(request.headers?.host || "") ? "max-age=0" : "max-age=31536000");
  next();
}

/**
 * Redirect plain HTTP to HTTPS when Noyau serves its own certificate.
 * @param {{ behindProxy: () => boolean, loopbackRequest: (request: import("express").Request) => boolean, redirectTarget: (url: string) => string }} deps
 * @returns {RequestHandler}
 */
export function httpsRedirect({ behindProxy, loopbackRequest, redirectTarget }) {
  return (request, response, next) => {
    if (request.secure || behindProxy() || !process.env.NOYAU_TLS_CERT || ["/noyau-ca.cer", "/noyau-easy.cer"].includes(request.path) || request.path.startsWith("/api/hooks/") || request.path.startsWith("/api/webhooks/")) return next();
    // Noyau for Chrome on this computer: Chrome does not trust Noyau's own certificate for an extension's calls,
    // and its bearer key never leaves this machine.
    if (request.path.startsWith("/api/") && /^Bearer\s/i.test(request.headers.authorization || "") && loopbackRequest(request)) return next();
    if (request.path.startsWith("/api/extension/pair") && loopbackRequest(request)) return next();
    // Allow plaintext gateway access only locally; a redirect would already expose the key.
    if (request.path === "/v1" || request.path.startsWith("/v1/")) {
      if (loopbackRequest(request)) return next();
      return response.status(403).json({ error: { message: "HTTPS is required for the Noyau model gateway: use https://<server>/v1.", type: "invalid_request_error", param: null, code: "https_required" } });
    }
    const host = String(request.headers.host || "");
    if (!/^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::\d{1,5})?$/.test(host)) return response.status(400).end();
    response.redirect(308, `https://${host}${redirectTarget(request.originalUrl)}`);
  };
}

export const BACKGROUND_AUTOMATED_PATHS = new Set([
  "/api/presence",
  "/api/system/hardware",
  "/api/system/resources",
  "/api/system/power",
  "/api/system/power/sleep",
  "/api/system/power/wake",
  "/api/system/power/schedule",
  "/api/system/activity",
  "/api/quotas",
  "/api/sessions",
  "/api/map",
  "/api/todos",
  "/api/todos/unread",
  "/api/weather",
  "/api/voice/status",
  "/api/agent-settings",
  "/api/version",
  "/version.json",
  "/sw.js",
]);

/**
 * @param {{ path: string, method: string }} request
 * @returns {boolean}
 */
export function isHumanActivity(request) {
  if (BACKGROUND_AUTOMATED_PATHS.has(request.path)) return false;
  if (request.path.startsWith("/api/system/power") || request.path.startsWith("/api/system/activity")) return false;
  if (request.path.startsWith("/assets/") || request.path.startsWith("/fonts/") || request.path.startsWith("/icons/") || request.path.startsWith("/backgrounds/")) {
    return false;
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
    return true;
  }
  return false;
}

/**
 * Count human writes as activity (and wake the machine when allowed); never cache HTML or the service worker.
 * @param {{ powerService: { touchActivity(): void, canWakeOnActivity(): boolean, wakeUp(): Promise<unknown> } }} deps
 * @returns {RequestHandler}
 */
export function activityTracker({ powerService }) {
  return (request, response, next) => {
    if (isHumanActivity(request)) {
      powerService.touchActivity();
      if (powerService.canWakeOnActivity()) {
        powerService.wakeUp().catch((error) => console.warn(`Automatic wake on activity failed: ${error.message}`));
      }
    }
    if (request.path === "/sw.js" || request.headers.accept?.includes("text/html")) {
      response.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    }
    next();
  };
}

/**
 * Bump the todo state generation around every write.
 * @param {{ todoRuntimeService: { bumpStateGeneration(): void } }} deps
 * @returns {RequestHandler}
 */
export function todoStateGeneration({ todoRuntimeService }) {
  return (request, response, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return next();
    // Bumped at start and end so a count computed while the write runs is not kept.
    todoRuntimeService.bumpStateGeneration();
    response.once("finish", () => { todoRuntimeService.bumpStateGeneration(); });
    response.once("close", () => { todoRuntimeService.bumpStateGeneration(); });
    return next();
  };
}
