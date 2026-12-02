// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/notes. Un jeton d'API (agent, MCP) ne voit que les carnets de projet du profil ; les routes
// de carnet, de partage et de corbeille restent réservées à l'interface.
export function notesRoutes({ notes, onShared = null, rewrite = null }) {
  const router = express.Router();
  const ctx = (request) => ({ agentOnly: Boolean(request.apiTokenId || request.agentSessionId), via: request.apiTokenId ? `Agent · ${request.apiTokenName || "API"}` : null });
  const handle = (work) => async (request, response, next) => {
    try {
      response.set("Cache-Control", "no-store").json(await work(request, response));
    } catch (error) {
      if (!error.statusCode) return next(error);
      response.status(error.statusCode).json({ error: error.message, ...(error.current ? { current: error.current } : {}) });
    }
  };
  const uiOnly = (request) => {
    if (request.apiTokenId || request.agentSessionId) throw Object.assign(new Error("Réservé à l'interface de Noyau."), { statusCode: 403 });
  };
  // Partage modifié : l'appelant annonce les accès nouveaux (avant / après, données brutes du propriétaire).
  const shared = (kind, store, id, before, label) => {
    const raw = store.get(id);
    if (onShared && before !== undefined && raw) onShared({ kind, key: id, label, ownerId: raw.ownerId, before, after: raw.sharing });
  };
  const flag = (value) => value === "1" || value === "true";

  router.get("/", handle(async (request) => {
    if (!(request.apiTokenId || request.agentSessionId)) await notes.ensurePersonal(request.profile.id);
    const { q, notebook, project, tag, folder, link, limit } = request.query;
    const text = (value) => (typeof value === "string" ? value.slice(0, 500) : undefined);
    const result = notes.list(request.profile.id, { q: text(q), notebook: text(notebook), project: text(project), tag: text(tag), folder: text(folder), link: text(link), limit, pinned: flag(request.query.pinned), trash: !request.apiTokenId && !request.agentSessionId && flag(request.query.trash) }, ctx(request));
    return { ...result, profileId: request.profile.id, notebooks: notes.listNotebooks(request.profile.id, ctx(request)) };
  }));
  router.get("/notebooks", handle((request) => ({ notebooks: notes.listNotebooks(request.profile.id, ctx(request)) })));
  router.post("/notebooks", handle(async (request, response) => { uiOnly(request); response.status(201); return { notebook: await notes.createNotebook(request.profile.id, request.body || {}) }; }));
  router.patch("/notebooks/:id", handle(async (request) => {
    uiOnly(request);
    const before = request.body?.sharing !== undefined ? notes.notebooks.get(request.params.id)?.sharing || null : undefined;
    const notebook = await notes.updateNotebook(request.profile.id, request.params.id, request.body || {});
    shared("notebook", notes.notebooks, request.params.id, before, notebook.name);
    return { notebook };
  }));
  router.delete("/notebooks/:id", handle(async (request) => { uiOnly(request); return notes.removeNotebook(request.profile.id, request.params.id); }));

  // Avant /:id : copie complète pour lire et écrire sans réseau (interface seulement).
  router.get("/offline", handle(async (request) => {
    uiOnly(request);
    await notes.ensurePersonal(request.profile.id);
    return { ...notes.offlineBundle(request.profile.id, { since: request.query.since }, ctx(request)), profileId: request.profile.id };
  }));
  router.get("/:id", handle((request) => ({ note: notes.get(request.profile.id, request.params.id, ctx(request)) })));
  router.post("/", handle(async (request, response) => {
    const body = request.body || {};
    if (request.apiTokenId || request.agentSessionId) delete body.sharing;
    response.status(201);
    return { note: await notes.create(request.profile.id, body, ctx(request)) };
  }));
  router.patch("/:id", handle(async (request) => {
    const body = { ...(request.body || {}) };
    if (request.apiTokenId || request.agentSessionId) { delete body.sharing; delete body.pinned; }
    const before = body.sharing !== undefined ? notes.notes.get(request.params.id)?.sharing || null : undefined;
    const note = await notes.update(request.profile.id, request.params.id, body, ctx(request));
    shared("note", notes.notes, request.params.id, before, note.title);
    return { note };
  }));
  router.delete("/:id", handle(async (request) => {
    if (flag(request.query.purge)) { uiOnly(request); return notes.purge(request.profile.id, request.params.id); }
    return notes.trash(request.profile.id, request.params.id, ctx(request));
  }));
  // Rewrites the caller's current draft; nothing is saved here, the editor applies and saves it like a keystroke.
  router.post("/:id/ai", handle(async (request) => {
    uiOnly(request);
    const note = notes.get(request.profile.id, request.params.id, ctx(request));
    if (note.access === "read" || note.trashedAt) throw Object.assign(new Error("Lecture seule."), { statusCode: 403 });
    if (!rewrite) throw Object.assign(new Error("L'IA ne répond pas. Réessayez dans un instant."), { statusCode: 503 });
    const body = request.body || {};
    return rewrite({ prompt: body.prompt, title: typeof body.title === "string" ? body.title : note.title, body: typeof body.body === "string" ? body.body : note.body });
  }));
  router.post("/:id/restore", handle(async (request) => { uiOnly(request); return { note: await notes.restore(request.profile.id, request.params.id) }; }));
  return router;
}
