// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import os from "node:os";
import { createRouter } from "./router.js";

// A browser of this computer, by loopback or one of its own addresses. A relay or a proxy says whom it forwards for.
export function fromThisComputer(request, interfaces = os.networkInterfaces()) {
  const address = String(request.socket.remoteAddress || "").replace(/^::ffff:/, "").split("%")[0];
  if (request.headers["x-forwarded-for"]) return false;
  return address === "::1" || address.startsWith("127.") || Object.values(interfaces).flat().some((item) => item?.address.split("%")[0] === address);
}

// A screen left open and untouched is not looked at.
const LOOKING_IDLE_MS = 5 * 60_000;

/**
 * POST /api/presence: which device shows which session, and whether a remote screen keeps the machine awake.
 * @param {{
 *   presence: { update(profileId: string, deviceId: string, sessionId: string | null, visible: boolean, idleMs: number): void },
 *   powerService: { touchClient(): void },
 *   loopbackRequest: (request: import("express").Request) => boolean,
 *   validSessionId: (id: string) => boolean,
 *   onLooked?: (profileId: string) => void,
 *   onPage?: (profileId: string, page: { origin: string, language: string, isThisComputer: boolean }) => void,
 * }} deps
 */
export function presenceRoutes({ presence, powerService, loopbackRequest, validSessionId, onLooked, onPage }) {
  const router = createRouter();
  router.post("/api/presence", (request, response) => {
    const deviceId = String(request.body?.deviceId || "").slice(0, 64);
    const sessionId = validSessionId(String(request.body?.sessionId || "")) ? request.body.sessionId : null;
    presence.update(/** @type {any} */ (request).profile.id, deviceId, sessionId, request.body?.visible !== false, Number(request.body?.idleMs));
    // The quota shows in the top bar of every screen: one being used has it in sight.
    if (request.body?.visible !== false && !(Number(request.body?.idleMs) >= LOOKING_IDLE_MS)) onLooked?.(/** @type {any} */ (request).profile.id);
    if (request.body?.visible !== false) onPage?.(/** @type {any} */ (request).profile.id, { origin: String(request.headers.origin || ""), language: String(request.body?.language || ""), isThisComputer: fromThisComputer(request) });
    // An open remote screen indicates a reader; an unattended local kiosk does not count.
    if (request.body?.visible !== false && !loopbackRequest(request)) powerService.touchClient();
    response.status(204).end();
  });
  return router;
}
