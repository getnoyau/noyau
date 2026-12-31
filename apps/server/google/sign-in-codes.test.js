// SPDX-License-Identifier: AGPL-3.0-only
// A code goes from the project's own mailbox to the page of the sign-in just started, and nothing else leaves that mailbox.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { ComputerTab } from "../computer-tab.js";
import { LentTab, codeSelector } from "../lent-tabs.js";
import { googleRoutes } from "../routes/google.js";
import { maskForAgent, rememberCode } from "../mission-browser/secret-mask.js";
import { missionBrowserRoutes } from "../routes/mission-browser.js";
import { closeServer, onTeardown } from "../test-support/teardown.js";
import { VaultService } from "../vault.js";
import { GoogleConnect } from "./google-connect.js";
import { GoogleTools } from "./google-tools.js";
import { SignInCodes, codeIn, isSecurityMail } from "./sign-in-codes.js";

const MASTER = "test master password";
const LOGIN = "https://www.shop.example/accounts/login/";
const b64 = (text) => Buffer.from(text, "utf8").toString("base64url");
const mail = (over = {}) => ({ from: "Shop <security@mail.shop.example>", to: "brand@example.com", subject: "482913 is your Shop code", body: "Someone tried to log in.\nUse this code: 482913\nIf this wasn't you, reset your password.", verdict: "mx.google.com; dkim=pass header.i=@mail.shop.example; dmarc=pass (p=REJECT) header.from=mail.shop.example", agoMs: 0, ...over });

test("codeIn: one code or nothing", () => {
  for (const [subject, body, code] of [
    ["Your code", "123456", "123456"], ["", "Your code is 123 456.", "123456"], ["", "G-204817 is your Google verification code", "204817"], ["Code: 4821", "Sent in 2026", "4821"],
    ["Your code", "123456 or 123456", "123456"], ["Your code: 551204", "1601 Example Road, CA 94025", "551204"], ["Votre code de vérification", "Le code : 77120345", "77120345"],
    ["Your code", "123456 or 654321", null], ["Receipt", "Order 123456", null], ["Your code", "Click https://shop.example/c/123456", null], ["Your code", "none", null], ["Your code", "$123456 paid", null], ["Your code", "Call +33 612345678", null],
  ]) assert.equal(codeIn(subject, body), code, `${subject} | ${body}`);
});

test("isSecurityMail: codes, links, resets and alerts, in four languages; ordinary mail stays", () => {
  for (const text of ["482913 is your Shop code", "Your verification code", "New sign-in from Chrome", "Reset your password", "Votre code de connexion", "Réinitialisez votre mot de passe", "Tu código de verificación", "Ihr Bestätigungscode", "Security alert: new login"]) assert.ok(isSecurityMail(text), text);
  for (const text of ["Invoice 482913", "Your order has shipped", "Meeting tomorrow", "Re: the source code of the page", "Newsletter: five ideas"]) assert.ok(!isSecurityMail(text), text);
});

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

test("a field that is not one line gets no code, and the sign-in can go on", async (t) => {
  const { state, signIn, fillCode, choose, typed } = await setup(t);
  await choose(["p1"]);
  state.mails = [mail()];
  await signIn();
  const before = typed.length;
  assert.equal((await fillCode({ selector: "*), textarea, :is(*" })).status, 403, "a selector that would escape the condition");
  assert.equal(typed.length, before);
  state.isNoField = true;
  const refused = await fillCode({ selector: "#comment" });
  assert.equal(refused.status, 403);
  assert.match(refused.text, /field of one line only/);
  state.isNoField = false;
  assert.equal((await fillCode()).status, 200);
  const screen = new ComputerTab({ sessionId: "agent-1", profileId: "owner", url: LOGIN, now: Date.now, screenControl: { get: () => null, acquire: async () => ({ controller: "agent", isFieldProven: async () => false, act: async () => assert.fail("the screen is not touched"), fillSecretAt: async () => assert.fail("nothing is typed") }) } });
  await assert.rejects(screen.typeSecret("agent", "Code", "482913", { isCode: true }), /cannot tell a code field from a comment box/);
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

test("a network that writes from another domain of its own is looked for there too", async () => {
  const asked = [];
  const codes = new SignInCodes({ caller: () => async (_url, { query }) => { asked.push(query.q); return { messages: [] }; }, mailboxOf: () => "brand@example.com" });
  await assert.rejects(codes.find({ profileId: "owner", projectId: "p1", entry: { url: "instagram.com", addresses: ["brand@example.com"] }, sinceMs: Date.now() }), /No code has arrived/);
  assert.match(asked[0], /from:\(instagram\.com OR facebookmail\.com\)$/);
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

test("the owner chooses the mailbox, for their own projects and this address only", async (t) => {
  const { state, signIn, fillCode, choose, as, connect } = await setup(t);
  state.mails = [mail()];
  await signIn();
  assert.match((await fillCode()).text, /No mailbox is chosen/, "off until chosen");
  assert.deepEqual(state.queries, [], "nothing was read");
  for (const headers of [as("agent-1"), { "x-key": "1" }, { "x-noyau-caller": "agent-1" }]) assert.equal((await choose(["p1"], headers)).status, 403);
  assert.equal((await choose(["p1", "someone-elses"])).status, 403);
  await choose(["p1"]);
  assert.equal(connect.mailboxOf("owner", "p1"), "brand@example.com");
  assert.equal(connect.mailboxOf("owner", "p2"), null);
  connect.accounts.owner.email = "private@example.com";
  assert.equal(connect.mailboxOf("owner", "p1"), null, "another account linked since: chosen again");
});

test("under Full autonomy an agent's own Gmail tools keep codes, links and alerts from it, and the rest works", async (t) => {
  const { state, call, as } = await setup(t);
  state.mails = [mail(), mail({ from: "Lea <lea@example.com>", subject: "Lunch", body: "Tomorrow?" })];
  const search = async (agent) => JSON.parse((await call("POST", "/api/google/tools/gmail_search", { arguments: { query: "x" } }, agent && as(agent))).text).result;
  const read = (id, agent) => call("POST", "/api/google/tools/gmail_read", { arguments: { id } }, agent && as(agent));
  const found = await search("agent-1");
  assert.deepEqual([found.messages.map((item) => item.subject), found.total, found.withheld], [["Lunch"], 1, 1]);
  const refused = await read("m0", "agent-1");
  assert.equal(refused.status, 403);
  assert.doesNotMatch(refused.text, /482913/);
  assert.equal((await read("m1", "agent-1")).status, 200);
  assert.equal((await read("m0")).status, 200, "the person's own call");
  state.isOn = false;
  assert.equal((await search("agent-1")).messages.length, 2);
  assert.equal((await read("m0", "agent-1")).status, 200, "as before in the other modes");
});
