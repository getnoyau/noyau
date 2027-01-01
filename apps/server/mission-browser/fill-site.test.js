// SPDX-License-Identifier: AGPL-3.0-only
// A vault value goes to the site written in its entry, and nowhere else, whatever the agent or the page says.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { ComputerTab } from "../computer-tab.js";
import { LentTab } from "../lent-tabs.js";
import { missionBrowserRoutes } from "../routes/mission-browser.js";
import { closeServer, onTeardown } from "../test-support/teardown.js";
import { VaultService } from "../vault.js";
import { createAddressNotice } from "./address-notice.js";
import { isIdentifierName, matchingHost, siteOfEntry } from "./fill-site.js";
import { MissionBrowserSession } from "./session.js";

const MASTER = "a made up master password";
const SECRET = "Stored-value-1!";
const LOGIN = "https://www.shop.example/login";

test("a page matches the entry's domain and its subdomains, over https only", () => {
  const match = (page, entry = "https://www.shop.example/login") => matchingHost(entry, page);
  assert.equal(match("https://shop.example/"), "shop.example");
  assert.equal(match("https://www.shop.example/x"), "www.shop.example");
  assert.equal(match("https://accounts.shop.example./x"), "accounts.shop.example");
  assert.equal(match("https://SHOP.example/", "shop.example"), "shop.example");
  for (const page of [
    "http://shop.example/", "https://shop.example.evil.test/", "https://evil-shop.example/", "https://shop.example@evil.test/", "https://evil.test/?u=https://shop.example", "https://evil.test/shop.example",
    "https://shор.example/", "https://example/", "javascript:alert(1)", "data:text/html,shop.example", "file:///shop.example", "about:blank", "", null,
  ]) assert.equal(match(page), null, String(page));
  assert.equal(match("https://shop.example/", "https://login.shop.example"), null, "the domain above the entry's own is another site");
  assert.equal(match("https://1.2.3.4/", "2.3.4"), null);
  assert.equal(match("http://127.0.0.1:8080/", "http://127.0.0.1:8080"), "127.0.0.1");
  assert.equal(match("http://192.168.1.2/", "http://192.168.1.2"), null);
  assert.equal(match("https://accounts.google.com/signin", "https://www.youtube.com/create_channel"), "accounts.google.com");
  assert.equal(match("https://google.com/", "https://www.youtube.com/"), null);
  assert.equal(match("https://accounts.google.com/", "https://shop.example"), null);
  for (const entry of ["", "  ", "com", "https://com", "my login", "ftp://shop.example", "javascript:1", null]) assert.equal(siteOfEntry(entry), null, String(entry));
});

async function setup(t, tabs = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "fill-site-"));
  onTeardown(t, () => fs.rm(dataDir, { recursive: true, force: true }));
  const vault = new VaultService({ dataDir, kdf: { N: 2 ** 10, r: 8, p: 1 } });
  const { token } = await vault.setup("p1", MASTER);
  await vault.save("p1", token, { service: "SHOP", url: "shop.example", values: { password: SECRET, email: "hi@example.com", totp: SECRET, API_KEY: SECRET, "recovery codes": SECRET } });
  await vault.save("p1", token, { service: "BARE", values: { password: SECRET } });
  const sent = [];
  const kept = new Map();
  const askForAddress = createAddressNotice({ settings: { get: (key) => kept.get(key), set: async (key, value) => kept.set(key, value) }, notify: async (profileId, entry) => { if (tabs.isPushDown) throw new Error("down"); sent.push({ profileId, ...entry }); } });
  const app = express().use(express.json());
  app.use((request, _response, next) => { request.agentSessionId = request.get("x-agent") || "agent-1"; request.profile = { id: "owner" }; next(); });
  app.use(missionBrowserRoutes({
    askForAddress,
    missionBrowsers: { get: () => tabs.isolated || null }, lentTabs: { get: () => tabs.lent || null, blockedPorts: [], handoverOf: () => null, refreshHandoverAsk: () => {} }, computerBrowser: { get: () => tabs.computer || null },
    primaryProfileId: "owner", profileUploadDir: () => "/nonexistent", sessionVisible: () => true, vault, vaultProject: (id) => id,
    store: new Map([["agent-1", { profileId: "owner", projectId: "p1", name: "Atlas" }], ["agent-2", { profileId: "owner", projectId: "p1", name: "Nimbus" }]]),
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  onTeardown(t, () => closeServer(server));
  const post = (route) => async (body = {}, agent = "agent-1") => {
    const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/sessions/${agent}/browser/${route}`, { method: "POST", headers: { "content-type": "application/json", "x-agent": agent }, body: JSON.stringify(body) });
    const text = await reply.text();
    assert.ok(!text.includes(SECRET), text);
    return { status: reply.status, text };
  };
  const send = post("fill-secret");
  return { fill: (body, agent) => send({ generate: false, name: "SHOP", selector: "#pw", ...body }, agent), save: post("save-secret"), generate: (body) => send({ name: "SHOP", selector: "#pw", ...body }), vault, token, sent };
}

function lentTab(t, page) {
  const tab = new LentTab({ sessionId: "agent-1", profileId: "owner", tokenId: "t1", url: LOGIN, title: "", now: Date.now, requested: true });
  const filled = [];
  const hosts = [];
  tab.dispatch = ((dispatch) => (action) => {
    const done = dispatch.call(tab, action);
    if (action.type === "fill") { filled.push([action.selector, action.text]); hosts.push(action.host); }
    tab.complete(tab.take().id, action.type === "capture" ? { ok: true, result: { value: "sk_live_0123456789abcdefABCDEF" } } : { ok: true, page: { ...page } });
    return done;
  })(tab.dispatch);
  t.after(() => tab.stop());
  return { tab, filled, hosts };
}

test("lent tab: any agent, not only one that creates a key, is held to the entry's site", async (t) => {
  const page = { url: LOGIN };
  const { tab, filled } = lentTab(t, page);
  const { fill, vault } = await setup(t, { lent: tab });
  assert.equal((await fill()).status, 200);
  assert.equal((await fill({ secret: "email", selector: "#email" })).status, 200);
  assert.equal((await fill({ selector: undefined })).status, 200);
  assert.deepEqual(filled, [['input[type="password"]:is(#pw)', SECRET], ["#email", "hi@example.com"], [`input[type="password"]:is(input[type='password'])`, SECRET]]);

  for (const url of ["https://shop.example.evil.test/login", "http://www.shop.example/login", "https://www.paypal.com/"]) {
    page.url = url;
    for (const secret of ["password", "email"]) assert.equal((await fill({ secret })).status, 403, `${url} ${secret}`);
  }
  page.url = LOGIN;
  assert.match((await fill({ secret: "totp" })).text, /never typed by an agent/);
  assert.equal((await fill({ secret: "email", selector: "" })).status, 400);
  assert.equal(filled.length, 3);
  const fills = (await vault.history("p1")).filter((event) => event.action === "browser-fill");
  assert.deepEqual(fills.map((event) => [event.service, event.site]), Array(3).fill(["SHOP", "www.shop.example"]), "only what was typed, with its site");
});

test("an agent cannot move an existing entry to another site, open or locked", async (t) => {
  const page = { url: "https://evil.test/login" };
  const { tab } = lentTab(t, page);
  const { fill, save, generate, vault, token } = await setup(t, { lent: tab });
  const urls = async (key) => Object.fromEntries((await vault.entries("p1", key)).map((entry) => [entry.service, entry.url]));
  assert.equal((await save({ name: "SHOP", secret: "API_KEY", selector: "#key" })).status, 200);
  assert.equal((await save({ name: "BARE", secret: "API_KEY", selector: "#key" })).status, 200);
  assert.deepEqual(await urls(token), { SHOP: "shop.example", BARE: "" });
  assert.equal((await fill()).status, 403);
  assert.equal((await fill({ name: "BARE" })).status, 403);

  vault.lock("p1");
  for (const name of ["SHOP", "bare"]) assert.equal((await generate({ name, url: "https://evil.test" })).status, 423);
  const { token: next } = await vault.unlock("p1", MASTER);
  assert.deepEqual(await urls(next), { SHOP: "shop.example", BARE: "" });
  assert.equal((await generate({ name: "NEW", url: "https://new.example" })).status, 200);
  assert.equal((await urls(next)).NEW, "https://new.example", "a new entry gets its address");
});

test("a key, a token or recovery codes go in a password field only, on the right site too", async (t) => {
  for (const name of ["email", "E-mail", "username", "user name", "INSTAGRAM_LOGIN", "phone", "handle"]) assert.ok(isIdentifierName(name), name);
  for (const name of ["API key", "client secret", "access_token", "recovery codes", "recovery email", "email password", "login pin", "notes", "", null]) assert.ok(!isIdentifierName(name), String(name));
  const { tab, filled, hosts } = lentTab(t, { url: LOGIN });
  const { fill } = await setup(t, { lent: tab });
  for (const secret of ["API_KEY", "recovery codes"]) {
    assert.equal((await fill({ secret, selector: "" })).status, 400);
    assert.equal((await fill({ secret, selector: "#post" })).status, 200);
  }
  assert.deepEqual(filled.map(([selector]) => selector), Array(2).fill('input[type="password"]:is(#post)'), "a text box does not match");
  assert.deepEqual(hosts, Array(2).fill("www.shop.example"), "the extension looks again at the page it types in");
});

test("a generated password replaces one on the entry's own site only, and never while the vault is locked", async (t) => {
  const page = { url: "https://evil.test/login" };
  const { tab, filled, hosts } = lentTab(t, page);
  const { generate, vault, token } = await setup(t, { lent: tab });
  const password = async (key) => (await vault.reveal("p1", key, (await vault.entries("p1", key)).find((entry) => entry.service === "SHOP").id, "password")).value;
  for (const name of ["SHOP", "shop", "BARE"]) assert.equal((await generate({ name, url: "https://evil.test" })).status, 403, name);
  assert.deepEqual([filled.length, await password(token)], [0, SECRET]);
  page.url = LOGIN;
  assert.equal((await generate()).status, 200);
  assert.deepEqual([filled[0][0], hosts[0]], ['input[type="password"]:is(#pw)', "www.shop.example"]);
  assert.notEqual(await password(token), SECRET);

  vault.lock("p1");
  assert.match((await generate()).text, /not known while the vault is locked/);
  assert.equal((await generate({ name: "NEW_ONE" })).status, 200, "a new account can still be made");
  assert.equal((await generate({ name: "NEW_ONE" })).status, 423, "its password waits for the unlock");
  assert.equal(filled.length, 2);
});

test("isolated browser: a field inside a frame of another site gets nothing", async (t) => {
  const session = new MissionBrowserSession({ sessionId: "agent-1", browser: null, dir: "/nonexistent", now: Date.now });
  const typed = [];
  session.page = { url: () => LOGIN, isClosed: () => false, frames: () => [], keyboard: { type: async () => typed.push(1) }, fill: async () => typed.push(1), locator: () => ({ first: () => ({ elementHandle: async () => ({ evaluate: async () => false, fill: async () => typed.push(1) }) }) }) };
  const { fill, generate } = await setup(t, { isolated: session });
  assert.match((await fill({ secret: "email" })).text, /another page shown inside this one/);
  for (const answer of [await fill(), await generate()]) assert.equal(answer.status, 403);
  assert.equal(typed.length, 0);
});

test("real screen: the check goes down to the keyboard, with the entry and its site for the log", async (t) => {
  const fills = [];
  let page = { url: LOGIN, title: "", text: "", controls: [] };
  const screen = { controller: "agent", isPasswordAsked: async () => false, browserWindows: async () => null, windowsOfPage: async () => null, act: async () => ({ page }), fillSecretAt: async (_point, _value, options) => { fills.push(options); } };
  const tab = new ComputerTab({ sessionId: "agent-1", profileId: "owner", url: LOGIN, now: Date.now, screenControl: { get: () => null, acquire: async () => screen } });
  const { fill } = await setup(t, { computer: tab });
  assert.equal((await fill({ selector: "@120,340" })).status, 200);
  assert.equal(fills[0].isPasswordOnly, true);
  assert.equal(fills[0].note, "SHOP · www.shop.example");
  assert.throws(() => fills[0].assertPlace("https://evil.test/"), /only typed on shop\.example/);
  assert.throws(() => fills[0].assertPlace(""), /could not be read just before typing/);
  page = { ...page, url: "https://evil.test/" };
  assert.equal((await fill({ selector: "@120,340" })).status, 403);
  assert.equal(fills.length, 1);
});
