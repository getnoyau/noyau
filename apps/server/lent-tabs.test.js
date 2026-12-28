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
import { LentTab, LentTabs, registerLentTabRoutes, validLentAction } from "./lent-tabs.js";
import { MissionBrowsers } from "./mission-browser/manager.js";
import { missionBrowserRoutes } from "./routes/mission-browser.js";

// Every network wait is bounded: longer than the server's 25 s long poll, so only a real hang reaches it.
const REQUEST_TIMEOUT_MS = 40_000;
const TEARDOWN_TIMEOUT_MS = 20_000;

const profiles = { get: (id) => (["alex", "sam"].includes(id) ? { id } : null) };

test("validLentAction keeps the mission-browser limits and never lets the tab open Noyau", () => {
  assert.deepEqual(validLentAction({ type: "navigate", url: "example.com/a#frag" }), { type: "navigate", url: "http://example.com/a" });
  assert.throws(() => validLentAction({ type: "navigate", url: "http://127.0.0.1:4242/" }, [4242]), /never Noyau/);
  assert.throws(() => validLentAction({ type: "navigate", url: "javascript:alert(1)" }), /http/);
  assert.throws(() => validLentAction({ type: "press", key: "Control+Shift+Delete+x" }), /Unknown key/);
  assert.throws(() => validLentAction({ type: "eval" }), /Unknown browser action/);
  assert.equal(validLentAction({ type: "scroll", deltaY: 99_999 }).deltaY, 5000);
  assert.equal(validLentAction({ type: "type", selector: "#q", text: "x".repeat(9000) }).text.length, 5000);
  assert.deepEqual(validLentAction({ type: "click", x: "10.4", y: 20 }), { type: "click", x: 10, y: 20 });
});

test("a lent tab queues one action at a time, maps extension errors and ends when stopped", async () => {
  const tab = new LentTab({ sessionId: "s1", profileId: "alex", tokenId: "t1", url: "https://shop.example/", title: "Shop", now: Date.now });
  const clicked = tab.act("agent", { type: "click", selector: "#buy" });
  const action = await tab.next(50);
  assert.deepEqual({ type: action.type, selector: action.selector }, { type: "click", selector: "#buy" });
  assert.equal(tab.complete(action.id, { ok: true, page: { url: "https://shop.example/done#x", title: "Done" } }), true);
  const step = await clicked;
  assert.equal(step.selector, "#buy");
  assert.equal(tab.state().url, "https://shop.example/done");
  assert.equal(await tab.next(10), null, "nothing queued: the poll ends empty");

  const typed = tab.act("agent", { type: "type", selector: "#card", text: "4242" });
  const typing = await tab.next(50);
  tab.complete(typing.id, { ok: false, code: "sensitive-field" });
  await assert.rejects(typed, (error) => error.statusCode === 403 && /password, payment/.test(error.message));

  const going = tab.act("agent", { type: "navigate", url: "https://other.example/" });
  tab.complete((await tab.next(50)).id, { ok: false, code: "needs-approval" });
  await assert.rejects(going, (error) => error.statusCode === 409 && /https:\/\/other\.example is not allowed/.test(error.message));

  const reading = tab.read();
  tab.complete((await tab.next(50)).id, { ok: true, result: { title: "Done", text: "y".repeat(30_000), controls: [{ tag: "a", href: "https://u:p@shop.example/x#y", selector: "a" }], extra: "dropped" } });
  const page = await reading;
  assert.equal(page.text.length, 20_000);
  assert.equal(page.isTruncated, true);
  assert.equal(page.controls[0].href, "https://shop.example/x");
  assert.equal(page.extra, undefined);
  assert.equal(page.untrusted, true);

  const taken = tab.act("agent", { type: "scroll", deltaY: 10 });
  tab.complete((await tab.next(50)).id, { ok: false, code: "taken-over" });
  await assert.rejects(taken, (error) => error.statusCode === 409);
  assert.equal(tab.controller, "user");
  await assert.rejects(tab.act("agent", { type: "reload" }), /taken over/);
  tab.setController("agent");

  const waiting = tab.act("agent", { type: "reload" });
  tab.stop();
  await assert.rejects(waiting, (error) => error.statusCode === 410);
  await assert.rejects(tab.next(10), (error) => error.statusCode === 410);
});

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

test("a lending without polls ends by itself", () => {
  let nowMs = 1_000_000;
  const tabs = new LentTabs({ now: () => nowMs });
  tabs.lend({ sessionId: "s1", profileId: "alex", tokenId: "t1", url: "https://a.example/", title: "A" });
  assert.ok(tabs.get("s1"));
  nowMs += 61_000;
  assert.equal(tabs.get("s1"), null);
  assert.throws(() => tabs.lend({ sessionId: "s1", profileId: "alex", tokenId: "t1", url: "chrome://settings" }), /web page/);
  tabs.close();
});

test("a hand-over nobody watches stays open while Chrome's worker sleeps, and ends once Chrome is gone for 3 min", () => {
  let nowMs = 1_000_000;
  const tabs = new LentTabs({ now: () => nowMs, pairedTokens: () => ["t1"] });
  tabs.handover({ sessionId: "s1", profileId: "alex", url: "https://www.npmjs.com/login" });
  nowMs += 2 * 60_000;
  assert.ok(tabs.handoverOf("s1"), "a minute or two without a poll is a sleeping worker, not a closed tab");
  nowMs += 61_000;
  assert.equal(tabs.handoverOf("s1"), null);
  tabs.close();
});

test("a hand-over taken by a long poll whose worker died is offered again until its tab is polled", async (t) => {
  let nowMs = 1_000_000;
  const tabs = new LentTabs({ now: () => nowMs, pairedTokens: () => ["t1"] });
  // The inbox timers do not hold the process open: this one does, for the short polls below.
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  assert.equal(await tabs.inboxNext("t1", "alex", 5), null);
  const tab = tabs.handover({ sessionId: "s1", profileId: "alex", url: "https://www.npmjs.com/login" });
  const opening = { sessionId: "s1", url: "https://www.npmjs.com/login", agentName: "" };
  assert.deepEqual(await tabs.inboxNext("t1", "alex", 5), opening, "the poll of a worker Chrome is stopping");
  assert.equal(await tabs.inboxNext("t1", "alex", 5), null, "not twice at once");
  nowMs += 9000;
  assert.deepEqual(await tabs.inboxNext("t1", "alex", 5), opening, "the restarted worker gets it again");
  await tab.next(1);
  nowMs += 9000;
  assert.equal(await tabs.inboxNext("t1", "alex", 5), null, "once its tab polls, it is taken");
  tabs.close();
});

test("an agent tab the extension stopped polling (reloaded, restarted) is dropped, so the next open starts a new one", async (t) => {
  let nowMs = 1_000_000;
  const tabs = new LentTabs({ now: () => nowMs, pairedTokens: () => ["t1"] });
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  await tabs.inboxNext("t1", "alex", 5);
  tabs.request({ sessionId: "s1", profileId: "alex", url: "https://x.com/i/flow/signup" });
  assert.equal((await tabs.inboxNext("t1", "alex", 5)).url, "https://x.com/i/flow/signup");
  await tabs.get("s1").next(1);
  nowMs += 30_000;
  await tabs.inboxNext("t1", "alex", 5);
  assert.ok(tabs.get("s1"), "a long poll still running");
  nowMs += 20_000;
  await tabs.inboxNext("t1", "alex", 5);
  assert.equal(tabs.get("s1"), null);
  tabs.close();
});

test("a resumed hand-over whose Chrome stopped streaming is asked to stream again while someone watches", () => {
  const tabs = new LentTabs({ pairedTokens: () => ["t1"] });
  const tab = tabs.handover({ sessionId: "s1", profileId: "alex", url: "https://www.npmjs.com/login" });
  const unsubscribe = tab.subscribe(() => {}, { maxWidthPx: 780 });
  assert.deepEqual(tab.queue.map(({ type, on }) => [type, on]), [["watch", true]]);
  tab.queue.length = 0;
  tab.setRemote("off");
  assert.deepEqual(tab.queue.map(({ type, on, maxWidthPx }) => [type, on, maxWidthPx]), [["watch", true, 780]]);
  unsubscribe();
  tabs.close();
});

test("a watch signal taken by a poll that never answers goes out again; an answered one does not", async () => {
  let nowMs = 1_000_000;
  const tabs = new LentTabs({ now: () => nowMs, pairedTokens: () => ["t1"] });
  const tab = tabs.handover({ sessionId: "s1", profileId: "alex", url: "https://www.npmjs.com/login" });
  const unsubscribe = tab.subscribe(() => {}, { maxWidthPx: 780 });
  const lost = await tab.next(1);
  assert.equal(lost.type, "watch", "taken by the poll of a worker Chrome stops");
  assert.equal(tab.take(), null);
  nowMs += 9000;
  const again = tab.take();
  assert.deepEqual([again.id, again.maxWidthPx], [lost.id, 780], "the restarted worker gets it again");
  assert.equal(tab.complete(again.id, { ok: true }), true);
  nowMs += 9000;
  assert.equal(tab.take(), null, "answered: done");
  unsubscribe();
  tabs.close();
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

test("routes: the owner's extension lends a tab, the agent drives it with the mission-browser commands, stop ends it", async (t) => {
  const { call, tokenFor } = await serve(t);
  const alex = await tokenFor("alex");
  const sam = await tokenFor("sam");

  assert.equal((await call("POST", "/api/extension/lend", { token: sam, body: { sessionId: "s1", url: "https://shop.example/" } })).status, 404, "not Sam's agent");
  assert.equal((await call("POST", "/api/extension/lend", { cookie: true, body: { sessionId: "s1", url: "https://shop.example/" } })).status, 403, "extension only");
  const lent = await call("POST", "/api/extension/lend", { token: alex, body: { sessionId: "s1", url: "https://u:p@shop.example/cart#top", title: "Cart" } });
  assert.equal(lent.status, 201);
  assert.equal(lent.body.url, "https://shop.example/cart");
  assert.equal(lent.body.site, "https://shop.example");

  // The web app shows the lent tab in the browser pane; another agent gets nothing.
  const seen = await call("GET", "/api/sessions/s1/browser", { cookie: true });
  assert.deepEqual([seen.body.open, seen.body.lent], [true, true]);
  assert.equal(seen.body.state.site, "https://shop.example");
  assert.equal((await call("GET", "/api/sessions/s1/browser", { agent: "s2" })).status, 403);
  assert.equal((await call("GET", "/api/extension/lend/s1/next", { token: sam })).status, 410, "only the lending browser polls");

  const opened = await call("POST", "/api/sessions/s1/browser/open", { agent: "s1", body: {} });
  assert.equal(opened.body.lent, true);

  const clicking = call("POST", "/api/sessions/s1/browser/action", { agent: "s1", body: { type: "click", selector: "#checkout" } });
  const action = await answerNext(call, alex, "s1", () => ({ ok: true, page: { url: "https://shop.example/checkout", title: "Checkout" } }));
  assert.equal(action.selector, "#checkout");
  const clicked = await clicking;
  assert.equal(clicked.status, 200);
  assert.equal(clicked.body.state.url, "https://shop.example/checkout");

  const reading = call("GET", "/api/sessions/s1/browser/read", { agent: "s1" });
  await answerNext(call, alex, "s1", () => ({ ok: true, result: { title: "Checkout", text: "Total 12 EUR", controls: [] } }));
  assert.equal((await reading).body.text, "Total 12 EUR");

  assert.equal((await call("GET", "/api/sessions/s1/browser/screenshot", { agent: "s1" })).status, 409);
  assert.equal((await call("POST", "/api/sessions/s1/browser/recordings", { agent: "s1", body: {} })).status, 409);
  const ignored = (await call("POST", "/api/sessions/s1/browser/action", { cookie: true, body: { type: "reload" } })).body;
  assert.deepEqual([ignored.state.controller, ignored.state.steps?.some((step) => step.actor === "user")], ["agent", false], "a tap while the agent drives is ignored, never a take-over");
  assert.equal((await call("POST", "/api/sessions/s1/browser/action", { agent: "s1", body: { type: "navigate", url: "http://localhost:4242/" } })).status, 400);

  // Taken over from the panel: the agent waits.
  assert.equal((await call("POST", "/api/extension/lend/s1/control", { token: alex, body: { controller: "user" } })).body.controller, "user");
  assert.equal((await call("POST", "/api/sessions/s1/browser/action", { agent: "s1", body: { type: "reload" } })).status, 409);
  await call("POST", "/api/extension/lend/s1/control", { token: alex, body: { controller: "agent" } });

  // Stop in the panel: the pending action fails, the next poll says the lending is over.
  const pending = call("POST", "/api/sessions/s1/browser/action", { agent: "s1", body: { type: "reload" } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal((await call("DELETE", "/api/extension/lend/s1", { token: alex })).status, 204);
  assert.equal((await pending).status, 410);
  assert.equal((await call("GET", "/api/extension/lend/s1/next", { token: alex })).status, 410);
  assert.equal((await call("GET", "/api/sessions/s1/browser", { cookie: true })).body.lent, undefined);
});

test("routes: the agent closing, or the browser being disconnected, ends the lending", async (t) => {
  const { call, tokenFor, lentTabs } = await serve(t);
  const alex = await tokenFor("alex");
  await call("POST", "/api/extension/lend", { token: alex, body: { sessionId: "s1", url: "https://a.example/" } });
  assert.equal((await call("DELETE", "/api/sessions/s1/browser", { agent: "s1" })).body.lent, true);
  assert.equal(lentTabs.get("s1"), null);

  await call("POST", "/api/extension/lend", { token: alex, body: { sessionId: "s1", url: "https://a.example/" } });
  assert.ok(lentTabs.get("s1"));
  assert.equal((await call("DELETE", "/api/extension/me", { token: alex })).status, 204);
  assert.equal(lentTabs.get("s1"), null);
});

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

test("routes: hand-over opens the page in the user's own Chrome; only the user watches and drives it, the agent never reaches it", async (t) => {
  const { call, tokenFor, base, lentTabs } = await serve(t);
  const body = { url: "https://www.npmjs.com/login" };

  assert.equal((await call("POST", "/api/sessions/s1/browser/handover", { cookie: true, body })).status, 409, "no browser paired yet");
  const alex = await tokenFor("alex");
  const inbox = call("GET", "/api/extension/handovers/next", { token: alex });
  await waitFor(() => lentTabs.extensionOnline("alex"));
  assert.equal(lentTabs.extensionOnline("sam"), false);
  assert.equal((await call("GET", "/api/sessions/s1/browser", { cookie: true })).body.chrome?.online, undefined, "the mission browser of a non-owner stays refused");

  assert.equal((await call("POST", "/api/sessions/s1/browser/handover", { agent: "s1", body })).status, 403, "never the agent");
  assert.equal((await call("POST", "/api/sessions/s1/browser/handover", { cookie: true, body: { url: "http://127.0.0.1:4242/" } })).status, 400, "never Noyau itself");
  const opened = await call("POST", "/api/sessions/s1/browser/handover", { cookie: true, body });
  assert.equal(opened.status, 200);
  assert.deepEqual([opened.body.state.handover, opened.body.state.controller], [true, "user"]);
  assert.deepEqual((await inbox).body.handover, { sessionId: "s1", url: "https://www.npmjs.com/login", agentName: "" });

  // The agent's own commands do not reach the hand-over tab.
  assert.equal(lentTabs.get("s1"), null);
  assert.equal((await call("GET", "/api/sessions/s1/browser/handover", { agent: "s1" })).status, 403);
  assert.equal((await call("GET", "/api/sessions/s1/browser/handover", { cookie: true, profile: "sam" })).status, 404);
  assert.equal((await call("GET", "/api/extension/handover/s1/next", { token: await tokenFor("sam") })).status, 410, "only the extension it was sent to");
  await assert.rejects(lentTabs.handoverOf("s1").read(), /never read/);

  const stream = await openStream(base, "/api/sessions/s1/browser/handover/stream?maxWidth=780", { cookie: "s=1" });
  t.after(() => stream.close());
  const watch = await call("GET", "/api/extension/handover/s1/next", { token: alex });
  assert.deepEqual([watch.body.action.type, watch.body.action.maxWidthPx], ["watch", 780]);
  await call("POST", "/api/extension/handover/s1/remote", { token: alex, body: { status: "on", page: { url: "https://www.npmjs.com/login", title: "Sign in" } } });
  await call("POST", "/api/extension/handover/s1/frame", { token: alex, body: { data: "ZnJhbWU=", widthPx: 1200, heightPx: 800 } });
  await waitFor(() => stream.events.some(([event]) => event === "frame"));

  const tapping = call("POST", "/api/sessions/s1/browser/handover/action", { cookie: true, body: { type: "click", x: 120, y: 340 } });
  const tap = await answerNext(call, alex, "s1", () => ({ ok: true }), "handover");
  assert.deepEqual(tap.input, { type: "click", x: 120, y: 340 });
  assert.equal((await tapping).status, 200);
  for (const body of [{ type: "scroll", deltaY: 300 }, { type: "type", text: "s3cret-from-clipboard", paste: true }]) {
    const acting = call("POST", "/api/sessions/s1/browser/handover/action", { cookie: true, body });
    const sent = await answerNext(call, alex, "s1", () => ({ ok: true }), "handover");
    assert.deepEqual(sent.input, body, "the paste reaches Chrome whole (Input.insertText)");
    assert.equal((await acting).status, 200);
  }
  // The pane's status line names each step; what the user pasted is never kept.
  const steps = lentTabs.handoverOf("s1").steps.map(({ action, deltaY, x, y, text }) => ({ action, deltaY, x, y, text }));
  assert.deepEqual(steps.slice(-3), [
    { action: "click", deltaY: undefined, x: 120, y: 340, text: undefined },
    { action: "scroll", deltaY: 300, x: undefined, y: undefined, text: undefined },
    { action: "paste", deltaY: undefined, x: undefined, y: undefined, text: undefined },
  ]);
  assert.doesNotMatch(JSON.stringify(lentTabs.handoverOf("s1").state()), /s3cret/);

  assert.equal((await call("POST", "/api/sessions/s1/browser/handover/focus", { agent: "s1" })).status, 403, "only the user brings it to the front");
  assert.equal((await call("POST", "/api/sessions/s1/browser/handover/focus", { cookie: true })).body.focused, true);
  assert.equal((await call("GET", "/api/extension/handover/s1/next", { token: alex })).body.action.type, "focus");
  const done = await call("POST", "/api/sessions/s1/browser/handover/control", { cookie: true, body: { controller: "agent", note: "Signed in" } });
  assert.equal(done.body.ended, true);
  assert.equal(lentTabs.handoverOf("s1"), null);
  assert.equal((await call("GET", "/api/extension/handover/s1/next", { token: alex })).status, 410, "the extension lets go of the tab");
});

test("routes: a hand-over sent while the paired Chrome sleeps waits for its first poll", async (t) => {
  const { call, tokenFor, lentTabs } = await serve(t);
  const alex = await tokenFor("alex");
  assert.deepEqual([lentTabs.extensionOnline("alex"), lentTabs.extensionPaired("alex"), lentTabs.extensionPaired("sam")], [false, true, false]);
  const opened = await call("POST", "/api/sessions/s1/browser/handover", { cookie: true, body: { url: "https://www.npmjs.com/login" } });
  assert.equal(opened.status, 200);
  assert.equal((await call("GET", "/api/extension/handover/s1/next", { token: alex })).status, 410, "not claimed yet");
  const sam = await tokenFor("sam");
  lentTabs.claimFor(lentTabs.pairedTokens("sam")[0], "sam", lentTabs.inboxOf(lentTabs.pairedTokens("sam")[0], "sam"));
  assert.equal(lentTabs.handoverOf("s1").tokenId, null, "never another profile's browser");
  assert.ok(sam);
  const inbox = await call("GET", "/api/extension/handovers/next", { token: alex });
  assert.deepEqual(inbox.body.handover, { sessionId: "s1", url: "https://www.npmjs.com/login", agentName: "" });
  assert.ok(lentTabs.handoverOwnedBy("s1", lentTabs.onlineToken("alex")));
});


test("routes: open --chrome asks the paired Chrome to open the page and drive it, and fills a generated password", async (t) => {
  const { call, tokenFor, lentTabs } = await serve(t);
  const refused = await call("POST", "/api/sessions/s1/browser/open", { agent: "s1", body: { url: "https://x.com/i/flow/signup", browser: "chrome" } });
  assert.equal(refused.status, 409, "no Chrome paired: refused, never the server's Chromium instead");
  assert.match(refused.body.error, /No Chrome is connected/);

  const alex = await tokenFor("alex");
  const opened = await call("POST", "/api/sessions/s1/browser/open", { agent: "s1", body: { url: "https://x.com/i/flow/signup", browser: "chrome" } });
  assert.equal(opened.status, 200);
  assert.deepEqual([opened.body.lent, opened.body.requested, opened.body.chrome], [true, true, true]);
  assert.deepEqual((await call("GET", "/api/extension/handovers/next", { token: alex })).body.handover, { sessionId: "s1", url: "https://x.com/i/flow/signup", agentName: "", drive: "agent" });
  assert.equal((await call("GET", "/api/sessions/s1/browser", { cookie: true })).body.lent, true, "the run view shows the Chrome tab");

  const reading = call("GET", "/api/sessions/s1/browser/read", { agent: "s1" });
  await answerNext(call, alex, "s1", () => ({ ok: true, result: { title: "Sign up", text: "Create your account", controls: [] } }));
  assert.equal((await reading).body.text, "Create your account");

  // A generated password goes to the extension as a fill, never to the agent nor the log; the draft waits for the user.
  const filling = call("POST", "/api/sessions/s1/browser/fill-secret", { agent: "s1", body: { generate: true, name: "X_BRAND", selector: "input[name=password]" } });
  const fill = await answerNext(call, alex, "s1", () => ({ ok: true }));
  assert.equal(fill.type, "fill");
  assert.ok(fill.text.length >= 12);
  const filled = await filling;
  assert.deepEqual(filled.body, { name: "X_BRAND", filled: true });
  assert.equal((await call("GET", "/api/sessions/s1/browser/vault-draft/password", { agent: "s1" })).status, 403);
  assert.equal((await call("GET", "/api/sessions/s1/browser/vault-draft/password", { cookie: true })).body.value, fill.text);
  assert.equal(lentTabs.get("s1").state().vaultDraft.name, "X_BRAND");
  assert.ok(!JSON.stringify(lentTabs.get("s1").state().steps).includes(fill.text));
  assert.equal((await call("POST", "/api/sessions/s1/browser/action", { agent: "s1", body: { type: "fill", text: "x" } })).status, 400, "the agent cannot send a fill itself");
});

test("a lent tab gets an image for a file field as base64, only images, and logs the file name", async () => {
  const tab = new LentTab({ sessionId: "s1", profileId: "alex", tokenId: "t1", url: "https://x.com/settings/profile", now: Date.now, requested: true });
  await assert.rejects(tab.upload("agent", { selector: "input[type=file]", name: "notes.txt", bytes: Buffer.from("x") }), /Only PNG/);
  const uploading = tab.upload("agent", { selector: "input[type=file]", name: "avatar.png", bytes: Buffer.from([137, 80, 78, 71]) });
  const action = await tab.next(50);
  assert.deepEqual({ type: action.type, mime: action.mime, name: action.name, data: action.data }, { type: "upload", mime: "image/png", name: "avatar.png", data: "iVBORw==" });
  tab.complete(action.id, { ok: true });
  assert.equal((await uploading).name, "avatar.png");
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

test("a lent tab saves nothing that cannot be a key: a heading, or a text in another service's format", async () => {
  const tab = new LentTab({ sessionId: "s1", profileId: "alex", tokenId: "t1", url: "https://console.cloud.google.com/apis/credentials", now: Date.now, requested: true });
  for (const [value, shape, message] of [["Clé API créée – API et services", null, /not a key/], ["Copier", /^(?:AIza|AQ)/, /does not look like a key/]]) {
    const saving = tab.captureSecret("agent", { name: "YouTube", secret: "YOUTUBE_API_KEY", selector: "h2", shape }, async () => assert.fail("nothing to store"));
    const refused = assert.rejects(saving, message);
    const action = await tab.next(50);
    tab.complete(action.id, { ok: true, result: { value } });
    await refused;
  }
});

test("a tab Chrome does not draw shows no old picture, even one that was still on its way", () => {
  const tab = new LentTab({ sessionId: "s1", profileId: "alex", tokenId: "t1", url: "https://shop.example/", now: Date.now });
  const events = [];
  tab.subscribe((event, payload) => events.push([event, payload.remote]));
  tab.setRemote("on");
  tab.pushFrame({ data: "ZnJhbWU=", widthPx: 1200, heightPx: 800 });
  tab.setRemote("hidden");
  tab.pushFrame({ data: "ZnJhbWU=", widthPx: 1200, heightPx: 800 });
  assert.equal(tab.lastFrame, null);
  assert.deepEqual(events.at(-1), ["state", "hidden"]);
  tab.setRemote("on");
  tab.pushFrame({ data: "ZnJhbWU=", widthPx: 1200, heightPx: 800 });
  assert.equal(events.at(-1)[0], "frame");
});

test("routes: the founder brings the agent's Chrome tab to the front; the agent cannot", async (t) => {
  const { call, tokenFor } = await serve(t);
  const alex = await tokenFor("alex");
  assert.notEqual((await call("POST", "/api/sessions/s1/browser/focus", { cookie: true })).status, 200, "nothing in Chrome yet");
  await call("POST", "/api/sessions/s1/browser/open", { agent: "s1", body: { url: "https://x.com/", browser: "chrome" } });
  await call("GET", "/api/extension/handovers/next", { token: alex });
  assert.equal((await call("POST", "/api/sessions/s1/browser/focus", { agent: "s1" })).status, 403);
  assert.equal((await call("POST", "/api/sessions/s1/browser/focus", { cookie: true })).body.focused, true);
  const next = await call("GET", "/api/extension/lend/s1/next", { token: alex });
  assert.equal(next.body.action.type, "focus");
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

test("routes: the founder, away from the PC, allows from Noyau the site the agent waits for in their Chrome", async (t) => {
  const { call, tokenFor } = await serve(t);
  const alex = await tokenFor("alex");
  await call("POST", "/api/sessions/s1/browser/open", { agent: "s1", body: { url: "https://x.com/i/flow/signup", browser: "chrome" } });
  await call("GET", "/api/extension/handovers/next", { token: alex });
  const reading = call("GET", "/api/sessions/s1/browser/read", { agent: "s1" });
  const next = await call("GET", "/api/extension/lend/s1/next", { token: alex });
  assert.equal(next.body.action.type, "read");
  await call("POST", "/api/extension/lend/s1/result", { token: alex, body: { id: next.body.action.id, ok: false, code: "needs-approval", site: "https://x.com" } });
  const refused = await reading;
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /allows it from Noyau/);
  assert.equal((await call("POST", "/api/sessions/s1/browser/allow", { agent: "s1", body: { site: "https://x.com" } })).status, 403, "never the agent");
  assert.equal((await call("POST", "/api/sessions/s1/browser/allow", { cookie: true, body: { site: "https://evil.example" } })).status, 409, "only the waiting site");
  const allowed = await call("POST", "/api/sessions/s1/browser/allow", { cookie: true, body: { site: "https://x.com" } });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.approval, null);
  const signal = await call("GET", "/api/extension/lend/s1/next", { token: alex });
  assert.deepEqual([signal.body.action.type, signal.body.action.site], ["allow", "https://x.com"]);
});

test("routes: an Allow is remembered per profile for every later lending, until removed", async (t) => {
  const { call, tokenFor, allowedSites, dir } = await serve(t);
  const alex = await tokenFor("alex");
  assert.deepEqual((await call("GET", "/api/extension/sites", { token: alex })).body, { sites: [], askFirst: false }, "agents open sites without an Allow by default");
  assert.equal((await call("POST", "/api/extension/sites", { token: alex, body: { site: "https://x.com/i/flow/signup" } })).body.added, true);
  assert.equal((await call("POST", "/api/extension/sites", { token: alex, body: { site: "https://x.com" } })).body.added, false, "once per site");
  assert.equal((await call("POST", "/api/extension/sites", { token: alex, body: { site: "javascript:alert(1)" } })).status, 400);
  assert.deepEqual((await call("GET", "/api/extension/sites", { token: alex })).body, { sites: ["https://x.com"], askFirst: false });
  assert.equal((await call("GET", "/api/extension/sites", { cookie: true })).status, 403, "the extension's own route");
  const sam = await tokenFor("sam");
  assert.deepEqual((await call("GET", "/api/extension/sites", { token: sam })).body, { sites: [], askFirst: false }, "per profile");
  assert.deepEqual(await allowedSites.setAskFirst("sam", true), { askFirst: true });
  assert.equal((await call("GET", "/api/extension/sites", { token: sam })).body.askFirst, true, "ask before a new site, per profile");
  assert.equal((await call("GET", "/api/extension/sites", { token: alex })).body.askFirst, false);
  const reloaded = new AllowedSites({ file: path.join(dir, "chrome-allowed-sites.json") });
  assert.deepEqual((await reloaded.list("alex")).map((entry) => entry.site), ["https://x.com"], "kept across restarts");
  assert.equal(await reloaded.askFirst("sam"), true, "the setting is kept across restarts");
  assert.deepEqual(await reloaded.list("sam"), [], "the setting is not a site");
  assert.deepEqual(await allowedSites.remove("alex", "https://x.com"), { site: "https://x.com", removed: true });
  assert.deepEqual((await call("GET", "/api/extension/sites", { token: alex })).body, { sites: [], askFirst: false });
});

test("routes: the extension reads the version in this Noyau's folder, to reload itself when behind", async (t) => {
  const { call, tokenFor } = await serve(t);
  const alex = await tokenFor("alex");
  const manifest = JSON.parse(await fs.readFile(new URL("../chrome-extension/manifest.json", import.meta.url), "utf8"));
  const reply = await call("GET", "/api/extension/version", { token: alex });
  assert.deepEqual([reply.status, reply.body], [200, { version: manifest.version }]);
  assert.equal((await call("GET", "/api/extension/version", { cookie: true })).status, 403, "extension only");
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

test("a paired browser last seen long ago is named, not counted on; one seen lately or listening is", async (t) => {
  let nowMs = Date.parse("2026-12-27T12:00:00Z");
  const old = { id: "t1", name: "Chrome on Linux", lastUsedAt: Date.parse("2026-12-26T09:30:00Z") };
  const tabs = new LentTabs({ now: () => nowMs, pairedTokens: () => ["t1"], pairedBrowsers: () => [old] });
  // The inbox timers do not hold the process open: this one does, for the short poll below.
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => { clearInterval(keepAlive); tabs.close(); });
  assert.deepEqual([tabs.extensionPaired("alex"), tabs.extensionReachable("alex")], [true, false]);
  assert.match(tabs.silentNotice("alex"), /^"Chrome on Linux" was last seen on 2026-12-26 09:30 UTC and is not answering/);
  for (const open of [() => tabs.request({ sessionId: "s1", profileId: "alex", url: "https://x.com" }), () => tabs.handover({ sessionId: "s1", profileId: "alex", url: "https://x.com" })]) {
    assert.throws(open, { code: "no-extension", message: tabs.silentNotice("alex") });
  }
  // A sleeping worker: stored use two minutes ago, nothing in memory (Noyau just restarted).
  old.lastUsedAt = nowMs - 2 * 60_000;
  assert.deepEqual([tabs.extensionReachable("alex"), tabs.silentNotice("alex")], [true, null]);
  nowMs += 2 * 60_000;
  assert.equal(tabs.extensionReachable("alex"), false);
  await tabs.inboxNext("t1", "alex", 1);
  assert.equal(tabs.extensionReachable("alex"), true);
});
