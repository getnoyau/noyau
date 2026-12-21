// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ComputerBrowser } from "./computer-tab.js";
import { ScreenControl } from "./screen-control/manager.js";

const AGENT = "noyau-agent-one";

function fakeDriver(page) {
  const driver = { calls: [], page, values: {} };
  const record = (name) => async (...args) => { driver.calls.push([name, ...args]); };
  return Object.assign(driver, {
    open: async () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false,
    capture: async () => ({ widthPx: 64, heightPx: 36, data: Buffer.alloc(64 * 36 * 4) }), pointer: async () => ({ x: 1, y: 1 }),
    move: record("move"), button: record("button"), wheel: record("wheel"), press: record("press"),
    type: async (text) => { driver.calls.push(["type", text]); },
    releaseAll: async () => {}, close: () => {}, isPasswordFocused: async () => false,
    windows: async () => [{ id: 1, title: "Create account - Google Chrome", app: "google-chrome", x: 0, y: 0, width: 1280, height: 800, isActive: true }],
    focusWindow: async () => true,
    readPage: async () => driver.page,
    readValueAt: async () => "AIza-the-key",
  });
}

async function setup(t, { master = true, allowed = true, available = true } = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "computer-tab-"));
  const driver = fakeDriver({
    title: "Create account - Google Chrome", url: "https://shop.example/signup", text: "Create your shop",
    controls: [
      { tag: "input", type: "text", label: "Email", x: 100, y: 200, width: 200, height: 24 },
      { tag: "input", type: "password", label: "Password", x: 100, y: 260, width: 200, height: 24 },
      { tag: "button", type: "", label: "Sign up", x: 100, y: 320, width: 100, height: 30 },
    ],
  });
  const state = { master, allowed, opened: [], notified: [] };
  const screenControl = new ScreenControl({
    dataDir, presenceCheckMs: 0, isEnabled: () => state.allowed, isMasterOn: () => state.master, canRequest: () => true,
    openPage: async (_id, url) => { state.opened.push(url); return new URL(url).origin; },
    pick: () => (available ? { driver, reason: null } : { driver: null, reason: "no-display" }),
  });
  const browser = new ComputerBrowser({ screenControl, notifyEnable: (id) => state.notified.push(id) });
  t.after(async () => { await screenControl.closeAll(); await fs.rm(dataDir, { recursive: true, force: true }); });
  return { driver, state, screenControl, browser };
}

test("with the option on, open goes to the founder's Chrome through the screen, with or without --chrome", async (t) => {
  const { browser, state, driver } = await setup(t);
  const opened = await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  assert.equal(opened.computer, true);
  assert.deepEqual(state.opened, ["https://shop.example/signup"]);
  assert.ok(browser.get(AGENT));
  const chrome = await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/two", browser: "chrome" } });
  assert.equal(chrome.computer, true);
  assert.equal(driver.calls.filter(([name]) => name === "button").length, 0, "opening a page presses nothing");
});

test("read shows the page's text and controls, click and type use their positions, a secret is never logged", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const tab = browser.get(AGENT);
  const page = await tab.read();
  assert.equal(page.title, "Create account - Google Chrome");
  assert.deepEqual(page.controls.map((control) => [control.tag, control.label, control.center]), [["input", "Email", { x: 100, y: 200 }], ["input", "Password", { x: 100, y: 260 }], ["button", "Sign up", { x: 100, y: 320 }]]);
  await tab.act("agent", { type: "click", selector: "@100,200" });
  await tab.act("agent", { type: "type", selector: "@100,200", text: "team@example.com" });
  assert.ok(driver.calls.some(([name, text]) => name === "type" && text === "team@example.com"));
  await assert.rejects(tab.act("agent", { type: "click", selector: "#email" }), /named by its position/);

  const stored = [];
  await tab.fillSecret("agent", { name: "SHOP_NOYAU", generate: true, selector: "@100,260" }, async (credential) => { stored.push(credential); });
  assert.equal(stored.length, 1);
  const typed = driver.calls.filter(([name]) => name === "type").map(([, text]) => text);
  assert.equal(typed.at(-1), stored[0].password, "the generated password was typed");
  assert.ok(!JSON.stringify(tab.screen.steps).includes(stored[0].password), "and is in no step of the log");
  assert.ok(!JSON.stringify(tab.state()).includes(stored[0].password));
});

test("a key the page shows goes to the vault and the agent only gets its name back", async (t) => {
  const { browser } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://console.example/keys" } });
  const saved = [];
  const reply = await browser.get(AGENT).captureSecret("agent", { name: "GOOGLE_NOYAU", secret: "API_KEY", selector: "@300,400" }, async (value) => { saved.push(value); return { service: "GOOGLE_NOYAU" }; });
  assert.deepEqual(saved, ["AIza-the-key"]);
  assert.deepEqual(reply, { name: "GOOGLE_NOYAU", secret: "API_KEY", saved: true, pending: false });
});

test("--isolated, an option that is off and a headless computer keep today's path", async (t) => {
  const on = await setup(t);
  assert.equal(await on.browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://a.example", browser: "isolated" } }), null);
  assert.equal(on.browser.get(AGENT), null);

  const off = await setup(t, { master: false });
  assert.equal(await off.browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://a.example", browser: "chrome" } }), null);
  assert.deepEqual(off.state.notified, [AGENT], "where the computer would help, the founder is offered the Enable card");
  await off.browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://a.example" } });
  assert.equal(off.state.notified.length, 1, "once, not on every open");
  off.browser.noteDeclined(AGENT);
  off.screenControl.settleRequest(AGENT, "denied");
  await off.browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://a.example" } });
  assert.equal(off.state.notified.length, 1, "and not again right after a refusal");

  const headless = await setup(t, { available: false });
  assert.equal(await headless.browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://a.example" } }), null);
  assert.deepEqual(headless.state.notified, [], "nothing to offer without a desktop");
});

test("turning the option off drops the computer tab at once", async (t) => {
  const { browser, state } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://a.example" } });
  state.master = false;
  assert.equal(browser.get(AGENT), null);
});
