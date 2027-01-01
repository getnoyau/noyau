// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { ApiTokenService, apiTokenAllows } from "./api-tokens.js";
import { ExtensionPairing, registerChromeExtensionPublicRoutes, registerChromeExtensionRoutes } from "./chrome-extension.js";
import { createLoginThrottle } from "./security.js";
import { closeServer, onTeardown, removeTempDir } from "./test-support/teardown.js";

const profiles = { get: (id) => (["alex", "sam"].includes(id) ? { id } : null) };

async function setup(t, { now = () => Date.now() } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-chrome-ext-"));
  const apiTokens = new ApiTokenService({ file: path.join(dir, "api-tokens.json"), profiles, now });
  // authenticate() records last use in the background: let that write land before removing the folder.
  onTeardown(t, async () => { await apiTokens.queue; await removeTempDir(dir); });
  await apiTokens.load();
  const events = [];
  const pairing = new ExtensionPairing({ apiTokens, now, audit: (action) => events.push(action) });
  return { dir, apiTokens, pairing, events };
}

test("a pairing code is single use and yields a token limited to the extension scope", async (t) => {
  const { apiTokens, pairing, events } = await setup(t);
  const { code } = pairing.issue("alex");
  assert.match(code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  const token = await pairing.redeem(code.toLowerCase().replace("-", " "), { name: "Work laptop" });
  assert.equal(token.scope, "extension");
  assert.equal(token.name, "Chrome · Work laptop");
  assert.deepEqual(apiTokens.authenticate(token.token), { tokenId: token.id, profileId: "alex", name: "Chrome · Work laptop", scope: "extension" });
  await assert.rejects(pairing.redeem(code), { statusCode: 401, code: "invalid-code" });
  assert.deepEqual(events, ["chrome-extension.code", "chrome-extension.paired"]);
});

test("the extension scope reaches the side panel's routes and nothing else", () => {
  const allowed = [
    ["GET", "/api/sessions"], ["GET", "/api/inbox"], ["GET", "/api/projects"], ["GET", "/api/engines"],
    ["GET", "/api/sessions/abc/conversation?limit=40"], ["GET", "/api/sessions/abc/prompt"],
    ["POST", "/api/sessions"], ["POST", "/api/sessions/abc/message"], ["POST", "/api/sessions/abc/prompt-answer"], ["POST", "/api/sessions/abc/interrupt"],
    ["GET", "/api/extension/me"], ["DELETE", "/api/extension/me"], ["POST", "/api/extension/attachments"],
  ];
  for (const [method, url] of allowed) assert.equal(apiTokenAllows({ method, url, scope: "extension" }), true, `${method} ${url}`);
  const refused = [
    ["GET", "/api/auth/api-tokens"], ["POST", "/api/extension/pairing-codes"], ["GET", "/api/extension/tokens"],
    ["DELETE", "/api/sessions/abc"], ["PATCH", "/api/sessions/abc"], ["POST", "/api/sessions/abc/archive"],
    ["POST", "/api/mcp"], ["GET", "/api/notes"], ["POST", "/api/system/power/sleep"], ["GET", "/api/sessions/abc/../../vault"],
  ];
  for (const [method, url] of refused) assert.equal(apiTokenAllows({ method, url, scope: "extension" }), false, `${method} ${url}`);
  // And the generic scopes do not gain the pairing management routes.
  assert.equal(apiTokenAllows({ method: "POST", url: "/api/extension/pairing-codes", scope: "full" }), false);
});

async function serve(t, { apiTokens, pairing, dir, notified = [], profileId = "alex", seesRequestCodes }) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  registerChromeExtensionPublicRoutes(app, { pairing, throttle: createLoginThrottle({ limit: 3 }), requestThrottle: createLoginThrottle({ limit: 3 }), address: () => "203.0.113.5", notifyRequest: (view) => notified.push(view) });
  // Stand-in for the server's /api gate: a cookie header means a signed-in session, a bearer an API token.
  app.use("/api", (request, response, next) => {
    const bearer = String(request.headers.authorization || "").replace(/^Bearer /, "");
    const token = bearer && apiTokens.authenticate(bearer);
    if (token) {
      if (!apiTokenAllows({ method: request.method, url: request.originalUrl, scope: token.scope })) return response.status(403).json({ error: "denied" });
      Object.assign(request, { profile: { id: token.profileId, name: "Alex" }, apiTokenId: token.tokenId, apiTokenName: token.name, apiTokenScope: token.scope });
      return next();
    }
    if (request.headers.cookie) { request.profile = { id: profileId, name: "Alex" }; return next(); }
    response.status(401).json({ error: "Unauthorized." });
  });
  const sessions = { s1: { profileId: "alex" }, s2: { profileId: "sam" } };
  registerChromeExtensionRoutes(app, {
    pairing, apiTokens, seesRequestCodes, appVersion: "9.9.9", store: { get: (id) => sessions[id] },
    profileUploadDir: (id) => path.join(dir, "uploads", id),
    sessionWritable: (profileId, id) => sessions[id]?.profileId === profileId,
  });
  app.post("/api/sessions", (request, response) => response.json({ body: request.body }));
  app.use((error, request, response, next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0);
  onTeardown(t, () => closeServer(server));
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return async (method, url, { body, token, cookie } = {}) => {
    const response = await fetch(base + url, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cookie ? { cookie: "noyau_session=x" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json().catch(() => null) };
  };
}

test("an account that does not see the codes approves only the browser whose code it types", async (t) => {
  const context = await setup(t);
  const call = await serve(t, { ...context, profileId: "sam", seesRequestCodes: (request) => request.profile.id === "alex" });
  const asked = await call("POST", "/api/extension/pair-request", { body: { name: "Chrome" } });
  const listed = await call("GET", "/api/extension/pair-requests", { cookie: true });
  const [pending] = listed.body.requests;
  assert.equal(JSON.stringify(listed.body).includes(asked.body.code), false, "the code stays on the screen that asked");
  const approve = (body) => call("POST", `/api/extension/pair-requests/${pending.id}/approve`, { cookie: true, body });
  assert.equal((await approve({})).status, 403);
  assert.equal((await approve({ code: "AAA-AAA" })).status, 403);
  assert.equal((await call("DELETE", `/api/extension/pair-requests/${pending.id}`, { cookie: true })).status, 403);
  assert.equal((await approve({ code: asked.body.code.toLowerCase() })).status, 200);
  assert.equal((await call("POST", "/api/extension/pair-request/status", { body: { requestId: asked.body.requestId } })).body.status, "approved");

  const next = await call("POST", "/api/extension/pair-request", { body: { name: "Chrome" } });
  const [other] = (await call("GET", "/api/extension/pair-requests", { cookie: true })).body.requests;
  const guess = (code) => call("POST", `/api/extension/pair-requests/${other.id}/approve`, { cookie: true, body: { code } });
  for (let attempt = 0; attempt < 5; attempt += 1) assert.equal((await guess("BBB-BBB")).status, 403);
  assert.equal((await guess(next.body.code)).status, 429, "guessing is bounded");
});
