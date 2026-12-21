// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { keepsStoredKey } from "../../packages/shared/stored-key.js";
import { oauthCallbackHtml } from "./http/oauth-callback-page.js";

function mcpCallbackHtml({ ok, serverId = "", message = "" }) {
  return oauthCallbackHtml({
    type: "noyau:mcp-oauth-done", ok, payload: { serverId, message },
    title: ok ? "MCP OAuth connected" : "MCP OAuth failed",
    detail: ok ? "Authorization saved in Noyau. You can close this window." : String(message || "Authorization failed."),
  });
}

/**
 * The authorization server sends the browser back here from another site, without the SameSite=Strict session cookie:
 * mounted before the session check, the single-use 256-bit state is the proof. `oauth()` returns the manager.
 */
export function mcpOAuthCallback({ oauth }) {
  return async (request, response) => {
    response.set("Cache-Control", "no-store");
    const { state, code, error } = request.query || {};
    try {
      // The text of the remote error is shown only for a sign-in Noyau started.
      if (error) throw new Error(oauth().abandon(state) ? String(request.query.error_description || error).slice(0, 200) : "OAuth state expired or invalid. Restart sign-in from Settings.");
      const done = await oauth().completeAuthorization({ state, code });
      response.status(200).type("html").send(mcpCallbackHtml({ ok: true, serverId: done.serverId }));
    } catch (failure) {
      response.status(400).type("html").send(mcpCallbackHtml({ ok: false, message: failure.message }));
    }
  };
}

export function mcpServersRoutes({ store, oauth = null, isPrimary }) {
  const router = express.Router();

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
    try {
      const before = store.list().find((item) => item.id === request.params.id)?.url;
      const server = await store.update(request.params.id, request.body || {});
      if (oauth && !keepsStoredKey(before, server.url)) await oauth.disconnect(server.id);
      response.json({ server: enrich(server) });
    } catch (error) { next(error); }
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
