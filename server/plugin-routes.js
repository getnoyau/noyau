// SPDX-License-Identifier: AGPL-3.0-only
// Routes des plugins : gestion réservée aux admins ; contributions, catalogue, demandes et appels servent chaque compte, à son nom (U2).
import express from "express";

export function pluginRoutes({ service, isAdmin, audit = async () => {} }) {
  const router = express.Router();
  const role = (request) => ({ admin: isAdmin(request) });
  const caller = (request) => ({ profileId: request.profile?.id, admin: isAdmin(request) });
  const adminOnly = (request, response, next) => (isAdmin(request) ? next() : response.status(403).json({ error: "Seul un administrateur peut gérer les plugins." }));
  const run = (handler) => async (request, response) => {
    try {
      response.json(await handler(request));
    } catch (error) {
      response.status(error.statusCode || 500).json({ error: error.message || "Erreur.", ...(error.code ? { code: error.code } : {}) });
    }
  };

  router.get("/contributions", run(async (request) => service.contributions(role(request))));
  router.get("/catalog", run(async (request) => service.catalog(role(request), request.profile?.id)));
  router.get("/", adminOnly, run(async () => service.list()));
  router.get("/registry", adminOnly, run(async () => service.registryCatalog()));

  // Installation tierce en deux temps : aperçu (rien n'est lancé), puis confirmation avec les permissions acceptées.
  router.post("/install/preview", adminOnly, run(async (request) => {
    const { kind, path, url, ref, data, name, id, version } = request.body || {};
    const source = kind === "archive" ? { kind, name, data: Buffer.from(String(data || ""), "base64") } : kind === "git" ? { kind, url, ref } : kind === "registry" ? { kind, id, version } : { kind, path };
    return { preview: await service.stage(source) };
  }));
  router.post("/install/confirm", adminOnly, run(async (request) => {
    const accepted = Array.isArray(request.body?.acceptedPermissions) ? request.body.acceptedPermissions : [];
    const plugin = await service.confirm(String(request.body?.token || ""), { accepted });
    await audit(request, "plugin.install", plugin.id, { version: plugin.version, source: plugin.source?.kind, permissions: accepted });
    return { plugin };
  }));
  router.delete("/install/:token", adminOnly, run(async (request) => { await service.discard(request.params.token); return { discarded: true }; }));

  router.patch("/:id", adminOnly, run(async (request) => {
    const { enabled, availability } = request.body || {};
    const plugin = await service.update(request.params.id, { enabled, availability });
    await audit(request, "plugin.update", request.params.id, { enabled, availability });
    return { plugin };
  }));
  router.post("/:id/install", adminOnly, run(async (request) => {
    const accepted = Array.isArray(request.body?.acceptedPermissions) ? request.body.acceptedPermissions : [];
    const plugin = await service.install(request.params.id, { accepted });
    await audit(request, "plugin.install", request.params.id, { permissions: accepted });
    return { plugin };
  }));
  router.delete("/:id", adminOnly, run(async (request) => {
    const purge = request.query.purge === "1";
    const plugin = await service.uninstall(request.params.id, { purge });
    await audit(request, "plugin.uninstall", request.params.id, { purge });
    return { plugin };
  }));
  router.get("/:id/settings", adminOnly, run(async (request) => ({ settings: service.settingsView(request.params.id) })));
  router.put("/:id/settings", adminOnly, run(async (request) => {
    const settings = await service.saveSettings(request.params.id, request.body?.values || {});
    await audit(request, "plugin.settings", request.params.id, { keys: Object.keys(request.body?.values || {}) });
    return { settings };
  }));
  router.delete("/:id/requests/:profileId", adminOnly, run(async (request) => { await service.clearRequests(request.params.id, request.params.profileId); return { cleared: true }; }));

  // Un membre demande un plugin qui ne lui est pas ouvert : les admins sont prévenus.
  router.post("/:id/request", run(async (request) => service.request(request.params.id, { ...caller(request), name: request.profile?.name }, request.body?.message)));

  router.post("/:id/actions/:action", run(async (request) => ({ result: await service.invoke(request.params.id, "action", request.params.action, { payload: request.body?.payload ?? null }, caller(request)) })));
  router.get("/:id/views/:view", run(async (request) => service.invoke(request.params.id, "view", request.params.view, { payload: request.query }, caller(request))));
  router.get("/:id/widgets/:widget", run(async (request) => service.invoke(request.params.id, "widget", request.params.widget, { payload: request.query }, caller(request))));
  // Collections hors ligne déclarées (contributes.offline.collections) : lecture complète et envoi d'opérations.
  router.get("/:id/offline/:collection", run(async (request) => service.invoke(request.params.id, "offline", request.params.collection, { mode: "pull", query: request.query }, caller(request))));
  router.post("/:id/offline/:collection", run(async (request) => service.invoke(request.params.id, "offline", request.params.collection, { mode: "push", ops: Array.isArray(request.body?.ops) ? request.body.ops : [] }, caller(request))));
  router.get("/:id/frame/:view", run(async (request) => service.frameToken(request.params.id, request.params.view, caller(request))));

  // Routes HTTP propres au plugin : /api/plugins/<id>/routes/<chemin>, toujours au nom du compte connecté.
  router.all(/^\/([a-z0-9][a-z0-9-]*)\/routes(\/.*)?$/, async (request, response) => {
    const id = request.params[0];
    try {
      const reply = await service.invoke(id, "route", null, { method: request.method, path: request.params[1] || "/", query: request.query, body: request.body ?? null }, caller(request));
      response.status(Number.isInteger(reply?.status) && reply.status >= 200 && reply.status < 600 ? reply.status : 200).json(reply?.body ?? null);
    } catch (error) {
      response.status(error.statusCode || 500).json({ error: error.message || "Erreur.", ...(error.code ? { code: error.code } : {}) });
    }
  });
  return router;
}

// Page d'une vue en iframe, servie sans session : le jeton signé dans le chemin désigne plugin, vue et compte, pour une heure.
// CORP cross-origin : la page sandboxée a une origine opaque, « same-origin » bloquerait ses propres scripts ; le jeton protège l'accès.
export function pluginFrameRoute({ service }) {
  const CSP = "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; form-action 'none'; frame-ancestors 'self'; base-uri 'none'";
  return (request, response) => {
    let file;
    try { file = service.frameFile(request.params.token, [].concat(request.params.file || []).join("/")); }
    catch (error) { return response.status(error.statusCode || 404).type("text/plain").send(error.message); }
    response.set({ "Content-Security-Policy": CSP, "X-Frame-Options": "SAMEORIGIN", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "cross-origin" });
    response.sendFile(file, { dotfiles: "deny" }, (error) => { if (error && !response.headersSent) response.status(404).type("text/plain").send("Introuvable."); });
  };
}
