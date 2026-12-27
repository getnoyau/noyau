// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

const ids = (body) => (Array.isArray(body?.ids) ? body.ids.map(String).slice(0, 2000) : []);

// /api/admin/systems: the same rights as the tool import. Mounted behind noApiToken and the administrator check.
export function systemsRoutes({ systems, audit = () => {} }) {
  const router = express.Router();
  const handle = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(request)); }
    catch (error) {
      if (error.statusCode && error.statusCode < 500) return response.status(error.statusCode).json({ error: error.message, code: error.code });
      next(error);
    }
  };

  router.get("/items", handle((request) => systems.items(request.profile.id)));
  router.post("/review", handle((request) => systems.build(request.profile.id, ids(request.body))));
  router.post("/export", handle(async (request) => {
    const { raw, document } = await systems.exportFile(request.profile.id, ids(request.body));
    void audit(request.profile.id, "systems.export", { agents: document.agents.length, skills: document.skills.length, automations: document.automations.length });
    return { raw };
  }));
  router.post("/preview", handle((request) => systems.preview(request.profile.id, request.body?.raw, String(request.body?.projectId || ""))));
  router.post("/apply", handle(async (request) => {
    if (!ids(request.body).length) throw Object.assign(new Error("Nothing selected."), { statusCode: 400 });
    const result = await systems.apply(request.profile.id, request.body?.raw, ids(request.body), { projectId: String(request.body?.projectId || ""), mapping: request.body?.mapping || {} });
    void audit(request.profile.id, "systems.import", { created: result.created.length, failed: result.failed.length });
    return result;
  }));

  return router;
}
