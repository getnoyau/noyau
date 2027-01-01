// SPDX-License-Identifier: AGPL-3.0-only
// A code goes from the project's own mailbox to the page of the sign-in just started, and nothing else leaves that mailbox.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { LentTab, codeSelector } from "../lent-tabs.js";
import { googleRoutes } from "../routes/google.js";
import { maskForAgent, rememberCode } from "../mission-browser/secret-mask.js";
import { missionBrowserRoutes } from "../routes/mission-browser.js";
import { closeServer, onTeardown } from "../test-support/teardown.js";
import { VaultService } from "../vault.js";
import { GoogleConnect } from "./google-connect.js";
import { GoogleTools } from "./google-tools.js";
import { SignInCodes } from "./sign-in-codes.js";

const MASTER = "test master password";
const LOGIN = "https://www.shop.example/accounts/login/";
const b64 = (text) => Buffer.from(text, "utf8").toString("base64url");
const mail = (over = {}) => ({ from: "Shop <security@mail.shop.example>", to: "brand@example.com", subject: "482913 is your Shop code", body: "Someone tried to log in.\nUse this code: 482913\nIf this wasn't you, reset your password.", verdict: "mx.google.com; dkim=pass header.i=@mail.shop.example; dmarc=pass (p=REJECT) header.from=mail.shop.example", agoMs: 0, ...over });

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sign-in-codes-"));
  onTeardown(t, () => fs.rm(dir, { recursive: true, force: true }));
  const state = { mails: [], isOn: true, page: { url: LOGIN }, queries: [] };
  const fetchFn = async (href) => {
    await new Promise((resolve) => { setTimeout(resolve, state.mailMs || 0); });
    const url = new URL(href);
    const id = /\/messages\/(\w+)$/.exec(url.pathname)?.[1];
    if (!id) { state.queries.push(url.searchParams.get("q")); return { ok: true, status: 200, json: async () => ({ messages: state.mails.map((_, index) => ({ id: `m${index}` })), resultSizeEstimate: state.mails.length }) }; }
    const item = state.mails[Number(id.slice(1))];
    const headers = [...(item.verdict ? [{ name: "Authentication-Results", value: item.verdict }] : []), ...(item.forged ? [{ name: "Authentication-Results", value: item.forged }] : []), { name: "From", value: item.from }, { name: "To", value: item.to }, { name: "Subject", value: item.subject }];
    return { ok: true, status: 200, json: async () => ({ id, internalDate: String(Date.now() - item.agoMs), snippet: item.body.slice(0, 80), payload: { mimeType: "text/plain", headers, body: { data: b64(item.body) } } }) };
  };
  const connect = await new GoogleConnect({ dir: path.join(dir, "google"), fetchFn }).load();
  connect.accessToken = async () => "token";
  connect.accounts.owner = { refreshSealed: "sealed", email: "brand@example.com", scopes: ["https://www.googleapis.com/auth/gmail.readonly"] };
  const tools = new GoogleTools({ connect, fetchFn, onApproval: () => {}, isUnattended: () => state.isOn });
  const signInCodes = new SignInCodes({ caller: (id) => tools.caller(id), mailboxOf: (...ids) => connect.mailboxOf(...ids) });
  const vault = new VaultService({ dataDir: dir, kdf: { N: 2 ** 10, r: 8, p: 1 } });
  const { token } = await vault.setup("p1", MASTER);
  await vault.save("p1", token, { service: "SHOP", url: "shop.example", username: "brand", values: { password: "pw-value-1", email: "Brand@example.com" } });
  await vault.save("p1", token, { service: "OTHER", url: "shop.example", values: { password: "pw-value-2", email: "someone@example.com" } });
  const tab = new LentTab({ sessionId: "agent-1", profileId: "owner", tokenId: "t1", url: LOGIN, title: "", now: Date.now, requested: true });
  const typed = [];
  tab.dispatch = ((dispatch) => (action) => { const done = dispatch.call(tab, action); if (action.type === "fill") typed.push([action.selector, action.text, action.host]); tab.complete(tab.take().id, action.type === "fill" && state.isNoField ? { ok: false, code: "not-found" } : { ok: true, page: { ...state.page } }); return done; })(tab.dispatch);
  onTeardown(t, () => tab.stop());
  const store = new Map([["agent-1", { profileId: "owner", projectId: "p1", name: "Atlas" }], ["agent-2", { profileId: "owner", projectId: "p1", name: "Nimbus" }]]);
  const app = express().use(express.json()).use((request, _response, next) => {
    const agent = request.get("x-agent");
    request.profile = { id: "owner" };
    if (agent) request.agentSessionId = agent; else if (request.get("x-key")) request.masterAuthenticated = true; else request.rawSessionToken = "login";
    next();
  });
  app.use(missionBrowserRoutes({ missionBrowsers: { get: () => null }, lentTabs: { get: () => tab, blockedPorts: [], handoverOf: () => null, refreshHandoverAsk: () => {} }, primaryProfileId: "owner", profileUploadDir: () => dir, sessionVisible: () => true, store, vault, vaultProject: (id) => id, signInCodes, isUnattended: () => state.isOn }));
  app.use(googleRoutes({ connect, tools, store, ownedProjects: () => [{ id: "p1", name: "Atlas" }] }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  onTeardown(t, () => closeServer(server));
  const call = async (method, url, body, headers = {}) => {
    const reply = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: reply.status, text: await reply.text() };
  };
  const as = (agent) => ({ "x-agent": agent });
  const signIn = (name = "SHOP") => call("POST", "/api/sessions/agent-1/browser/fill-secret", { generate: false, name, selector: "#pw" }, as("agent-1"));
  const fillCode = async (over = {}, agent = "agent-1") => { const reply = await call("POST", `/api/sessions/${agent}/browser/fill-code`, { name: "SHOP", selector: "#code", ...over }, as(agent)); assert.doesNotMatch(reply.text, /482913/, "the agent never gets the code"); return reply; };
  const choose = (projectIds, headers) => call("PUT", "/api/google/code-projects", { projectIds }, headers);
  return { state, call, as, signIn, fillCode, choose, typed, vault, connect };
}

test("the code of the sign-in just started is typed on the entry's site, once, and logged without its value", async (t) => {
  const { state, signIn, fillCode, choose, typed, vault } = await setup(t);
  assert.equal((await choose(["p1"])).status, 200);
  state.mails = [mail(), mail({ subject: "News from Shop", body: "Nothing to see" })];
  assert.match((await fillCode()).text, /Start the sign-in first/);
  assert.equal((await signIn()).status, 200);
  const done = await fillCode();
  assert.equal(done.status, 200, done.text);
  assert.deepEqual(typed.at(-1), [codeSelector("#code"), "482913", "www.shop.example"]);
  assert.match(state.queries[0], /^after:\d+ from:\(shop\.example\)$/);
  const [logged] = await vault.history("p1");
  assert.deepEqual([logged.action, logged.service, logged.site], ["browser-code", "SHOP", "www.shop.example"]);
  assert.ok(!JSON.stringify(await vault.history("p1")).includes("482913"));
  assert.match((await fillCode()).text, /Start the sign-in first/, "one code for one sign-in");
  await signIn();
  state.mailMs = 150;
  const both = await Promise.all([fillCode(), fillCode()]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409], "two requests at once type it once");
});

test("the agent cannot read back the code it had typed, for as long as it can serve", async (t) => {
  const { state, signIn, fillCode, choose } = await setup(t);
  await choose(["p1"]);
  state.mails = [mail()];
  await signIn();
  const page = { text: "Code 482913, or 482-913. Order 14829130, 771204", controls: [{ label: "482 913" }] };
  assert.equal((await fillCode()).status, 200);
  assert.deepEqual(maskForAgent("agent-1", page), { text: "Code [code hidden], or [code hidden]. Order 14829130, 771204", controls: [{ label: "[code hidden]" }] });
  assert.deepEqual(maskForAgent("agent-2", page), page, "only the agent it was typed for");
  rememberCode("agent-3", "482913", Date.now() - 31 * 60_000);
  assert.deepEqual(maskForAgent("agent-3", page), page, "a number like another once it has expired");
});

test("anything that does not match exactly types nothing", async (t) => {
  const { state, signIn, fillCode, choose, typed } = await setup(t);
  await choose(["p1"]);
  await signIn();
  const before = typed.length;
  const forged = "mx.google.com; dmarc=pass header.from=mail.shop.example";
  for (const [why, over] of Object.entries({
    "before the sign-in": { agoMs: 60_000 }, "another sender": { from: "Shop <security@evil.example>" }, "a look-alike": { from: "a@mail-shop.example" }, "shown name only": { from: '"security@mail.shop.example" <x@evil.example>' },
    "another recipient": { to: "someone@example.com" }, "not authenticated": { verdict: "" }, "failed check": { verdict: "mx.google.com; dmarc=fail header.from=mail.shop.example" },
    "a verdict of the sender's own": { verdict: "mx.google.com; dmarc=fail header.from=evil.example", forged }, "a verdict from elsewhere": { verdict: "evil.example; dmarc=pass header.from=mail.shop.example" },
    "a password reset": { subject: "Reset your password", body: "Your code: 482913" },
  })) {
    state.mails = [mail(over)];
    assert.equal((await fillCode()).status, 404, why);
  }
  state.mails = [mail(), mail({ subject: "Your code", body: "Your code: 771204" })];
  assert.match((await fillCode()).text, /Several codes/);
  state.mails = [mail()];
  state.page.url = "https://evil.example/login";
  assert.equal((await fillCode()).status, 403, "another page");
  state.page.url = LOGIN;
  assert.equal((await fillCode({ name: "OTHER" })).status, 409, "an entry that was not signed in");
  assert.equal((await fillCode({}, "agent-2")).status, 409, "another agent's sign-in");
  assert.equal((await fillCode({ selector: "" })).status, 400);
  state.isOn = false;
  assert.equal((await fillCode()).status, 403, "only under Full autonomy");
  assert.equal(typed.length, before);
});
