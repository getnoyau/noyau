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
import { credentialEntry } from "./secrets.js";
import { missionBrowserRoutes } from "../routes/mission-browser.js";
import { LentTab } from "../lent-tabs.js";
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
