// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { MissionBrowsers } from "./manager.js";
import { MissionBrowserSession } from "./session.js";
import { credentialEntry, generatePassword, validEntryName } from "./secrets.js";
import { missionBrowserRoutes } from "../routes/mission-browser.js";
import { agentRouteAllowed } from "../agent-route-policy.js";
import { LentTab, LentTabs } from "../lent-tabs.js";
import { VaultService } from "../vault.js";
import { closeServer, onTeardown, removeTempDir } from "../test-support/teardown.js";

// A session without Chromium: the page records what it was asked to type, the CDP channel what it was sent.
function fakeSession({ sessionId = "own-agent", now = () => 1_700_000_000_000 } = {}) {
  const session = new MissionBrowserSession({ sessionId, browser: null, dir: "/nonexistent", now });
  const typed = [];
  const cdpCalls = [];
  session.page = {
    url: () => "https://signup.example/register",
    keyboard: { type: async (text) => typed.push({ text }) },
    fill: async (selector, text) => typed.push({ selector, text }),
    locator: (selector) => ({ first: () => ({ elementHandle: async () => ({ evaluate: async () => true, fill: async (text) => typed.push({ selector, text }) }) }) }),
    isClosed: () => false,
    evaluate: async () => ({ title: "Register", text: "Create your account", html: "" }),
    frames: () => [],
  };
  session.cdp = { send: async (method, params) => { cdpCalls.push({ method, params }); } };
  return { session, typed, cdpCalls };
}

async function tmpDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mission-handover-"));
  onTeardown(t, () => removeTempDir(dir));
  return dir;
}

test("generatePassword mixes every character class and respects the length bounds", () => {
  const password = generatePassword();
  assert.equal(password.length, 20);
  assert.match(password, /[a-z]/);
  assert.match(password, /[A-Z]/);
  assert.match(password, /[2-9]/);
  assert.match(password, /[!#$%&*+\-=?@_]/);
  assert.equal(generatePassword(4).length, 12);
  assert.equal(generatePassword(500).length, 64);
  assert.notEqual(generatePassword(), generatePassword());
  assert.equal(validEntryName("INSTAGRAM_GETNOYAU"), true);
  assert.equal(validEntryName("../etc"), false);
  assert.equal(validEntryName(""), false);
});

test("credentialEntry gives browser, playbooks and imports one vault shape", () => {
  assert.deepEqual(credentialEntry({ name: " INSTAGRAM_NOYAU ", email: "hi@example.com", url: "https://instagram.com", password: "s3cret", totp: "JBSWY3DP", recoveryCodes: "a1 b2", notes: "Main account" }), {
    service: "INSTAGRAM_NOYAU",
    username: "hi@example.com",
    url: "https://instagram.com",
    notes: "Main account",
    values: { password: "s3cret", email: "hi@example.com", totp: "JBSWY3DP", "recovery codes": "a1 b2" },
  });
  assert.deepEqual(credentialEntry({ name: "X", username: "noyau" }).values, {});
});

test("an ask hands the browser to the user and is answered when they hand it back", async () => {
  const { session } = fakeSession();
  const ask = session.requestUser("Solve the captcha");
  assert.equal(session.controller, "user");
  assert.equal(session.state().ask.reason, "Solve the captcha");
  assert.equal((await session.waitForAsk(ask.id, 5)).status, "pending");
  const waiting = session.waitForAsk(ask.id, 5000);
  session.noteVaultSave({ entry: "INSTAGRAM_NOYAU", secrets: ["password"] });
  session.setController("agent", { note: "Code was 4411" });
  assert.deepEqual(await waiting, { id: ask.id, status: "done", url: "https://signup.example/register", vaultSaved: [{ entry: "INSTAGRAM_NOYAU", secrets: ["password"] }], note: "Code was 4411" });
  assert.equal(session.state().ask, null);
  assert.equal((await session.waitForAsk(ask.id)).status, "done");
  assert.equal((await session.waitForAsk("ask-none-000000")).status, "unknown");
  assert.throws(() => session.requestUser("  "), /Say what/);

  const second = session.requestUser("Type the SMS code");
  const third = session.requestUser("Sign in instead");
  assert.equal((await session.waitForAsk(second.id)).status, "replaced");
  assert.equal(session.cancelAsk(third.id).status, "cancelled");
  assert.throws(() => session.cancelAsk(third.id), /No such question/);
});

test("fill-secret types a generated password the agent never receives and keeps a prefilled draft", async () => {
  const { session, typed } = fakeSession();
  await assert.rejects(session.fillSecret("agent", { name: "bad/name" }), /entry a name/);
  const result = await session.fillSecret("agent", { name: "INSTAGRAM_GETNOYAU", username: "getnoyau", email: "hi@example.com", selector: "#password" });
  assert.deepEqual(result, { name: "INSTAGRAM_GETNOYAU", filled: true });
  assert.equal(typed[0].selector, "#password");
  assert.equal(typed[0].text, session.draftPassword().value);
  assert.equal(typed[0].text.length, 20);
  const draft = session.state().vaultDraft;
  assert.equal(draft.name, "INSTAGRAM_GETNOYAU");
  assert.equal(draft.url, "https://signup.example/register");
  assert.equal(draft.hasPassword, true);
  assert.ok(!JSON.stringify(session.state()).includes(typed[0].text), "the password stays out of the state and step log");
  session.discardDraft();
  assert.equal(session.state().vaultDraft, null);
  assert.throws(() => session.draftPassword(), /Nothing/);
});

test("fill-secret saves a generated password to the vault before typing it, sealed while locked", async (t) => {
  const dir = await tmpDir(t);
  const vault = new VaultService({ dataDir: dir, kdf: { N: 2 ** 10, r: 8, p: 1 } });
  await vault.setup("p", "mot de passe maître solide");
  vault.lock("p");
  const { session, typed } = fakeSession();
  const order = [];
  const store = async (credential) => { order.push(typed.length ? "typed-first" : "saved-first"); return vault.deposit("p", credentialEntry(credential), { agent: "Nimbus" }); };
  const result = await session.fillSecret("agent", { name: "X_NOYAU", username: "noyau", email: "hi@example.com", selector: "#password" }, store);
  assert.deepEqual(result, { name: "X_NOYAU", filled: true, saved: true, pending: true });
  assert.deepEqual(order, ["saved-first"]);
  assert.equal(session.state().vaultDraft, null, "nothing left only in memory");
  assert.deepEqual(session.state().vaultSaved, { name: "X_NOYAU", pending: true, atMs: 1_700_000_000_000 });
  assert.throws(() => session.draftPassword(), /Nothing/);
  assert.ok(!(await fs.readFile(path.join(dir, "vault", "p.json"), "utf8")).includes(typed[0].text));
  assert.deepEqual((await vault.names("p")).entries.map((entry) => [entry.service, entry.secrets, entry.pending]), [["X_NOYAU", ["password", "email"], true]]);
  const { token } = await vault.unlock("p", "mot de passe maître solide");
  const [entry] = await vault.entries("p", token);
  assert.equal((await vault.reveal("p", token, entry.id, "password")).value, typed[0].text);
  assert.equal(entry.username, "noyau");

  // Unlocked: written straight in; a lent Chrome tab goes the same way.
  const tab = new LentTab({ sessionId: "s1", profileId: "alex", tokenId: "t1", url: "https://x.com/i/flow/signup", now: () => 5 });
  const fills = [];
  tab.dispatch = async (action) => { fills.push(action.text); };
  const lent = await tab.fillSecret("agent", { name: "X_BRAND" }, (credential) => vault.deposit("p", credentialEntry(credential)));
  assert.deepEqual(lent, { name: "X_BRAND", filled: true, saved: true, pending: false });
  const saved = (await vault.entries("p", token)).find((item) => item.service === "X_BRAND");
  assert.equal((await vault.reveal("p", token, saved.id, "password")).value, fills[0]);
  assert.equal(tab.state().vaultDraft, null);
  assert.equal(tab.state().vaultSaved.pending, false);
});

test("fill-secret falls back to the draft when the vault cannot take the entry", async () => {
  const { session, typed } = fakeSession();
  const result = await session.fillSecret("agent", { name: "X_NOYAU" }, async () => { throw new Error("The founder has not created the vault yet."); });
  assert.deepEqual(result, { name: "X_NOYAU", filled: true, saved: false, reason: "The founder has not created the vault yet." });
  assert.equal(session.draftPassword().value, typed[0].text);
  assert.equal(session.state().vaultDraft.name, "X_NOYAU");
  assert.equal(session.state().vaultSaved, null);
});

test("frames shrink to the widest watching screen and go back to full size for recordings", async () => {
  const { session, cdpCalls } = fakeSession();
  const offPhone = session.subscribe(() => {}, { maxWidthPx: 780 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(cdpCalls.at(-1), { method: "Page.startScreencast", params: { format: "jpeg", quality: 50, everyNthFrame: 1, maxWidth: 780, maxHeight: 488 } });
  const offDesktop = session.subscribe(() => {});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cdpCalls.at(-1).params.maxWidth, undefined);
  offDesktop();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cdpCalls.at(-1).params.maxWidth, 780);
  const count = cdpCalls.length;
  offPhone();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cdpCalls.at(-1).params.maxWidth, undefined);
  assert.ok(cdpCalls.length > count);
});

test("routes: the agent asks and fills, only the user hands back, reveals and saves to the vault", async (t) => {
  const dir = await tmpDir(t);
  const store = new Map([["own-agent", { profileId: "owner", projectId: "shop", name: "Atlas" }], ["loose-agent", { profileId: "owner" }]]);
  const missionBrowsers = new MissionBrowsers({ dataDir: dir, launch: async () => { throw new Error("not launched in this test"); } });
  onTeardown(t, () => missionBrowsers.closeAll());
  const { session, typed } = fakeSession();
  missionBrowsers.sessions.set("own-agent", session);
  missionBrowsers.sessions.set("loose-agent", fakeSession({ sessionId: "loose-agent" }).session);
  const notified = [];
  const saved = [];
  const deposits = [];
  const vault = {
    // Stands for a vault locked before it ever had an inbox: the draft remains the way to save.
    assertReplaceable: async () => false, deposit: async (scope, input, meta) => { deposits.push({ scope, input, meta }); throw Object.assign(new Error("Vault locked and not ready to take entries while locked: the founder must unlock it once."), { statusCode: 423 }); },
    entries: async (scope, token) => {
      if (token !== "ui-token") throw Object.assign(new Error("Vault session expired: unlock it again."), { statusCode: 423 });
      return [{ id: "entry-1", service: "instagram_getnoyau" }];
    },
    save: async (scope, token, input) => { saved.push({ scope, input }); return { id: input.id || "new" }; },
    useValue: async (scope, ref, consume) => { await consume("stored-pass"); return { service: ref.entry, secret: ref.name }; },
  };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.profile = { id: "owner" };
    if (request.get("x-agent")) request.agentSessionId = request.get("x-agent");
    next();
  });
  app.use(missionBrowserRoutes({ missionBrowsers, primaryProfileId: "owner", profileUploadDir: () => dir, sessionVisible: () => true, store, vault, vaultProject: (projectId) => `project-${projectId}`, notifyAsk: async (sessionId, ask) => notified.push({ sessionId, ask }) }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTeardown(t, () => closeServer(server));
  const base = `http://127.0.0.1:${server.address().port}/api/sessions`;
  const call = (url, { method = "GET", body, headers = {} } = {}) => fetch(`${base}${url}`, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined }).then(async (response) => ({ status: response.status, body: await response.json() }));
  const agent = { "x-agent": "own-agent" };

  assert.equal((await call("/own-agent/browser/ask", { method: "POST", body: { reason: "Solve it" } })).status, 403);
  const fill = await call("/own-agent/browser/fill-secret", { method: "POST", headers: agent, body: { name: "INSTAGRAM_GETNOYAU", email: "hi@example.com" } });
  assert.deepEqual(fill.body, { name: "INSTAGRAM_GETNOYAU", filled: true, saved: false, reason: "Vault locked and not ready to take entries while locked: the founder must unlock it once." });
  const generated = typed[0].text;
  assert.deepEqual([deposits[0].scope, deposits[0].input.service, deposits[0].input.values.password, deposits[0].meta.agent], ["project-shop", "INSTAGRAM_GETNOYAU", generated, "Atlas"]);
  assert.ok(!JSON.stringify(fill.body).includes(generated));
  assert.equal((await call("/own-agent/browser/vault-draft/password", { headers: agent })).status, 403);
  assert.equal((await call("/own-agent/browser/vault-draft/password")).body.value, generated);

  const asked = await call("/own-agent/browser/ask", { method: "POST", headers: agent, body: { reason: "Type the SMS code" } });
  assert.equal(asked.status, 200);
  assert.deepEqual(notified.map((item) => [item.sessionId, item.ask.reason]), [["own-agent", "Type the SMS code"]]);
  assert.equal((await call(`/own-agent/browser/ask/${asked.body.id}?waitMs=5`, { headers: agent })).body.status, "pending");
  assert.equal((await call("/own-agent/browser/action", { method: "POST", headers: agent, body: { type: "press", key: "Enter" } })).status, 409);
  assert.equal((await call("/own-agent/browser/control", { method: "POST", headers: agent, body: { controller: "agent" } })).status, 403);

  assert.equal((await call("/own-agent/browser/vault", { method: "POST", headers: { "x-noyau-vault": "wrong" }, body: { name: "INSTAGRAM_GETNOYAU" } })).status, 423);
  assert.equal((await call("/own-agent/browser/vault", { method: "POST", headers: { ...agent, "x-noyau-vault": "ui-token" }, body: { name: "X" } })).status, 403);
  assert.equal((await call("/loose-agent/browser/vault", { method: "POST", headers: { "x-noyau-vault": "ui-token" }, body: { name: "X", password: "p" } })).status, 400);
  const stored = await call("/own-agent/browser/vault", { method: "POST", headers: { "x-noyau-vault": "ui-token" }, body: { name: "INSTAGRAM_GETNOYAU", email: "hi@example.com", recoveryCodes: "11 22" } });
  assert.deepEqual(stored.body, { entry: "INSTAGRAM_GETNOYAU", secrets: ["password", "email", "recovery codes"] });
  assert.equal(saved[0].scope, "project-shop");
  assert.equal(saved[0].input.id, "entry-1", "an entry of the same name is updated, not duplicated");
  assert.equal(saved[0].input.values.password, generated);
  assert.equal(session.state().vaultDraft, null);

  const waiting = call(`/own-agent/browser/ask/${asked.body.id}`, { headers: agent });
  await call("/own-agent/browser/control", { method: "POST", body: { controller: "agent", note: "Done" } });
  const outcome = (await waiting).body;
  assert.equal(outcome.status, "done");
  assert.equal(outcome.note, "Done");
  assert.deepEqual(outcome.vaultSaved, [{ entry: "INSTAGRAM_GETNOYAU", secrets: ["password", "email", "recovery codes"] }]);
  assert.ok(!JSON.stringify(outcome).includes(generated));

  const fromVault = await call("/own-agent/browser/fill-secret", { method: "POST", headers: agent, body: { name: "INSTAGRAM_GETNOYAU", generate: false } });
  assert.deepEqual(fromVault.body, { name: "INSTAGRAM_GETNOYAU", secret: "password", filled: true });
  assert.equal(typed.at(-1).text, "stored-pass");
  assert.ok(!session.steps.some((step) => JSON.stringify(step).includes("stored-pass")));
});

test("an ask answered from the user's Chrome reaches the waiting agent; one it withdraws leaves the hand-over", async (t) => {
  const dir = await tmpDir(t);
  const store = new Map([["own-agent", { profileId: "owner", name: "Atlas" }]]);
  const missionBrowsers = new MissionBrowsers({ dataDir: dir, launch: async () => { throw new Error("not launched in this test"); } });
  onTeardown(t, () => missionBrowsers.closeAll());
  missionBrowsers.sessions.set("own-agent", fakeSession().session);
  const lentTabs = new LentTabs({ pairedTokens: () => ["t1"] });
  onTeardown(t, () => lentTabs.close());
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.profile = { id: "owner" };
    if (request.get("x-agent")) request.agentSessionId = request.get("x-agent");
    next();
  });
  app.use(missionBrowserRoutes({ missionBrowsers, lentTabs, primaryProfileId: "owner", profileUploadDir: () => dir, sessionVisible: () => true, store }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTeardown(t, () => closeServer(server));
  const base = `http://127.0.0.1:${server.address().port}/api/sessions/own-agent/browser`;
  const call = (url, { method = "GET", body, headers = {} } = {}) => fetch(`${base}${url}`, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined }).then(async (response) => ({ status: response.status, body: await response.json() }));
  const agent = { "x-agent": "own-agent" };

  const asked = (await call("/ask", { method: "POST", headers: agent, body: { reason: "Click Authorize on npm" } })).body;
  assert.equal((await call("/handover", { method: "POST", body: { url: "https://www.npmjs.com/login" } })).status, 200);
  assert.equal((await call("/handover")).body.state.ask.id, asked.id, "the phone shows the agent's question while driving their Chrome");
  // The CLI keeps long-polling its ask during the hand-over: the agent's own browser still answers it.
  assert.equal((await call(`/ask/${asked.id}?waitMs=5`, { headers: agent })).body.status, "pending");
  const waiting = call(`/ask/${asked.id}`, { headers: agent });
  const handedBack = await call("/handover/control", { method: "POST", body: { controller: "agent", note: "Authorized" } });
  assert.equal(handedBack.body.ended, true);
  const outcome = (await waiting).body;
  assert.deepEqual([outcome.status, outcome.note, outcome.inUserChrome], ["done", "Authorized", true]);
  assert.equal(missionBrowsers.get("own-agent").controller, "agent");

  const second = (await call("/ask", { method: "POST", headers: agent, body: { reason: "Click Authorize again" } })).body;
  await call("/handover", { method: "POST", body: { url: "https://www.npmjs.com/login" } });
  const events = [];
  lentTabs.handoverOf("own-agent").subscribe((event, payload) => events.push({ event, payload }));
  assert.equal((await call(`/ask/${second.id}`, { method: "DELETE", headers: agent })).body.status, "cancelled");
  const state = (await call("/handover")).body.state;
  assert.deepEqual([state.ask, state.askWithdrawn], [null, true], "the user learns the agent stopped waiting");
  assert.ok(events.some(({ event, payload }) => event === "state" && payload.askWithdrawn), "pushed to the watching phone at once");
});

test("agent route policy lets the agent ask, wait, cancel and fill, never hand back or read the draft", () => {
  assert.equal(agentRouteAllowed("POST", "/api/sessions/a1/browser/ask"), true);
  assert.equal(agentRouteAllowed("GET", "/api/sessions/a1/browser/ask/ask-x-0a0b0c"), true);
  assert.equal(agentRouteAllowed("DELETE", "/api/sessions/a1/browser/ask/ask-x-0a0b0c"), true);
  assert.equal(agentRouteAllowed("POST", "/api/sessions/a1/browser/fill-secret"), true);
  assert.equal(agentRouteAllowed("POST", "/api/sessions/a1/browser/control"), false);
  assert.equal(agentRouteAllowed("GET", "/api/sessions/a1/browser/vault-draft/password"), false);
  assert.equal(agentRouteAllowed("POST", "/api/sessions/a1/browser/vault"), false);
});

test("upload: only the agent, only an image inside its working folder, into a file field or through the picker", async (t) => {
  const dir = await tmpDir(t);
  const work = path.join(dir, "work");
  await fs.mkdir(path.join(work, ".noyau/social/x"), { recursive: true });
  await fs.writeFile(path.join(work, ".noyau/social/x/x-avatar.png"), "png");
  await fs.writeFile(path.join(work, "notes.txt"), "secret");
  await fs.writeFile(path.join(dir, "outside.png"), "png");
  await fs.symlink(path.join(dir, "outside.png"), path.join(work, "link.png"));
  const store = new Map([["own-agent", { profileId: "owner", projectId: "shop", cwd: work }]]);
  const missionBrowsers = new MissionBrowsers({ dataDir: dir, launch: async () => { throw new Error("not launched in this test"); } });
  onTeardown(t, () => missionBrowsers.closeAll());
  const { session } = fakeSession();
  const uploads = [];
  Object.assign(session.page, {
    $eval: async (selector) => selector === "#file",
    setInputFiles: async (selector, file) => uploads.push({ selector, file }),
    click: async () => {},
    waitForEvent: async () => ({ setFiles: async (file) => uploads.push({ picker: true, file }) }),
  });
  missionBrowsers.sessions.set("own-agent", session);
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: "owner" }; if (request.get("x-agent")) request.agentSessionId = request.get("x-agent"); next(); });
  app.use(missionBrowserRoutes({ missionBrowsers, primaryProfileId: "owner", profileUploadDir: () => dir, sessionVisible: () => true, store }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTeardown(t, () => closeServer(server));
  const upload = (body, headers = { "x-agent": "own-agent" }) => fetch(`http://127.0.0.1:${server.address().port}/api/sessions/own-agent/browser/upload`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));

  assert.equal((await upload({ selector: "#file", file: ".noyau/social/x/x-avatar.png" }, {})).status, 403, "the user picks files in the page");
  const real = await fs.realpath(path.join(work, ".noyau/social/x/x-avatar.png"));
  const ok = await upload({ selector: "#file", file: ".noyau/social/x/x-avatar.png" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.step.file, "x-avatar.png");
  assert.deepEqual(uploads.at(-1), { selector: "#file", file: real });
  assert.equal((await upload({ selector: "button.change-photo", file: real })).status, 200);
  assert.deepEqual(uploads.at(-1), { picker: true, file: real });
  for (const file of ["notes.txt", "../outside.png", "link.png", "missing.png"]) assert.equal((await upload({ selector: "#file", file })).status, 400, file);
  assert.equal(uploads.length, 2);
  assert.equal(agentRouteAllowed("POST", "/api/sessions/a1/browser/upload"), true);
});

test("a browser waiting on the user survives the idle sweep, the agent check and the open-browser cap", async (t) => {
  const dir = await tmpDir(t);
  let nowMs = 1_700_000_000_000;
  const manager = new MissionBrowsers({ dataDir: dir, launch: async () => null, now: () => nowMs });
  onTeardown(t, () => clearInterval(manager.sweeper));
  const closed = [];
  const fake = (sessionId, extra = {}) => ({ sessionId, subscribers: new Map(), recording: null, ask: null, lastActiveAtMs: nowMs, close: async () => closed.push(sessionId), ...extra });
  manager.sessions.set("asking", fake("asking", { ask: { id: "ask-1-000000" } }));
  manager.sessions.set("idle", fake("idle"));
  nowMs += 16 * 60_000;
  await manager.sweep();
  assert.deepEqual(closed, ["idle"]);

  // An unreadable tmux (empty list) is not "every agent is gone".
  manager.sessions.set("other", fake("other"));
  await manager.forget(new Set());
  await manager.forget(null);
  assert.deepEqual(closed, ["idle"]);
  await manager.forget(new Set(["someone-else"]));
  assert.deepEqual(closed, ["idle", "other"]);
  assert.ok(manager.get("asking"));

  manager.sessions.set("fresh", fake("fresh", { lastActiveAtMs: nowMs + 1 }));
  manager.get("asking").lastActiveAtMs = 0;
  await manager.closeLeastRecent();
  assert.deepEqual(closed, ["idle", "other", "fresh"]);
});

test("back never leaves the mission on the blank page a session starts on", async () => {
  const { session, cdpCalls } = fakeSession();
  let history = { currentIndex: 1, entries: [{ url: "about:blank" }, { url: "https://www.npmjs.com/login" }] };
  const wentBack = [];
  session.cdp.send = async (method, params) => { cdpCalls.push({ method, params }); return method === "Page.getNavigationHistory" ? history : {}; };
  session.page.goBack = async () => wentBack.push(true);
  session.controller = "user";
  await assert.rejects(session.act("user", { type: "back" }), (error) => error.statusCode === 409 && /no earlier page/.test(error.message));
  assert.equal(session.state().canGoBack, false);
  assert.equal(wentBack.length, 0);

  history = { currentIndex: 2, entries: [{ url: "about:blank" }, { url: "https://www.npmjs.com/" }, { url: "https://www.npmjs.com/login" }] };
  await session.act("user", { type: "back" });
  assert.equal(wentBack.length, 1);
  assert.equal(session.state().canGoBack, true);
});

test("a new viewer gets a still frame at once when the screencast has painted nothing yet", async () => {
  const { session, cdpCalls } = fakeSession();
  session.cdp.send = async (method, params) => { cdpCalls.push({ method, params }); return method === "Page.captureScreenshot" ? { data: "c3RpbGw=" } : {}; };
  const events = [];
  session.subscribe((event, payload) => events.push({ event, payload }), { maxWidthPx: 640 });
  await new Promise((resolve) => setImmediate(resolve));
  const frame = events.find((item) => item.event === "frame");
  assert.ok(frame, "a frame reaches the viewer without waiting for a repaint");
  assert.deepEqual({ data: frame.payload.data, widthPx: frame.payload.widthPx, heightPx: frame.payload.heightPx }, { data: "c3RpbGw=", widthPx: 1280, heightPx: 800 });
  assert.equal(cdpCalls.find((call) => call.method === "Page.captureScreenshot").params.clip.scale, 0.5);
  assert.equal(session.lastFrame.data, "c3RpbGw=");
});

test("closing a browser the agent was waiting on tells viewers the ask was lost", async () => {
  const { session } = fakeSession();
  session.requestUser("Sign in to npm");
  const events = [];
  session.subscribers.set((event, payload) => events.push({ event, payload }), null);
  await session.close();
  assert.deepEqual(events.find((item) => item.event === "closed").payload, { hadAsk: true });
});
