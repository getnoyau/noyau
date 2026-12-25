// SPDX-License-Identifier: AGPL-3.0-only
// HTTP routes for plugins: admin management, per-account invocation (U2), OAuth return bounce, paired devices, sandboxed frames.
import path from "node:path";
import express from "express";
import { TEXT_FILE_TYPES, withFrameImages } from "../../../packages/shared/plugin-manifest.js";

const RETURN_QUERY_MAX_BYTES = 4096;
const DEVICE_ORIGINS = ["capacitor://localhost", "https://localhost", "http://localhost"];
const FRAME_CSP = "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-ancestors 'self'; base-uri 'none'";
const RATE_LIMIT_MAX_BUCKETS = 2000;
export const TEXT_REPLY_MAX = 2 * 1024 * 1024;

function sendError(response, error) {
  response.status(error.statusCode || 500).json({ error: error.message || "Error.", ...(error.code ? { code: error.code } : {}) });
}

// Per-IP sliding window limiter shared by return bounce and paired-device endpoints.
function createRateLimiter({ limit, windowMs, now, message }) {
  const hits = new Map();
  return (request, response) => {
    const address = request.ip || request.socket?.remoteAddress || "unknown";
    const time = now();
    let bucket = hits.get(address);
    if (!bucket || time - bucket.start > windowMs) {
      bucket = { start: time, count: 0 };
      if (!hits.has(address) && hits.size >= RATE_LIMIT_MAX_BUCKETS) {
        for (const [key, item] of hits) {
          if (time - item.start > windowMs) hits.delete(key);
        }
        if (hits.size >= RATE_LIMIT_MAX_BUCKETS) hits.delete(hits.keys().next().value);
      }
      hits.set(address, bucket);
    }
    if (++bucket.count > limit) {
      response.status(429).set("Retry-After", String(Math.ceil(windowMs / 1000))).json({ error: message });
      return false;
    }
    return true;
  };
}

export function pluginRoutes({ service, isAdmin, audit = async () => {} }) {
  const router = express.Router();
  const role = (request) => ({ admin: isAdmin(request) });
  const caller = (request) => ({ profileId: request.profile?.id, admin: isAdmin(request), interactive: Boolean(request.profile?.id && !request.apiTokenId && !request.agentSessionId) });
  const adminOnly = (request, response, next) => (
    isAdmin(request) ? next() : response.status(403).json({ error: "Only an administrator can manage plugins." })
  );
  const run = (handler) => async (request, response) => {
    try { response.json(await handler(request)); } catch (error) { sendError(response, error); }
  };

  // Admins also receive former modules queued for catalogue reinstall ("to reinstall" banner).
  router.get("/contributions", run(async (request) => ({
    ...service.contributions(role(request)),
    ...(isAdmin(request) ? { reinstall: service.pendingReinstalls() } : {}),
  })));
  router.get("/catalog", run(async (request) => service.catalog(role(request), request.profile?.id)));
  router.get("/", adminOnly, run(async () => service.list()));
  router.get("/registry", adminOnly, run(async () => service.registryCatalog()));

  // Two-step third-party install: stage and preview (nothing executed yet), then confirm accepted permissions.
  router.post("/install/preview", adminOnly, run(async (request) => {
    const { kind, path, url, ref, data, name, id, version } = request.body || {};
    const source = kind === "archive"
      ? { kind, name, data: Buffer.from(String(data || ""), "base64") }
      : kind === "git" ? { kind, url, ref }
      : kind === "registry" ? { kind, id, version }
      : { kind, path };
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
  router.delete("/install/:token", adminOnly, run(async (request) => {
    await service.discard(request.params.token);
    return { discarded: true };
  }));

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
  router.delete("/:id/requests/:profileId", adminOnly, run(async (request) => {
    await service.clearRequests(request.params.id, request.params.profileId);
    return { cleared: true };
  }));

  // Member request for an admin-only plugin; notifies admins.
  router.post("/:id/request", run(async (request) => (
    service.request(request.params.id, { ...caller(request), name: request.profile?.name }, request.body?.message)
  )));

  router.post("/:id/actions/:action", run(async (request) => ({
    result: await service.invoke(request.params.id, "action", request.params.action, { payload: request.body?.payload ?? null }, caller(request)),
  })));
  router.get("/:id/views/:view", run(async (request) => service.invoke(request.params.id, "view", request.params.view, { payload: request.query }, caller(request))));
  router.get("/:id/widgets/:widget", run(async (request) => service.invoke(request.params.id, "widget", request.params.widget, { payload: request.query }, caller(request))));
  router.get("/:id/offline/:collection", run(async (request) => service.invoke(request.params.id, "offline", request.params.collection, { mode: "pull", query: request.query }, caller(request))));
  router.post("/:id/offline/:collection", run(async (request) => service.invoke(request.params.id, "offline", request.params.collection, { mode: "push", ops: Array.isArray(request.body?.ops) ? request.body.ops : [] }, caller(request))));

  router.get("/:id/assets", run(async (request) => service.assetList(request.params.id, caller(request))));
  router.get(/^\/([a-z0-9][a-z0-9-]*)\/assets\/(.+)$/, async (request, response) => {
    try {
      const asset = await service.asset(request.params[0], request.params[1], caller(request));
      response.set({
        "Content-Type": asset.type,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, max-age=86400",
        "X-Plugin-Version": asset.version,
      });
      response.send(asset.body);
    } catch (error) {
      sendError(response, error);
    }
  });
  router.get("/:id/frame/:view/document", run(async (request) => service.frameDocument(request.params.id, request.params.view, caller(request))));
  router.get("/:id/frame/:view", run(async (request) => service.frameToken(request.params.id, request.params.view, caller(request))));

  // Raw bytes, straight to disk. A refused file is read to its end, so the browser gets the answer instead of a cut connection.
  router.post("/:id/files", async (request, response) => {
    try {
      if (!request.is("application/octet-stream")) throw Object.assign(new Error("Send the bytes of the file."), { statusCode: 415 });
      const length = Number(request.get("content-length"));
      const file = await service.receiveFile(request.params.id, request, { name: request.query.name, length: Number.isFinite(length) && length > 0 ? length : null }, caller(request));
      response.json({ file });
    } catch (error) {
      request.resume();
      sendError(response, error);
    }
  });
  router.get("/:id/devices", run(async (request) => ({ devices: service.listDevices(request.params.id, caller(request)) })));
  router.post("/:id/devices", run(async (request) => service.addDevice(request.params.id, caller(request), request.body?.label ?? request.body?.name)));
  router.delete("/:id/devices/:device", run(async (request) => service.revokeDevice(request.params.id, caller(request), request.params.device)));

  router.all(/^\/([a-z0-9][a-z0-9-]*)\/routes(\/.*)?$/, (request, response) => (
    relayRoute(service, request, response, request.params[0], request.params[1] || "/", caller(request))
  ));
  return router;
}

// Noyau builds the target URL from a declared view id so a plugin route can never redirect externally.
export function redirectTarget(service, id, reply) {
  const view = reply?.redirect?.view;
  if (typeof view !== "string") return null;
  const declared = service.entry(id)?.manifest?.contributes?.views || [];
  if (!declared.some((item) => item.id === view)) return null;
  return `/?view=${encodeURIComponent(`plugin:${id}/${view}`)}`;
}

async function relayRoute(service, request, response, id, routePath, who) {
  try {
    const reply = await service.invoke(id, "route", null, { method: request.method, path: routePath, query: request.query, body: request.body ?? null }, who);
    const page = request.method === "GET" ? redirectTarget(service, id, reply) : null;
    if (page) return response.redirect(303, page);
    response.status(Number.isInteger(reply?.status) && reply.status >= 200 && reply.status < 600 ? reply.status : 200);
    const text = textReply(reply);
    if (!text) return response.json(reply?.body ?? null);
    response.set({
      "Content-Type": `${text.type}; charset=utf-8`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, no-store",
      ...(text.filename ? { "Content-Disposition": `attachment; filename="${text.filename}"` } : {}),
    });
    response.send(text.body);
  } catch (error) {
    sendError(response, error);
  }
}

// Relays former module paths (/api/calendar/…) to the catalogue plugin that replaced the module.
// TODO remove after store review 0.285.
export function legacyPluginRoutes({ service, isAdmin }) {
  return (request, response, next) => {
    const target = service.legacyRoute(`${request.baseUrl || ""}${request.path}`);
    if (!target) return next();
    return relayRoute(service, request, response, target.id, target.path, { profileId: request.profile?.id, admin: isAdmin(request) });
  };
}

// Cross-site return bounce (bank/OAuth): SameSite=Strict omits the session cookie on external redirect,
// so this sessionless page bounces same-site to the declared plugin route with query params only (<= 4 KB).
const RETURN_PAGE = (target) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${target}"><title>Noyau</title></head><body style="font-family:system-ui;background:#111;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><p><a style="color:#b8f36b" href="${target}">Back to Noyau</a></p></body></html>`;

export function pluginReturnRoutes({ service, limit = 30, windowMs = 60_000, now = () => Date.now() }) {
  const allow = createRateLimiter({ limit, windowMs, now, message: "Too many callbacks. Try again in a minute." });
  return (request, response, next) => {
    if (request.method !== "GET") return next();
    const own = /^\/api\/plugins\/([a-z0-9][a-z0-9-]*)\/return(\/[^?]*)$/.exec(request.path);
    const legacy = own ? null : service.legacyRoute(request.path);
    const route = own ? service.returnRoute(own[1], own[2]) : legacy ? service.returnRoute(legacy.id, legacy.path) : null;
    if (!route) return own ? response.status(404).json({ error: "Unknown callback route." }) : next();
    if (!allow(request, response)) return;
    const raw = request.originalUrl.includes("?") ? request.originalUrl.slice(request.originalUrl.indexOf("?") + 1) : "";
    if (raw.length > RETURN_QUERY_MAX_BYTES) return response.status(414).json({ error: "Adresse de retour trop longue." });
    const query = new URLSearchParams(raw).toString();
    const target = `${route}${query ? `?${query}` : ""}`.replace(/&/g, "&amp;");
    response.set({ "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Referrer-Policy": "no-referrer" }).type("html").send(RETURN_PAGE(target));
  };
}

// Sessionless surface for paired devices (/api/plugins/:id/device); fixed pluginId serves legacy /api/mobile/groceries.
export function pluginDeviceRoutes({ service, pluginId = null, limit = 120, windowMs = 60_000, now = () => Date.now() }) {
  const allow = createRateLimiter({ limit, windowMs, now, message: "Too many sync requests. Try again in a minute." });
  return async (request, response, next) => {
    const id = pluginId || request.params?.id;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(String(id || ""))) return next();
    if (!allow(request, response)) return;
    const origin = request.get("origin");
    if (origin && !DEVICE_ORIGINS.includes(origin) && origin !== `https://${request.get("host")}`) {
      return response.status(403).json({ error: "Mobile origin refused." });
    }
    if (origin) {
      response.set("Access-Control-Allow-Origin", origin);
      response.vary("Origin");
      response.set("Access-Control-Allow-Headers", "authorization, content-type");
      response.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    }
    response.set("Cache-Control", "no-store");
    if (request.method === "OPTIONS") return response.sendStatus(204);
    const token = String(request.get("authorization") || "").replace(/^Bearer /, "");
    try {
      const reply = await service.deviceRoute(id, token, { method: request.method, path: request.path || "/", query: request.query, body: request.body ?? null });
      response.status(Number.isInteger(reply?.status) && reply.status >= 200 && reply.status < 600 ? reply.status : 200).json(reply?.body ?? null);
    } catch (error) {
      if (pluginId && error.code === "device-unknown") return response.status(401).json({ error: error.message });
      sendError(response, error);
    }
  };
}

export function textReply(reply) {
  if (typeof reply?.body !== "string") return null;
  const type = String(reply.headers?.["content-type"] || reply.headers?.["Content-Type"] || "").split(";")[0].trim().toLowerCase();
  if (!TEXT_FILE_TYPES.includes(type)) return null;
  if (Buffer.byteLength(reply.body) > TEXT_REPLY_MAX) throw Object.assign(new Error("Plugin response too large (at most 2 MB)."), { statusCode: 502 });
  const filename = String(reply.filename || "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 80);
  return { type, body: reply.body, filename };
}

// Sandboxed iframe asset route: CORP cross-origin is required because the opaque sandboxed origin lacks same-origin.
export function pluginFrameRoute({ service }) {
  return (request, response) => {
    let file, base, permissions;
    try { ({ file, base, permissions } = service.frameTarget(request.params.token, [].concat(request.params.file || []).join("/"))); }
    catch (error) { return response.status(error.statusCode || 404).type("text/plain").send(error.message); }
    response.set({
      "Content-Security-Policy": withFrameImages(FRAME_CSP, permissions),
      "X-Frame-Options": "SAMEORIGIN",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "cross-origin",
    });
    // `root` keeps the dotfile rule to the plugin's own files: plugins are installed under .data, which starts with a dot itself.
    response.sendFile(path.relative(base, file), { root: base, dotfiles: "deny" }, (error) => {
      if (error && !response.headersSent) response.status(404).type("text/plain").send("Not found.");
    });
  };
}
