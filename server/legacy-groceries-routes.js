// SPDX-License-Identifier: AGPL-3.0-only
// Former Courses module paths that the noyau-groceries plugin does not answer itself: phone pairing (now Noyau's
// plugin devices) and the one-shot recipe import (now a background job, awaited here).
// TODO remove after store review 0.285: only the UI bundled in the 0.285 app binary still calls them.
import express from "express";

const PLUGIN_ID = "noyau-groceries";
const IMPORT_WAIT_MS = 110_000;
const IMPORT_POLL_MS = 1_500;

export function legacyGroceriesRoutes({ service, isAdmin, wait = IMPORT_WAIT_MS, poll = IMPORT_POLL_MS }) {
  const router = express.Router();
  const who = (request) => ({ profileId: request.profile?.id, admin: isAdmin(request) });
  const route = (request, method, path, body = null) => service.invoke(PLUGIN_ID, "route", null, { method, path, query: {}, body }, who(request));
  const failed = (response, error) => response.status(error.statusCode || 500).json({ error: error.message || "Erreur.", ...(error.code ? { code: error.code } : {}) });

  router.get("/devices", (request, response) => {
    try { response.json({ devices: service.listDevices(PLUGIN_ID, who(request)).map(({ label, profileId: _profile, ...device }) => ({ ...device, name: label })) }); } catch (error) { failed(response, error); }
  });
  router.post("/devices", async (request, response) => {
    try { response.status(201).json({ ...await service.addDevice(PLUGIN_ID, who(request), request.body?.name || "Application Noyau"), scope: "groceries.sync" }); } catch (error) { failed(response, error); }
  });
  router.delete("/devices/:id", async (request, response) => {
    // The former module answered 204 even for an unknown device (logout revokes blindly).
    try { await service.revokeDevice(PLUGIN_ID, who(request), request.params.id); } catch (error) { if (error.statusCode !== 404) return failed(response, error); }
    response.sendStatus(204);
  });

  router.post("/recipe-import", async (request, response) => {
    try {
      const queued = await route(request, "POST", "/import-jobs", { url: request.body?.url });
      if (queued?.status >= 400) return response.status(queued.status).json(queued.body);
      const id = queued?.body?.job?.id;
      const deadline = Date.now() + wait;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, poll));
        const job = (await route(request, "GET", `/import-jobs/${encodeURIComponent(id)}`))?.body?.job;
        if (!job) return response.status(404).json({ error: "Import introuvable." });
        if (job.status === "loading" || job.status === "queued") continue;
        await route(request, "DELETE", `/import-jobs/${encodeURIComponent(id)}`).catch(() => null);
        return job.status === "ready" ? response.json(job.result) : response.status(422).json({ error: job.error || "Import impossible." });
      }
      response.status(504).json({ error: "Import trop long : retrouvez-le dans la file des imports." });
    } catch (error) { failed(response, error); }
  });
  return router;
}
