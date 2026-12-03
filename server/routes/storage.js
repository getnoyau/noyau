// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/system/storage (machine-wide sizes, admins) and /api/storage/maintenance (retention and cleanup).
export function storageRoutes({ storageUsage, storageMaintenance, categories, isAdminRequest, adminAudit }) {
  const router = express.Router();
  // Liste tous les dossiers de la machine: réservé au profil administrateur.
  router.get("/api/system/storage", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Détail du stockage réservé aux administrateurs." });
      response.set("Cache-Control", "no-store").json(await storageUsage.view({ refresh: request.query.refresh === "1" }));
    } catch (error) { next(error); }
  });

  // Storage retention: every profile sees and sets its own data; machine-wide categories are for admins.
  const storageScope = (request) => ({ profileId: request.profile.id, admin: isAdminRequest(request) });
  router.get("/api/storage/maintenance", async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await storageMaintenance.view(storageScope(request))); } catch (error) { next(error); }
  });
  router.put("/api/storage/maintenance", async (request, response, next) => {
    try {
      const scope = storageScope(request);
      const { key, enabled, days, keep, auto } = request.body || {};
      const category = key ? categories.find((item) => item.key === key) : null;
      if (key && !category) return response.status(400).json({ error: "Catégorie inconnue." });
      if ((auto !== undefined || category?.scope === "machine") && !scope.admin) return response.status(403).json({ error: "Réservé aux administrateurs." });
      await storageMaintenance.update({ key, enabled, days, keep, auto, profileId: scope.profileId });
      response.json(await storageMaintenance.view(scope));
    } catch (error) { if (/inconnue|invalide/.test(error.message)) return response.status(400).json({ error: error.message }); next(error); }
  });
  router.post("/api/storage/maintenance/preview", async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await storageMaintenance.plan({ ...storageScope(request), samples: true })); } catch (error) { next(error); }
  });
  router.post("/api/storage/maintenance/run", async (request, response, next) => {
    try {
      const scope = storageScope(request);
      const keys = Array.isArray(request.body?.keys) ? request.body.keys.map(String).filter((key) => categories.some((item) => item.key === key)) : null;
      const run = await storageMaintenance.run({ keys, admin: scope.admin, profileIds: [scope.profileId], profileId: scope.profileId });
      if (scope.admin) await adminAudit.record({ actorId: scope.profileId, action: "storage.cleanup", targetId: null, details: { categories: run.categories.filter((item) => item.done).map((item) => item.key) } }).catch(() => {});
      response.json({ run: storageMaintenance.publicRun(run, scope), view: await storageMaintenance.view(scope) });
    } catch (error) { next(error); }
  });
  return router;
}
