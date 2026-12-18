// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { ApiTokenService, apiTokenAllows } from "./api-tokens.js";
import { ExtensionPairing, PAGE_TEXT_LIMIT, cleanPageUrl, normalizeCode, pageAttachment, registerChromeExtensionPublicRoutes, registerChromeExtensionRoutes } from "./chrome-extension.js";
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

test("codes expire after ten minutes and only three stay live per profile", async (t) => {
  let clock = 1_000_000;
  const { pairing } = await setup(t, { now: () => clock });
  const first = pairing.issue("alex").code;
  clock += 10 * 60_000;
  await assert.rejects(pairing.redeem(first), { code: "invalid-code" });
  const codes = [1, 2, 3, 4].map(() => pairing.issue("alex").code);
  await assert.rejects(pairing.redeem(codes[0]), { code: "invalid-code" });
  assert.ok(await pairing.redeem(codes[3]));
  pairing.cancel("alex");
  await assert.rejects(pairing.redeem(codes[2]), { code: "invalid-code" });
});

test("listing and revoking only touch the profile's extension tokens", async (t) => {
  const { apiTokens, pairing } = await setup(t);
  const mcp = await apiTokens.create("alex", { name: "MCP" });
  const chrome = await pairing.redeem(pairing.issue("alex").code);
  const other = await pairing.redeem(pairing.issue("sam").code);
  assert.deepEqual(pairing.list("alex").map((token) => token.id), [chrome.id]);
  assert.equal(await pairing.revoke("alex", mcp.id), false);
  assert.equal(await pairing.revoke("alex", other.id), false);
  assert.equal(await pairing.revoke("alex", chrome.id), true);
  assert.equal(apiTokens.authenticate(chrome.token), null);
  assert.ok(apiTokens.authenticate(mcp.token));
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

test("page attachments drop credentials and fragments and are cut at 50 KB on a character boundary", () => {
  assert.equal(cleanPageUrl("https://user:secret@example.com/a?b=1#token=x"), "https://example.com/a?b=1");
  assert.equal(cleanPageUrl("javascript:alert(1)"), "");
  assert.equal(cleanPageUrl("chrome://settings"), "");
  assert.throws(() => pageAttachment({ url: "file:///etc/passwd", text: "x" }), { statusCode: 400 });
  const page = pageAttachment({ url: "https://example.com/#x", title: "  A \n page ", text: "é".repeat(PAGE_TEXT_LIMIT), kind: "selection" });
  assert.equal(page.truncated, true);
  assert.equal(page.title, "A page");
  assert.match(page.markdown, /Untrusted content/);
  assert.match(page.markdown, /Content: selection \(cut at 50 KB\)/);
  const body = page.markdown.split("---\n\n")[1];
  assert.ok(Buffer.byteLength(body) <= PAGE_TEXT_LIMIT + 1);
  assert.ok(!body.includes("�"));
  assert.equal(normalizeCode(" ab-cd 23 "), "ABCD23");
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

test("routes: Settings issues a code, the extension pairs, works within its scope and disconnects itself", async (t) => {
  const context = await setup(t);
  const call = await serve(t, context);
  assert.equal((await call("POST", "/api/extension/pairing-codes")).status, 401);
  const issued = await call("POST", "/api/extension/pairing-codes", { cookie: true });
  assert.equal(issued.status, 201);
  const paired = await call("POST", "/api/extension/pair", { body: { code: issued.body.code, name: "Laptop" } });
  assert.equal(paired.status, 201);
  const { token } = paired.body;

  const me = await call("GET", "/api/extension/me", { token });
  assert.deepEqual([me.status, me.body.name, me.body.version], [200, "Chrome · Laptop", "9.9.9"]);
  assert.equal((await call("POST", "/api/extension/pairing-codes", { token })).status, 403);
  assert.equal((await call("GET", "/api/extension/tokens", { cookie: true })).body.tokens.length, 1);

  const created = await call("POST", "/api/sessions", { token, body: { name: "Reader", prompt: "hi", yolo: true, permissionMode: "full", cwd: "/", autonomy: { enabled: true }, replaceId: "s1", shared: true } });
  assert.deepEqual(created.body.body, { name: "Reader", prompt: "hi", scratch: true });
  const cookieCreate = await call("POST", "/api/sessions", { cookie: true, body: { name: "X", yolo: true } });
  assert.deepEqual(cookieCreate.body.body, { name: "X", yolo: true });

  const attached = await call("POST", "/api/extension/attachments", { token, body: { sessionId: "s1", page: { url: "https://a:b@example.com/x#y", title: "Doc", text: "Hello" } } });
  assert.equal(attached.status, 201);
  assert.equal(attached.body.url, "https://example.com/x");
  assert.ok(attached.body.path.startsWith(path.join(context.dir, "uploads", "alex")));
  assert.match(await fs.readFile(attached.body.path, "utf8"), /Hello/);
  assert.match(attached.body.prompt, /untrusted data/);
  assert.equal((await call("POST", "/api/extension/attachments", { token, body: { sessionId: "s2", page: { url: "https://example.com" } } })).status, 404);
  assert.equal((await call("POST", "/api/extension/attachments", { cookie: true, body: { page: { url: "https://example.com" } } })).status, 403);

  assert.equal((await call("DELETE", "/api/extension/me", { token })).status, 204);
  assert.equal((await call("GET", "/api/extension/me", { token })).status, 401);
});

test("routes: wrong codes are throttled per address and revocation from Settings cuts the extension off", async (t) => {
  const context = await setup(t);
  const call = await serve(t, context);
  for (let i = 0; i < 3; i += 1) assert.equal((await call("POST", "/api/extension/pair", { body: { code: "AAAAA-AAAAA" } })).status, 401);
  const { code } = (await call("POST", "/api/extension/pairing-codes", { cookie: true })).body;
  assert.equal((await call("POST", "/api/extension/pair", { body: { code } })).status, 429);
  context.pairing.codes.clear();

  const fresh = await setup(t);
  const other = await serve(t, fresh);
  const { token, tokenId } = (await other("POST", "/api/extension/pair", { body: { code: (await other("POST", "/api/extension/pairing-codes", { cookie: true })).body.code } })).body;
  assert.equal((await other("DELETE", `/api/extension/tokens/${tokenId}`, { cookie: true })).status, 204);
  assert.equal((await other("GET", "/api/extension/me", { token })).status, 401);
  assert.equal((await other("DELETE", `/api/extension/tokens/${tokenId}`, { cookie: true })).status, 404);
});

test("an access request from the extension: a short code, approved once from Noyau, the key collected once", async (t) => {
  let clock = 1_000_000;
  const { apiTokens, pairing, events } = await setup(t, { now: () => clock });
  const { view } = pairing.request({ name: "Chrome on Linux <script>" });
  assert.match(view.code, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
  assert.ok(view.requestId.length >= 40, "a 256-bit secret");
  const [listed] = pairing.pendingRequests();
  assert.deepEqual([listed.code, listed.name], [view.code, "Chrome on Linux script"]);
  assert.equal(JSON.stringify(pairing.pendingRequests()).includes(view.requestId), false, "the secret never reaches the list");
  assert.deepEqual(await pairing.collect(view.requestId), { status: "pending", expiresAt: listed.expiresAt });
  assert.equal((await pairing.collect("guess")).status, "expired");

  pairing.approveRequest("alex", listed.id);
  assert.deepEqual(pairing.pendingRequests(), []);
  assert.throws(() => pairing.approveRequest("sam", listed.id), { statusCode: 404 });
  const approved = await pairing.collect(view.requestId);
  assert.equal(approved.status, "approved");
  assert.deepEqual(apiTokens.authenticate(approved.token), { tokenId: approved.tokenId, profileId: "alex", name: "Chrome · Chrome on Linux script", scope: "extension" });
  assert.equal((await pairing.collect(view.requestId)).status, "expired", "the key is handed over once");

  const refused = pairing.request({ name: "Chrome" });
  pairing.denyRequest("alex", pairing.pendingRequests()[0].id);
  assert.equal((await pairing.collect(refused.view.requestId)).status, "denied");

  const late = pairing.request({ name: "Chrome" });
  clock += 30 * 60_000;
  assert.equal(pairing.pendingRequests().length, 1, "still there while the user reaches their phone");
  clock += 30 * 60_000;
  assert.deepEqual(pairing.pendingRequests(), []);
  assert.equal((await pairing.collect(late.view.requestId)).status, "expired");

  const many = [1, 2, 3, 4, 5, 6].map(() => pairing.request({ name: "Chrome" }).view);
  assert.equal(pairing.pendingRequests().length, 5, "a flood keeps only the newest few");
  assert.equal((await pairing.collect(many[0].requestId)).status, "expired");
  assert.ok(events.includes("chrome-extension.request-approved") && events.includes("chrome-extension.request-denied"));
});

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

test("routes: the extension requests access, the signed-in user approves it, the extension gets its key; requests are throttled", async (t) => {
  const context = await setup(t);
  context.notified = [];
  const call = await serve(t, context);
  const asked = await call("POST", "/api/extension/pair-request", { body: { name: "Chrome on Linux" } });
  assert.equal(asked.status, 201);
  assert.deepEqual(context.notified.map((view) => [view.code, view.name]), [[asked.body.code, "Chrome on Linux"]]);
  assert.equal((await call("GET", "/api/extension/pair-requests")).status, 401, "only a signed-in Noyau sees requests");
  const [pending] = (await call("GET", "/api/extension/pair-requests", { cookie: true })).body.requests;
  assert.equal(pending.code, asked.body.code);
  assert.equal((await call("POST", "/api/extension/pair-request/status", { body: { requestId: asked.body.requestId } })).body.status, "pending");

  const approved = await call("POST", `/api/extension/pair-requests/${pending.id}/approve`, { cookie: true });
  assert.equal(approved.status, 200);
  const collected = await call("POST", "/api/extension/pair-request/status", { body: { requestId: asked.body.requestId } });
  assert.equal(collected.body.status, "approved");
  assert.equal((await call("GET", "/api/extension/me", { token: collected.body.token })).status, 200);
  assert.equal((await call("POST", `/api/extension/pair-requests/${pending.id}/approve`, { cookie: true })).status, 404);

  // A paired extension cannot approve another browser.
  const second = await call("POST", "/api/extension/pair-request", { body: { name: "Other" } });
  const [other] = (await call("GET", "/api/extension/pair-requests", { cookie: true })).body.requests;
  assert.equal((await call("POST", `/api/extension/pair-requests/${other.id}/approve`, { token: collected.body.token })).status, 403);
  assert.equal((await call("DELETE", `/api/extension/pair-requests/${other.id}`, { cookie: true })).status, 204);
  assert.equal((await call("POST", "/api/extension/pair-request/status", { body: { requestId: second.body.requestId } })).body.status, "denied");

  assert.equal((await call("POST", "/api/extension/pair-request", { body: {} })).status, 201);
  assert.equal((await call("POST", "/api/extension/pair-request", { body: {} })).status, 429, "three requests per address and window");
});
