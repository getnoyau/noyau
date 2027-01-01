// SPDX-License-Identifier: AGPL-3.0-only
// The vault login of an agent that creates a key, through the real route: typed on the page as it is now, in a password field only.
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import express from "express";
import { LentTab, passwordSelector } from "./lent-tabs.js";
import { ComputerTab } from "./computer-tab.js";
import { MissionBrowserSession } from "./mission-browser/session.js";
import { missionBrowserRoutes } from "./routes/mission-browser.js";
import { closeServer, onTeardown } from "./test-support/teardown.js";

const AGENT = "agent-1";
const SITE = "https://www.instagram.com/accounts/login/";
const PASSWORD = "pw-from-the-vault";

async function serve(t, { lent = null, isolated = null, isCreating = true }) {
  const used = [];
  const vault = { useValue: async (_scope, ref, consume) => { used.push(ref.name); await consume(PASSWORD); return { service: ref.entry, secret: ref.name }; } };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.agentSessionId = AGENT; request.profile = { id: "owner" }; next(); });
  app.use(missionBrowserRoutes({
    missionBrowsers: { get: () => isolated }, lentTabs: { get: () => lent, blockedPorts: [], handoverOf: () => null, refreshHandoverAsk: () => {} },
    primaryProfileId: "owner", profileUploadDir: () => "/nonexistent", sessionVisible: () => true, store: new Map([[AGENT, { profileId: "owner", projectId: "p1", name: "Atlas" }]]),
    vault, vaultProject: (id) => id, isCreatingKey: () => isCreating,
    fillRefusal: (_id, { url }) => (new URL(url).hostname === "www.instagram.com" ? null : `refused on ${new URL(url).hostname}`),
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  onTeardown(t, () => closeServer(server));
  const fill = async (body = {}) => {
    const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/sessions/${AGENT}/browser/fill-secret`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ generate: false, name: "INSTAGRAM_ATLAS", selector: "#password", ...body }) });
    const text = await reply.text();
    assert.ok(!text.includes(PASSWORD), text);
    return { status: reply.status, text };
  };
  return { fill, used };
}

// answer(action): what the extension replies to each action.
function lentTab(t, answer) {
  const tab = new LentTab({ sessionId: AGENT, profileId: "owner", tokenId: "t1", url: SITE, title: "", now: Date.now, requested: true });
  const actions = [];
  tab.dispatch = ((dispatch) => (action) => {
    const done = dispatch.call(tab, action);
    actions.push(action);
    tab.complete(tab.take().id, answer(action));
    return done;
  })(tab.dispatch);
  t.after(() => tab.stop());
  return { tab, actions };
}

test("a lent tab is read again before a login is typed: a page that moved, or cannot be read, gets nothing", async (t) => {
  let page = { url: SITE };
  let isReadable = true;
  const { tab, actions } = lentTab(t, (action) => (action.type === "read" && !isReadable ? { ok: false, code: "not-web" } : { ok: true, page }));
  const { fill, used } = await serve(t, { lent: tab });
  assert.equal((await fill()).status, 200);
  assert.deepEqual(actions.map((action) => action.type), ["read", "fill"]);

  // The last address known is still the network's own: only the new read tells.
  page = { url: "https://evil.example/login" };
  tab.url = SITE;
  const moved = await fill();
  assert.equal(moved.status, 403);
  assert.match(moved.text, /refused on evil\.example/);

  tab.url = SITE;
  page = {};
  assert.match((await fill()).text, /address of this page could not be read/);
  isReadable = false;
  assert.equal((await fill()).status, 409);
  assert.equal(actions.filter((action) => action.type === "fill").length, 1);
  assert.deepEqual(used, ["password"], "a refused login never leaves the vault");
});

test("a lent tab types the password in a password input only, held there by the selector itself", async (t) => {
  let code = null;
  const { tab, actions } = lentTab(t, (action) => (action.type === "fill" && code ? { ok: false, code } : { ok: true, page: { url: SITE } }));
  const { fill } = await serve(t, { lent: tab });
  assert.equal((await fill()).status, 200);
  assert.equal(actions.at(-1).selector, 'input[type="password"]:is(#password)');
  assert.equal((await fill({ selector: " " })).status, 400);
  code = "not-found";
  const refused = await fill({ selector: "textarea" });
  assert.equal(refused.status, 403);
  assert.match(refused.text, /not a password field/);
  code = null;
  assert.equal((await fill({ secret: "email", selector: "#email" })).status, 200);
  assert.equal(actions.at(-1).selector, "#email");

  for (const selector of ["*), textarea, :is(*", "a)", "(a", '[name=")"', '"', "a\\", "a /* b", "[a)]", "a{", "", "a\nb", "x".repeat(501)]) assert.throws(() => passwordSelector(selector), /not a password field/, selector);
  for (const selector of ["#\\:r1\\:", 'input[aria-label="Password (8+)"]', "form > div:nth-of-type(2) input", "[name='a]']"]) assert.equal(passwordSelector(selector), `input[type="password"]:is(${selector})`);
});

test("the isolated browser types the password in a password input only, and needs a selector", async (t) => {
  const session = new MissionBrowserSession({ sessionId: AGENT, browser: null, dir: "/nonexistent", now: Date.now });
  const typed = [];
  let isPassword = true;
  let failure = null;
  session.page = {
    url: () => SITE, isClosed: () => false, frames: () => [], keyboard: { type: async (text) => typed.push(["focused", text]) },
    fill: async (selector, text) => { typed.push([selector, text]); },
    locator: (selector) => ({ first: () => ({ elementHandle: async () => ({ evaluate: async (check) => (String(check).includes("password") ? isPassword : true), fill: async (text) => { if (failure) throw new Error(failure(text)); typed.push([selector, text]); } }) }) }),
  };
  const { fill, used } = await serve(t, { isolated: session });
  assert.equal((await fill({ selector: undefined })).status, 400, "never what happens to have the focus");
  assert.equal((await fill()).status, 200);
  isPassword = false;
  const refused = await fill({ selector: "#post" });
  assert.equal(refused.status, 403);
  assert.match(refused.text, /not a password field/);
  assert.deepEqual(typed, [["#password", PASSWORD]]);
  assert.deepEqual(used, ["password"]);

  // Playwright quotes the value in the error of a fill that fails.
  failure = (text) => `Timeout 30000ms exceeded. Call log: fill("${text}")`;
  const failed = await fill({ secret: "email", selector: "#email" });
  assert.equal(failed.status, 409, failed.text);
});

test("the founder's Chrome through the screen: nothing typed unless the address is read and a password field has the focus", async (t) => {
  const fills = [];
  let page = { url: SITE, title: "", text: "", controls: [] };
  const tab = new ComputerTab({ sessionId: AGENT, profileId: "owner", url: SITE, now: Date.now, screenControl: { get: () => null, acquire: async () => screen } });
  const screen = { controller: "agent", isPasswordAsked: async () => false, browserWindows: async () => null, windowsOfPage: async () => null, act: async () => ({ page }), fillSecretAt: async (point, _value, options) => { fills.push([point, options]); } };
  const { fill } = await serve(t, { lent: tab });
  assert.equal((await fill({ selector: "@120,340" })).status, 200);
  const [[point, { assertPlace, ...options }]] = fills;
  assert.deepEqual([point, options], [{ x: 120, y: 340 }, { isPasswordOnly: true, note: "INSTAGRAM_ATLAS · www.instagram.com" }]);
  assert.throws(() => assertPlace("https://evil.example/login"), /refused on evil\.example/);
  page = { note: "The accessibility service did not answer: use screenshots.", controls: [] };
  const unread = await fill({ selector: "@120,340" });
  assert.equal(unread.status, 409);
  assert.match(unread.text, /address of this page could not be read/);
  assert.equal(fills.length, 1);
});
