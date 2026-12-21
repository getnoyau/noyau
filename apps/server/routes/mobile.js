// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { sendMobileRelease } from "../mobile-releases.js";
import { deviceRef, scrubPushMessage } from "../native-push-service.js";
import { credentialOf } from "../http/live-connections.js";
import { createRouter } from "./router.js";

const TERMINAL_SOCKET = /^\/ws\/terminal\/([a-zA-Z0-9_-]{1,80})$/;
const PUSH_REPORT_STAGES = new Set(["permission", "registration", "subscribe", "timeout"]);
const PUSH_PLATFORMS = new Set(["android", "ios"]);

async function readReleases(dataDir) {
  try {
    return JSON.parse(await fs.readFile(path.join(dataDir, "mobile-releases.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return { android: null, ios: null };
    throw error;
  }
}

export function mobileRoutes({ backgroundAlerts, dataDir, nativePush, nativeWebSocketTickets, sessionVisible }) {
  const router = createRouter();
  router.get("/api/mobile/releases", async (_request, response, next) => {
    try {
      response.json(await readReleases(dataDir));
    } catch (error) {
      next(error);
    }
  });
  router.get("/api/mobile/releases/:platform/file", (request, response, next) => sendMobileRelease(dataDir, request.params.platform, response, next));

  // The native app cannot send the session cookie on a websocket: it trades it for a short ticket bound to one path.
  router.post("/api/mobile/ws-ticket", async (request, response, next) => {
    try {
      const target = String(request.body?.path || "");
      const match = target.match(TERMINAL_SOCKET);
      if (target === "/ws/session-changes" && request.agentSessionId) return response.sendStatus(403);
      const terminalAllowed = match && sessionVisible(request.profile.id, match[1]);
      if (target !== "/ws/voice" && target !== "/ws/session-changes" && !terminalAllowed) throw new Error("Mobile session unreachable.");
      response.set("Cache-Control", "no-store").json(nativeWebSocketTickets.issue(request.profile.id, target, credentialOf(request)));
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/mobile/push-status", (request, response) => {
    const devices = nativePush.devices(request.profile.id).map(({ token, ...device }) => device);
    response.json({
      configured: nativePush.status(),
      sources: nativePush.sources(),
      devices,
      backgroundDevices: backgroundAlerts.devices(request.profile.id).length,
    });
  });
  router.post("/api/mobile/background-alerts", async (request, response, next) => {
    try {
      const device = await backgroundAlerts.register(request.profile.id, request.body || {});
      response.set("Cache-Control", "no-store").status(201).json(device);
    } catch (error) {
      next(error);
    }
  });
  router.delete("/api/mobile/background-alerts", async (request, response, next) => {
    try {
      await backgroundAlerts.unregister(request.profile.id, request.body?.deviceId);
      response.sendStatus(204);
    } catch (error) {
      next(error);
    }
  });
  router.post("/api/mobile/push", async (request, response, next) => {
    try {
      await nativePush.subscribe(request.profile.id, request.body || {});
      response.sendStatus(204);
    } catch (error) {
      next(error);
    }
  });
  // The phone reports why it could not register (permission, APNs, timeout): only a stage, a platform and a scrubbed short message reach the log.
  router.post("/api/mobile/push-report", (request, response) => {
    const { stage, platform, deviceId, message } = request.body || {};
    if (!PUSH_REPORT_STAGES.has(stage)) return response.sendStatus(400);
    const platformName = PUSH_PLATFORMS.has(platform) ? platform : "unknown";
    console.warn(`[push] ${platformName} device ${deviceRef(deviceId)} (profile ${request.profile.id}) could not register at stage ${stage}: ${scrubPushMessage(message)}`);
    response.sendStatus(204);
  });
  router.delete("/api/mobile/push", async (request, response, next) => {
    try {
      await nativePush.unsubscribe(request.profile.id, request.body?.deviceId);
      response.sendStatus(204);
    } catch (error) {
      next(error);
    }
  });
  return router;
}
