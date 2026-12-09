// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { agentNotificationTitle } from "../prompt-watcher.js";

// /api/notifications : web push subscriptions of the caller's devices, and a live test through one of their agents.
export function notificationRoutes({ push, tmux, projects, sessionVisible, notificationIcon, recordNotification = null }) {
  const router = express.Router();
  const notificationTestCursor = new Map();
  router.get("/api/notifications", (_request, response) => {
    response.json({ publicKey: push.publicKey() });
  });

  router.post("/api/notifications/subscribe", async (request, response, next) => {
    try {
      await push.subscribe(request.body?.subscription, request.profile.id, String(request.body?.deviceId || "").slice(0, 64) || null);
      response.status(201).json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/notifications/subscribe", async (request, response, next) => {
    try {
      await push.unsubscribe(request.body?.endpoint, request.profile.id);
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/notifications/test", async (request, response, next) => {
    try {
      // Full-scale test: borrow the most recent agent to check the icon and the opening.
      const visible = (await tmux.list()).filter((session) => session.managed && sessionVisible(request.profile.id, session.id));
      // Each test takes the next agent: you see the icons rotate (project logo, Codex, Claude, terminal).
      const cursor = (notificationTestCursor.get(request.profile.id) || 0) % Math.max(1, visible.length);
      notificationTestCursor.set(request.profile.id, cursor + 1);
      const sample = visible[cursor] || null;
      const devices = await push.send({
        title: sample ? agentNotificationTitle(sample.projectId ? projects.get(sample.projectId)?.name : sample.name, "Test notification") : "Noyau connected",
        body: sample ? `Verified the icon and that ${sample.name} opens.` : "Notifications are ready on this device.",
        tag: "noyau-test",
        icon: sample ? await notificationIcon(sample.id) : null,
        sessionId: sample?.id || null,
        url: sample ? `/?session=${encodeURIComponent(sample.id)}&profile=${encodeURIComponent(request.profile.id)}` : "/",
      }, request.profile.id, null, { everywhere: true });
      // The in-app toast is tested too: it is what an open screen without push shows.
      const inApp = sample && recordNotification
        ? Boolean(await recordNotification(request.profile.id, { kind: "agent", title: sample.name, body: "Test notification: this is how an agent waiting for you appears.", url: `/?session=${encodeURIComponent(sample.id)}`, target: { kind: "session", id: sample.id, state: "waiting" } }).catch(() => null))
        : false;
      if (!devices && !inApp) return response.status(400).json({
        error: "No active push device. Re-enable alerts from the installed HTTPS app.",
        code: "no-active-push-device",
      });
      response.json({ ok: true, devices, inApp, agent: sample?.name || null, icon: sample ? await notificationIcon(sample.id) : null });
    } catch (error) {
      next(error);
    }
  });
  return router;
}
