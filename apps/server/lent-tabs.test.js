// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { ApiTokenService, apiTokenAllows } from "./api-tokens.js";
import { ExtensionPairing, registerChromeExtensionRoutes } from "./chrome-extension.js";
import { AllowedSites } from "./allowed-sites.js";
import { LentTab, LentTabs, registerLentTabRoutes } from "./lent-tabs.js";
import { MissionBrowsers } from "./mission-browser/manager.js";
import { missionBrowserRoutes } from "./routes/mission-browser.js";

// Every network wait is bounded: longer than the server's 25 s long poll, so only a real hang reaches it.
const REQUEST_TIMEOUT_MS = 40_000;
const TEARDOWN_TIMEOUT_MS = 20_000;

const profiles = { get: (id) => (["alex", "sam"].includes(id) ? { id } : null) };

test("after the user hands the tab back, a late remote tap neither runs nor takes the tab back", async () => {
  const tab = new LentTab({ sessionId: "s1", profileId: "alex", tokenId: "t1", url: "https://x.com/", title: "X", now: Date.now });
  tab.setController("user");
  const tapped = tab.input({ type: "click", x: 10, y: 20 });
  const sent = await tab.next(50);
  tab.setController("agent");
  tab.complete(sent.id, { ok: false, code: "not-driving" });
  await assert.rejects(tapped, (error) => error.statusCode === 409);
  assert.equal(tab.controller, "agent");
  const late = tab.input({ type: "click", x: 10, y: 20 });
  tab.complete(sent.id, { ok: false, code: "taken-over" });
  assert.deepEqual(await late, { ignored: true, controller: "agent" });
  assert.equal(await tab.next(10), null, "an ignored tap is never sent to Chrome");
  assert.equal(tab.controller, "agent");
});

async function serve(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-lent-tabs-"));
  const apiTokens = new ApiTokenService({ file: path.join(dir, "api-tokens.json"), profiles });
  await apiTokens.load();
  const pairing = new ExtensionPairing({ apiTokens });
  const handedBack = [];
  const lentTabs = new LentTabs({ onHandBack: (sessionId, url) => handedBack.push({ sessionId, url }), blockedPorts: [4242], pairedTokens: (profileId) => apiTokens.list(profileId).filter((token) => token.scope === "extension").map((token) => token.id) });
  const missionBrowsers = new MissionBrowsers({ dataDir: dir, launch: async () => { throw new Error("not launched in this test"); } });
  const sessions = new Map([["s1", { profileId: "alex" }], ["s2", { profileId: "sam" }]]);
  const app = express();
  app.use(express.json());
  // Stand-in for the /api gate: bearer = API token (with the scope allowlist), x-agent = an agent's own token, cookie = signed in.
  app.use("/api", (request, response, next) => {
    const bearer = String(request.headers.authorization || "").replace(/^Bearer /, "");
    const token = bearer && apiTokens.authenticate(bearer);
    if (token) {
      if (!apiTokenAllows({ method: request.method, url: request.originalUrl, scope: token.scope })) return response.status(403).json({ error: "denied" });
      Object.assign(request, { profile: { id: token.profileId }, apiTokenId: token.tokenId, apiTokenScope: token.scope });
      return next();
    }
    if (request.get("x-agent")) { Object.assign(request, { agentSessionId: request.get("x-agent"), profile: { id: sessions.get(request.get("x-agent"))?.profileId } }); return next(); }
    if (request.headers.cookie) { request.profile = { id: request.get("x-profile") || "alex" }; return next(); }
    response.status(401).json({ error: "Unauthorized." });
  });
  const sessionWritable = (profileId, id) => sessions.get(id)?.profileId === profileId;
  registerChromeExtensionRoutes(app, { pairing, apiTokens, appVersion: "1", store: sessions, profileUploadDir: () => dir, sessionWritable, onRevoke: (id) => lentTabs.stopForToken(id) });
  const allowedSites = new AllowedSites({ file: path.join(dir, "chrome-allowed-sites.json") });
  registerLentTabRoutes(app, { lentTabs, sessionWritable, allowedSites });
  app.use(missionBrowserRoutes({ missionBrowsers, lentTabs, primaryProfileId: "owner", profileUploadDir: () => dir, sessionVisible: (profileId, id) => sessions.get(id)?.profileId === profileId, store: sessions }));
  app.use((error, request, response, next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0);
  // One hook, the folder last: node:test skips the hooks after one that throws, so an rm racing a token write
  // (ENOTEMPTY) used to leave the server listening and the test process alive forever.
  t.after(async () => {
    lentTabs.close();
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await Promise.all([closed, missionBrowsers.closeAll()]);
    // authenticate() records the token's last use without awaiting the write.
    await apiTokens.queue;
    await fs.rm(dir, { recursive: true, force: true });
  }, { timeout: TEARDOWN_TIMEOUT_MS });
  await once(server, "listening", { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, { body, token, agent, cookie, profile } = {}) => {
    const response = await fetch(base + url, {
      method,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(agent ? { "x-agent": agent } : {}), ...(cookie ? { cookie: "s=1" } : {}), ...(profile ? { "x-profile": profile } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json().catch(() => null) };
  };
  const tokenFor = async (profileId) => (await pairing.redeem(pairing.issue(profileId).code)).token;
  return { allowedSites, dir, call, tokenFor, lentTabs, base, handedBack };
}

// What the extension does: pull an action, answer it.
async function answerNext(call, token, sessionId, reply, kind = "lend") {
  const next = await call("GET", `/api/extension/${kind}/${sessionId}/next`, { token });
  assert.equal(next.status, 200);
  await call("POST", `/api/extension/${kind}/${sessionId}/result`, { token, body: { id: next.body.action.id, ...reply(next.body.action) } });
  return next.body.action;
}

// An SSE reader for the pane's live stream: events as they come.
async function openStream(base, url, headers) {
  const controller = new AbortController();
  const response = await fetch(base + url, { headers, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) });
  const events = [];
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  void (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n\n")) >= 0) {
          const chunk = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const event = /^event: (.+)$/m.exec(chunk)?.[1];
          const data = /^data: (.+)$/m.exec(chunk)?.[1];
          if (event) events.push([event, JSON.parse(data)]);
        }
      }
    } catch { /* aborted */ }
  })();
  return { status: response.status, events, close: () => controller.abort() };
}

const waitFor = async (check, timeoutMs = 10_000) => {
  const deadlineMs = Date.now() + timeoutMs;
  while (!check() && Date.now() < deadlineMs) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(check());
};

test("routes: the user watches the lent tab from the pane and drives it after an ask; the agent never sees it", async (t) => {
  const { call, tokenFor, base } = await serve(t);
  const alex = await tokenFor("alex");
  await call("POST", "/api/extension/lend", { token: alex, body: { sessionId: "s1", url: "https://www.npmjs.com/login", title: "Sign in" } });

  assert.equal((await openStream(base, "/api/sessions/s1/browser/stream", { "x-agent": "s1" })).status, 403, "no frames for the agent");
  assert.equal((await call("GET", "/api/sessions/s1/browser/frame", { agent: "s1" })).status, 403);

  const stream = await openStream(base, "/api/sessions/s1/browser/stream?maxWidth=780", { cookie: "s=1" });
  t.after(() => stream.close());
  assert.equal(stream.status, 200);
  const watch = await call("GET", "/api/extension/lend/s1/next", { token: alex });
  assert.deepEqual({ type: watch.body.action.type, on: watch.body.action.on, maxWidthPx: watch.body.action.maxWidthPx }, { type: "watch", on: true, maxWidthPx: 780 });
  assert.equal((await call("POST", "/api/extension/lend/s1/remote", { token: alex, body: { status: "on" } })).body.remote, "on");
  assert.equal((await call("POST", "/api/extension/lend/s1/frame", { token: alex, body: { data: "ZnJhbWU=", widthPx: 1200, heightPx: 800 } })).status, 200);
  assert.equal((await call("POST", "/api/extension/lend/s1/frame", { token: alex, body: { data: "<svg>", widthPx: 1, heightPx: 1 } })).status, 400);
  await waitFor(() => stream.events.some(([event, payload]) => event === "frame" && payload.data === "ZnJhbWU="));
  assert.equal((await call("GET", "/api/sessions/s1/browser/frame", { cookie: true })).body.widthPx, 1200);
  assert.equal((await call("GET", "/api/sessions/s1/browser", { cookie: true })).body.state.widthPx, 1200);

  // The agent asks: the tab is the user's, the extension is told, the conversation card can show it.
  const asked = await call("POST", "/api/sessions/s1/browser/ask", { agent: "s1", body: { reason: "Tick the Cloudflare box" } });
  assert.equal(asked.status, 200);
  assert.deepEqual([asked.body.lent, asked.body.url], [true, "https://www.npmjs.com/login"]);
  const control = await call("GET", "/api/extension/lend/s1/next", { token: alex });
  assert.deepEqual([control.body.action.type, control.body.action.controller], ["control", "user"]);
  assert.equal((await call("POST", "/api/sessions/s1/browser/action", { agent: "s1", body: { type: "reload" } })).status, 409, "the agent waits");

  // The user's tap from the phone reaches the extension as input, and is logged without what they type.
  const tapping = call("POST", "/api/sessions/s1/browser/action", { cookie: true, body: { type: "click", x: 300.4, y: 210 } });
  const tap = await answerNext(call, alex, "s1", () => ({ ok: true }));
  assert.deepEqual(tap.input, { type: "click", x: 300, y: 210 });
  assert.equal((await tapping).status, 200);
  const typing = call("POST", "/api/sessions/s1/browser/action", { cookie: true, body: { type: "type", text: "hunter2" } });
  await answerNext(call, alex, "s1", () => ({ ok: true }));
  assert.equal((await typing).body.step.text, undefined);
  assert.equal((await call("POST", "/api/sessions/s1/browser/action", { cookie: true, body: { type: "navigate", url: "https://x.example" } })).status, 400);

  const waiting = call("GET", `/api/sessions/s1/browser/ask/${asked.body.id}?waitMs=5000`, { agent: "s1" });
  assert.equal((await call("POST", "/api/sessions/s1/browser/control", { cookie: true, body: { controller: "agent", note: "Done" } })).body.controller, "agent");
  const outcome = (await waiting).body;
  assert.deepEqual([outcome.status, outcome.note, outcome.lent], ["done", "Done", true]);
  const back = await call("GET", "/api/extension/lend/s1/next", { token: alex });
  assert.deepEqual([back.body.action.type, back.body.action.controller], ["control", "agent"]);

  stream.close();
  const stop = await call("GET", "/api/extension/lend/s1/next", { token: alex });
  assert.deepEqual([stop.body.action.type, stop.body.action.on], ["watch", false], "nobody watches: the extension stops streaming");
});

test("a lent tab saves a key the page shows straight to the vault: the agent gets the names, never the value", async () => {
  const tab = new LentTab({ sessionId: "s1", profileId: "alex", tokenId: "t1", url: "https://console.cloud.google.com/apis/credentials", now: Date.now, requested: true });
  const stored = [];
  const saving = tab.captureSecret("agent", { name: "YouTube", secret: "YOUTUBE_CLIENT_SECRET", selector: "#client-secret" }, async (value) => { stored.push(value); return { service: "YouTube", pending: false }; });
  const action = await tab.next(50);
  assert.deepEqual({ type: action.type, selector: action.selector }, { type: "capture", selector: "#client-secret" });
  tab.complete(action.id, { ok: true, result: { value: " GOCSPX-shown-once " } });
  assert.deepEqual(await saving, { name: "YouTube", secret: "YOUTUBE_CLIENT_SECRET", saved: true, pending: false });
  assert.deepEqual(stored, ["GOCSPX-shown-once"]);
  assert.ok(!JSON.stringify(tab.state()).includes("GOCSPX"), "never in the step log or the state");
  const empty = tab.captureSecret("agent", { name: "YouTube", secret: "X", selector: "#none" }, async () => ({ service: "YouTube" }));
  const next = await tab.next(50);
  tab.complete(next.id, { ok: true, result: { value: "" } });
  await assert.rejects(empty, /shows no value/);
});

test("routes: the founder takes the Chrome tab at any moment; the agent is refused and told to wait, then told to resume", async (t) => {
  const { call, tokenFor, handedBack } = await serve(t);
  const alex = await tokenFor("alex");
  await call("POST", "/api/sessions/s1/browser/open", { agent: "s1", body: { url: "https://x.com/i/flow/signup", browser: "chrome" } });
  await call("GET", "/api/extension/handovers/next", { token: alex });
  assert.equal((await call("POST", "/api/sessions/s1/browser/control", { cookie: true, body: { controller: "user" } })).body.controller, "user");
  const refused = await call("POST", "/api/sessions/s1/browser/action", { agent: "s1", body: { type: "click", selector: "#next" } });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /do not retry/);
  assert.equal((await call("GET", "/api/sessions/s1/browser/read", { agent: "s1" })).status, 409);
  assert.deepEqual(handedBack, []);
  await call("POST", "/api/sessions/s1/browser/control", { cookie: true, body: { controller: "agent" } });
  assert.deepEqual(handedBack, [{ sessionId: "s1", url: "https://x.com/i/flow/signup" }], "the agent gets a message to resume, with the page");
  await call("POST", "/api/sessions/s1/browser/control", { cookie: true, body: { controller: "agent" } });
  assert.equal(handedBack.length, 1, "only once");
});

test("a lent tab masks the key it shows when the agent reads, and saves it without a selector", async () => {
  const key = "zrk_0123456789abcdef0123456789abcdef";
  const tab = new LentTab({ sessionId: "s1", profileId: "alex", tokenId: "t1", url: "https://zernio.com/dashboard/api-keys", now: Date.now, requested: true });
  const answer = async (work, page) => { const action = await tab.next(50); assert.equal(action.type, "read"); tab.complete(action.id, { ok: true, result: page }); return work; };
  const shown = { title: "API keys", text: `Copy your key\n${key}`, controls: [{ tag: "button", label: "Copy", selector: "#copy" }] };
  assert.doesNotMatch(JSON.stringify(await answer(tab.read(), shown)), /0123456789abcdef/);
  const stored = [];
  const reply = await answer(tab.captureSecret("agent", { name: "Zernio", secret: "ZERNIO_API_KEY" }, async (value) => { stored.push(value); return { service: "Zernio" }; }), shown);
  assert.deepEqual([stored, reply.saved], [[key], true]);
  assert.ok(!JSON.stringify([reply, tab.state()]).includes(key));
  const none = tab.captureSecret("agent", { name: "Zernio", secret: "ZERNIO_API_KEY" }, async () => assert.fail("nothing to store"));
  await assert.rejects(answer(none, { title: "API keys", text: "No key yet", controls: [] }), /No key is visible/);
});
