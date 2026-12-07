// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { oauthCallbackHtml } from "./http/oauth-callback-page.js";

function mcpCallbackHtml({ ok, serverId = "", message = "" }) {
  return oauthCallbackHtml({
    type: "noyau:mcp-oauth-done", ok, payload: { serverId, message },
    title: ok ? "MCP OAuth connected" : "MCP OAuth failed",
    detail: ok ? "Authorization saved in Noyau. You can close this window." : String(message || "Authorization failed."),
  });
}

export function mcpServersRoutes({ store, oauth = null, isPrimary }) {
  const router = express.Router();

  // Browser OAuth redirect callback: validated by single-use 256-bit state token bound to the pending server.
  router.get("/oauth/callback", async (request, response) => {
    response.set("Cache-Control", "no-store");
    if (!oauth) return response.status(503).type("html").send(mcpCallbackHtml({ ok: false, message: "MCP OAuth gateway not configured." }));
    const err = request.query?.error ? String(request.query.error_description || request.query.error) : "";
    if (err) return response.status(400).type("html").send(mcpCallbackHtml({ ok: false, message: err }));
    try {
      const done = await oauth.completeAuthorization({ state: request.query?.state, code: request.query?.code });
      return response.status(200).type("html").send(mcpCallbackHtml({ ok: true, serverId: done.serverId }));
    } catch (error) {
      return response.status(400).type("html").send(mcpCallbackHtml({ ok: false, message: error.message }));
    }
  });

  router.use((request, response, next) => {
    if (!isPrimary(request)) return response.status(403).json({ error: "Administrators only." });
    next();
  });

  const enrich = (server) => {
    if (!oauth || !server) return server;
    const status = oauth.status(server.id);
    return { ...server, oauthConnected: status.connected, oauthExpiresAt: status.expiresAt };
  };

  router.get("/", (_request, response) => {
    response.set("Cache-Control", "no-store").json({ servers: store.list().map(enrich) });
  });

  router.post("/", async (request, response, next) => {
    try { response.status(201).json({ server: enrich(await store.add(request.body || {})) }); } catch (error) { next(error); }
  });

  router.patch("/:id", async (request, response, next) => {
    try { response.json({ server: enrich(await store.update(request.params.id, request.body || {})) }); } catch (error) { next(error); }
  });

  router.delete("/:id", async (request, response, next) => {
    try {
      await store.remove(request.params.id);
      if (oauth) await oauth.disconnect(request.params.id).catch(() => {});
      response.json({ ok: true });
    } catch (error) { next(error); }
  });

  router.post("/import", async (_request, response, next) => {
    try {
      const res = await store.importFromAgents();
      response.json({ ...res, servers: (res.servers || []).map(enrich) });
    } catch (error) { next(error); }
  });

  router.post("/:id/oauth/start", async (request, response, next) => {
    try {
      if (!oauth) return response.status(503).json({ error: "MCP OAuth gateway not configured." });
      const server = store.list().find((item) => item.id === request.params.id);
      if (!server || server.transport !== "http" || !server.url) {
        return response.status(400).json({ error: "OAuth sign-in is only available for HTTP MCP servers with an endpoint URL." });
      }
      const proto = request.secure || request.get("x-forwarded-proto") === "https" ? "https" : "http";
      const origin = `${proto}://${request.get("host")}`;
      const started = await oauth.startAuthorization({
        serverId: server.id,
        serverUrl: server.url,
        origin,
        clientId: request.body?.clientId || "",
      });
      response.json(started);
    } catch (error) { next(error); }
  });

  router.delete("/:id/oauth", async (request, response, next) => {
    try {
      if (oauth) await oauth.disconnect(request.params.id);
      response.json({ ok: true });
    } catch (error) { next(error); }
  });

  return router;
}
