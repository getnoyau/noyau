// SPDX-License-Identifier: AGPL-3.0-only
// Routes des plugins : gestion réservée aux admins ; contributions, catalogue, demandes et appels servent chaque compte, à son nom (U2).
import express from "express";
import { TEXT_FILE_TYPES, withFrameImages } from "../shared/plugin-manifest.js";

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

  // Admins also learn which former modules still wait for their catalogue reinstall (banner « à réinstaller »).
  router.get("/contributions", run(async (request) => ({ ...service.contributions(role(request)), ...(isAdmin(request) ? { reinstall: service.pendingReinstalls() } : {}) })));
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
  router.post("/reinstall", adminOnly, run(async (request) => {
    const results = await service.reinstallPending();
    for (const result of results) await audit(request, "plugin.reinstall", result.id, { ok: result.reinstalled });
    return { results, reinstall: service.pendingReinstalls() };
  }));
  router.delete("/install/:token", adminOnly, run(async (request) => { await service.discard(request.params.token); return { discarded: true }; }));

  router.patch("/:id", adminOnly, run(async (request) => {
    const { enabled, availability, ai } = request.body || {};
    const plugin = await service.update(request.params.id, { enabled, availability, ai });
    await audit(request, "plugin.update", request.params.id, { enabled, availability, ai });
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
  router.get("/:id/assets", run(async (request) => service.assetList(request.params.id, caller(request))));
  router.get(/^\/([a-z0-9][a-z0-9-]*)\/assets\/(.+)$/, async (request, response) => {
    try {
      const asset = await service.asset(request.params[0], request.params[1], caller(request));
      response.set({ "Content-Type": asset.type, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, max-age=86400", "X-Plugin-Version": asset.version });
      response.send(asset.body);
    } catch (error) {
      response.status(error.statusCode || 500).json({ error: error.message || "Erreur." });
    }
  });
  router.get("/:id/frame/:view/document", run(async (request) => service.frameDocument(request.params.id, request.params.view, caller(request))));
  router.get("/:id/frame/:view", run(async (request) => service.frameToken(request.params.id, request.params.view, caller(request))));

  // Paired devices of the caller (permission devices): the token is shown once, at pairing; each one is revocable.
  router.get("/:id/devices", run(async (request) => ({ devices: service.listDevices(request.params.id, caller(request)) })));
  router.post("/:id/devices", run(async (request) => service.addDevice(request.params.id, caller(request), request.body?.label ?? request.body?.name)));
  router.delete("/:id/devices/:device", run(async (request) => service.revokeDevice(request.params.id, caller(request), request.params.device)));

  // Routes HTTP propres au plugin : /api/plugins/<id>/routes/<chemin>, toujours au nom du compte connecté.
  router.all(/^\/([a-z0-9][a-z0-9-]*)\/routes(\/.*)?$/, (request, response) => relayRoute(service, request, response, request.params[0], request.params[1] || "/", caller(request)));
  return router;
}

// A GET route may send the browser back to one of the plugin's own views ({ redirect: { view } }, e.g. after a bank's
// sign-in): Noyau builds the address itself from a declared view id, so a plugin can never redirect elsewhere.
export function redirectTarget(service, id, reply) {
  const view = reply?.redirect?.view;
  if (typeof view !== "string") return null;
  const declared = service.entry(id)?.manifest?.contributes?.views || [];
  if (!declared.some((item) => item.id === view)) return null;
  return `/?view=${encodeURIComponent(`plugin:${id}/${view}`)}`;
}

// One call to a plugin route: JSON, or a size-limited text reply sent as a sandboxed attachment.
async function relayRoute(service, request, response, id, routePath, who) {
  try {
    const reply = await service.invoke(id, "route", null, { method: request.method, path: routePath, query: request.query, body: request.body ?? null }, who);
    const page = request.method === "GET" ? redirectTarget(service, id, reply) : null;
    if (page) return response.redirect(303, page);
    response.status(Number.isInteger(reply?.status) && reply.status >= 200 && reply.status < 600 ? reply.status : 200);
    const text = textReply(reply);
    if (!text) return response.json(reply?.body ?? null);
    response.set({ "Content-Type": `${text.type}; charset=utf-8`, "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store", ...(text.filename ? { "Content-Disposition": `attachment; filename="${text.filename}"` } : {}) });
    response.send(text.body);
  } catch (error) {
    response.status(error.statusCode || 500).json({ error: error.message || "Erreur.", ...(error.code ? { code: error.code } : {}) });
  }
}

// Former module paths (/api/calendar/…) answered by the catalogue plugin that replaced the module, same replies.
// TODO remove after store review 0.285.
export function legacyPluginRoutes({ service, isAdmin }) {
  return (request, response, next) => {
    // Mounted under /api: request.path has lost that prefix, the former paths keep it.
    const target = service.legacyRoute(`${request.baseUrl || ""}${request.path}`);
    if (!target) return next();
    return relayRoute(service, request, response, target.id, target.path, { profileId: request.profile?.id, admin: isAdmin(request) });
  };
}

// Return from a third-party site (bank, OAuth), mounted before the session check: the SameSite=Strict session cookie
// does not come with that cross-site navigation. This page only sends the browser on, same-site, to the plugin route
// it declared in contributes.returns, which then runs as the signed-in account (or meets the session check).
// Former module paths (/api/finance/banking/callback) lead to the same route of the plugin that replaced the module.
const RETURN_PAGE = (target) => `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${target}"><title>Noyau</title></head><body style="font-family:system-ui;background:#111;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><p><a style="color:#b8f36b" href="${target}">Retour à Noyau</a></p></body></html>`;
// Only the query goes on (the fragment never reaches the server), at most 4 KB, with a per-address rate limit.
export const RETURN_QUERY_MAX = 4096;
export function pluginReturnRoutes({ service, limit = 30, windowMs = 60_000, now = () => Date.now() }) {
  const hits = new Map();
  return (request, response, next) => {
    if (request.method !== "GET") return next();
    const own = /^\/api\/plugins\/([a-z0-9][a-z0-9-]*)\/return(\/[^?]*)$/.exec(request.path);
    const legacy = own ? null : service.legacyRoute(request.path);
    const route = own ? service.returnRoute(own[1], own[2]) : legacy ? service.returnRoute(legacy.id, legacy.path) : null;
    if (!route) return own ? response.status(404).json({ error: "Route de retour inconnue." }) : next();
    const address = request.ip || request.socket?.remoteAddress || "unknown";
    const time = now();
    let bucket = hits.get(address);
    if (!bucket || time - bucket.start > windowMs) { bucket = { start: time, count: 0 }; hits.set(address, bucket); }
    if (hits.size > 2000) hits.delete(hits.keys().next().value);
    if (++bucket.count > limit) return response.status(429).set("Retry-After", String(Math.ceil(windowMs / 1000))).json({ error: "Trop de retours. Réessayez dans une minute." });
    const raw = request.originalUrl.includes("?") ? request.originalUrl.slice(request.originalUrl.indexOf("?") + 1) : "";
    if (raw.length > RETURN_QUERY_MAX) return response.status(414).json({ error: "Adresse de retour trop longue." });
    const query = new URLSearchParams(raw).toString();
    const target = `${route}${query ? `?${query}` : ""}`.replace(/&/g, "&amp;");
    response.set({ "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Referrer-Policy": "no-referrer" }).type("html").send(RETURN_PAGE(target));
  };
}

// Sessionless surface for paired devices, mounted at /api/plugins/:id/device before the session check.
// Only the routes the plugin opened to devices answer, as the device's account. With pluginId set it serves one plugin
// at a fixed path (former module surface such as /api/mobile/groceries, same replies; TODO remove after store review 0.285).
export const DEVICE_ORIGINS = ["capacitor://localhost", "https://localhost", "http://localhost"];
export function pluginDeviceRoutes({ service, pluginId = null, limit = 120, windowMs = 60_000, now = () => Date.now() }) {
  const hits = new Map();
  return async (request, response, next) => {
    const id = pluginId || request.params?.id;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(String(id || ""))) return next();
    const routePath = request.path || "/";
    const address = request.ip || request.socket?.remoteAddress || "unknown";
    const time = now();
    let bucket = hits.get(address);
    if (!bucket || time - bucket.start > windowMs) { bucket = { start: time, count: 0 }; hits.set(address, bucket); }
    if (hits.size > 2000) hits.delete(hits.keys().next().value);
    if (++bucket.count > limit) return response.status(429).set("Retry-After", String(Math.ceil(windowMs / 1000))).json({ error: "Trop de synchronisations. Réessayez dans une minute." });
    const origin = request.get("origin");
    if (origin && !DEVICE_ORIGINS.includes(origin) && origin !== `https://${request.get("host")}`) return response.status(403).json({ error: "Origine mobile refusée." });
    if (origin) { response.set("Access-Control-Allow-Origin", origin); response.vary("Origin"); response.set("Access-Control-Allow-Headers", "authorization, content-type"); response.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS"); }
    response.set("Cache-Control", "no-store");
    if (request.method === "OPTIONS") return response.sendStatus(204);
    const token = String(request.get("authorization") || "").replace(/^Bearer /, "");
    try {
      const reply = await service.deviceRoute(id, token, { method: request.method, path: routePath, query: request.query, body: request.body ?? null });
      response.status(Number.isInteger(reply?.status) && reply.status >= 200 && reply.status < 600 ? reply.status : 200).json(reply?.body ?? null);
    } catch (error) {
      if (pluginId && error.code === "device-unknown") return response.status(401).json({ error: error.message });
      response.status(error.statusCode || 500).json({ error: error.message || "Erreur.", ...(error.code ? { code: error.code } : {}) });
    }
  };
}

// A route may answer plain text (calendar feed, CSV export): { status, body: "…", headers: { "content-type": "text/calendar" }, filename }.
export const TEXT_REPLY_TYPES = TEXT_FILE_TYPES;
export const TEXT_REPLY_MAX = 2 * 1024 * 1024;
export function textReply(reply) {
  if (typeof reply?.body !== "string") return null;
  const type = String(reply.headers?.["content-type"] || reply.headers?.["Content-Type"] || "").split(";")[0].trim().toLowerCase();
  if (!TEXT_REPLY_TYPES.includes(type)) return null;
  if (Buffer.byteLength(reply.body) > TEXT_REPLY_MAX) throw Object.assign(new Error("Réponse du plugin trop grande (2 Mo au plus)."), { statusCode: 502 });
  const filename = String(reply.filename || "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 80);
  return { type, body: reply.body, filename };
}

// Page d'une vue en iframe, servie sans session : le jeton signé dans le chemin désigne plugin, vue et compte, pour une heure.
// CORP cross-origin : la page sandboxée a une origine opaque, « same-origin » bloquerait ses propres scripts ; le jeton protège l'accès.
export function pluginFrameRoute({ service }) {
  const CSP = "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; form-action 'none'; frame-ancestors 'self'; base-uri 'none'";
  return (request, response) => {
    let file, permissions;
    try { ({ file, permissions } = service.frameTarget(request.params.token, [].concat(request.params.file || []).join("/"))); }
    catch (error) { return response.status(error.statusCode || 404).type("text/plain").send(error.message); }
    response.set({ "Content-Security-Policy": withFrameImages(CSP, permissions), "X-Frame-Options": "SAMEORIGIN", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "cross-origin" });
    response.sendFile(file, { dotfiles: "deny" }, (error) => { if (error && !response.headersSent) response.status(404).type("text/plain").send("Introuvable."); });
  };
}
