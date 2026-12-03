// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { agentNotificationTitle } from "../prompt-watcher.js";

// /api/notifications : web push subscriptions of the caller's devices, and a live test through one of their agents.
export function notificationRoutes({ push, tmux, projects, sessionVisible, notificationIcon }) {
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
      // Test grandeur nature: on emprunte l'agent le plus recent pour verifier l'icone et l'ouverture.
      const visible = (await tmux.list()).filter((session) => session.managed && sessionVisible(request.profile.id, session.id));
      // Chaque test prend l'agent suivant: on voit tourner les icones (logo projet, Codex, Claude, terminal).
      const cursor = (notificationTestCursor.get(request.profile.id) || 0) % Math.max(1, visible.length);
      notificationTestCursor.set(request.profile.id, cursor + 1);
      const sample = visible[cursor] || null;
      const devices = await push.send({
        title: sample ? agentNotificationTitle(sample.projectId ? projects.get(sample.projectId)?.name : sample.name, "Test notification") : "Noyau connecté",
        body: sample ? `Icône et ouverture de ${sample.name} vérifiées.` : "Notifications prêtes sur cet appareil.",
        tag: "noyau-test",
        icon: sample ? await notificationIcon(sample.id) : null,
        sessionId: sample?.id || null,
        url: sample ? `/?session=${encodeURIComponent(sample.id)}&profile=${encodeURIComponent(request.profile.id)}` : "/",
      }, request.profile.id);
      if (!devices) throw new Error("Aucun appareil push actif. Réactive alertes depuis app HTTPS installée.");
      response.json({ ok: true, devices, agent: sample?.name || null, icon: sample ? await notificationIcon(sample.id) : null });
    } catch (error) {
      next(error);
    }
  });
  return router;
}
