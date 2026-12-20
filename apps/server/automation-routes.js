// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/automations: managed by the owner (UI session). API tokens have no access to it.
export function automationRoutes({ automations, detected = async () => [] }) {
  const router = express.Router();
  router.use((request, response, next) => (request.apiTokenId || request.agentSessionId ? response.status(403).json({ error: "API tokens and agent tokens cannot manage automations." }) : next()));
  const handle = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(request, response)); } catch (error) { next(error); }
  };
  router.get("/", handle((request) => ({ tasks: automations.list(request.profile.id), now: Date.now() })));
  // Timers and cron jobs of the account's projects, found on the machine: read only.
  router.get("/detected", handle(async (request) => ({ automations: await detected(request.profile.id) })));
  router.post("/preview", handle((request) => automations.preview(request.body || {})));
  router.post("/", handle(async (request, response) => { response.status(201); return automations.create(request.profile.id, request.body || {}); }));
  router.patch("/:id", handle((request) => automations.update(request.profile.id, request.params.id, request.body || {})));
  router.delete("/:id", handle(async (request) => ({ removed: await automations.remove(request.profile.id, request.params.id) })));
  router.post("/:id/run", handle((request) => automations.runNow(request.profile.id, request.params.id)));
  router.post("/:id/rotate", handle((request) => automations.rotate(request.profile.id, request.params.id, { signature: request.body?.signature === true })));
  router.get("/:id/deliveries", handle((request) => ({ deliveries: automations.deliveries(request.profile.id, request.params.id) })));
  return router;
}

// Public reception: raw body (for the signature), 1 MiB at most. Mounted before the session check.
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
    if (error.type === "entity.too.large") return response.status(413).json({ error: "Request body exceeds 1 MiB." });
    next(error);
  });
  return router;
}
