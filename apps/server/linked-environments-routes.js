// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { assertPrivateLink } from "./linked-environments.js";

export function linkedEnvironmentsRoutes({ store, isPrimary, sessionHandover, sessionStore, tmux }) {
  const router = express.Router();
  router.use((request, response, next) => {
    if (!isPrimary(request)) return response.status(403).json({ error: "Administrators only." });
    next();
  });

  router.get("/", (_request, response) => {
    response.set("Cache-Control", "no-store").json({ environments: store.list() });
  });

  router.post("/", async (request, response, next) => {
    try { response.status(201).json({ environment: await store.add(request.body || {}) }); } catch (error) { next(error); }
  });

  router.patch("/:id", async (request, response, next) => {
    try { response.json({ environment: await store.update(request.params.id, request.body || {}) }); } catch (error) { next(error); }
  });

  router.delete("/:id", async (request, response, next) => {
    try { await store.remove(request.params.id); response.json({ ok: true }); } catch (error) { next(error); }
  });

  router.post("/:id/ping", async (request, response, next) => {
    try { response.json({ environment: await store.ping(request.params.id) }); } catch (error) { next(error); }
  });

  router.post("/:id/handoff", async (request, response, next) => {
    try {
      const env = store.getRaw(request.params.id);
      // Addresses saved before https was required are refused here too.
      await assertPrivateLink(env.url, store.network);
      const token = store.tokenFor(env);
      const sessionId = String(request.body?.sessionId || "").trim();
      const session = (await tmux.list()).find((item) => item.id === sessionId);
      const metadata = sessionStore.get(sessionId);
      if (!session || !metadata) return response.status(404).json({ error: "Agent not found." });
      const targetAssistant = String(request.body?.assistant || session.assistant || "claude");
      const { prompt } = await sessionHandover.prompt({ session, metadata, target: targetAssistant, isRemote: true });
      const res = await fetch(`${env.url}/api/sessions`, {
        method: "POST",
        redirect: "manual",
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          name: metadata.name || session.name,
          assistant: targetAssistant,
          cwd: request.body?.cwd || session.cwd,
          prompt,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return response.status(502).json({ error: err.error || `Remote environment returned HTTP ${res.status}.` });
      }
      const created = await res.json();
      response.status(201).json({ ok: true, remoteUrl: env.url, session: created });
    } catch (error) { next(error); }
  });

  return router;
}
