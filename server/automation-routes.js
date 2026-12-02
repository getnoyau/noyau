// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/automations : gestion par le propriétaire (session de l'interface). Les jetons d'API n'y ont pas accès.
export function automationRoutes({ automations }) {
  const router = express.Router();
  router.use((request, response, next) => (request.apiTokenId || request.agentSessionId ? response.status(403).json({ error: "Un jeton API ou d'agent ne peut pas gérer les automatisations." }) : next()));
  const handle = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(request, response)); } catch (error) { next(error); }
  };
  router.get("/", handle((request) => ({ tasks: automations.list(request.profile.id), now: Date.now() })));
  router.post("/preview", handle((request) => automations.preview(request.body || {})));
  router.post("/", handle(async (request, response) => { response.status(201); return automations.create(request.profile.id, request.body || {}); }));
  router.patch("/:id", handle((request) => automations.update(request.profile.id, request.params.id, request.body || {})));
  router.delete("/:id", handle(async (request) => ({ removed: await automations.remove(request.profile.id, request.params.id) })));
  router.post("/:id/run", handle((request) => automations.runNow(request.profile.id, request.params.id)));
  router.post("/:id/rotate", handle((request) => automations.rotate(request.profile.id, request.params.id, { signature: request.body?.signature === true })));
  router.get("/:id/deliveries", handle((request) => ({ deliveries: automations.deliveries(request.profile.id, request.params.id) })));
  return router;
}

// Réception publique : corps brut (pour la signature), 1 Mio au plus. Monté avant le contrôle de session.
export function webhookReceiver({ automations }) {
  const router = express.Router();
  router.post("/:hookId", express.raw({ type: () => true, limit: "1mb" }), async (request, response, next) => {
    try {
      const result = await automations.receive(String(request.params.hookId), {
        headers: request.headers, query: request.query || {}, rawBody: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
      });
      response.set("Cache-Control", "no-store").status(result.code).json(result.body);
    } catch (error) { next(error); }
  });
  router.use((error, _request, response, next) => {
    if (error.type === "entity.too.large") return response.status(413).json({ error: "Corps de requête au-delà de 1 Mio." });
    next(error);
  });
  return router;
}
