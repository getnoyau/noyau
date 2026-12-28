// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { ComputerBrowser, detectCaptcha } from "./computer-tab.js";
import { isSamePage } from "./comments/account-browser.js";
import { isSiteAsked } from "./comments/account-readers.js";
import { rememberSecret } from "./mission-browser/secret-mask.js";
import { missionBrowserRoutes } from "./routes/mission-browser.js";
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
    readValueAt: async () => "AIza-the-key-2026",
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
      { tag: "button", type: "", label: "Sign in", x: 300, y: 320, width: 100, height: 30 },
    ],
  });
  const state = { master, allowed, opened: [], notified: [], asked: [] };
  const screenControl = new ScreenControl({
    dataDir, presenceCheckMs: 0, isEnabled: () => state.allowed, getMode: () => state.mode || "autonomous", isMasterOn: () => state.master, canRequest: () => true,
    openPage: async (_id, url) => { state.opened.push(url); return new URL(url).origin; },
    pick: () => (available ? { driver, reason: null } : { driver: null, reason: "no-display" }),
  });
  const browser = new ComputerBrowser({ screenControl, notifyEnable: (id) => state.notified.push(id), notifyAsk: (id, ask) => state.asked.push([id, ask]) });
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

test("a browser that the accessibility service does not list is used as it is: its page is not opened a second time", async (t) => {
  const chrome = { id: 1, title: "Create account - Google Chrome", app: "Google-chrome", x: 0, y: 0, width: 1280, height: 800, isActive: true };
  const editor = { ...chrome, id: 2, title: "Notes", app: "gedit" };
  const silent = { "an empty list": async () => [], "a failure": async () => { throw new Error("no answer"); } };
  for (const [name, chromeWindows] of Object.entries(silent)) {
    const { browser, driver, state } = await setup(t);
    let windows = [chrome];
    const focused = [];
    Object.assign(driver, { chromeWindows, windows: async () => windows, focusWindow: async (id) => { focused.push(id); windows = windows.map((window) => ({ ...window, isActive: window.id === id })); return true; } });
    await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
    state.opened.length = 0;
    const tab = browser.get(AGENT);
    await tab.act("agent", { type: "click", selector: "Sign up" });
    assert.deepEqual([state.opened, focused], [[], []], name);
    windows = [editor, { ...chrome, isActive: false }];
    await tab.act("agent", { type: "click", selector: "Sign up" });
    assert.deepEqual([state.opened, focused], [[], [1]], `${name}: brought to the front`);
    windows = [editor];
    await tab.read();
    assert.deepEqual(state.opened, ["https://shop.example/signup"], `${name}: no browser is open`);
  }
});

test("a browser window without an address is used only when it is the only one open", async (t) => {
  const own = { id: 1, title: "Create account - Google Chrome", app: "Google-chrome", x: 0, y: 0, width: 1280, height: 800, isActive: false };
  const editor = { ...own, id: 2, title: "Notes", app: "gedit", isActive: true };
  const other = { ...own, id: 3, title: "News - Chromium", app: "Chromium" };
  const listed = [{ title: other.title, url: "", active: false }];
  for (const [windows, expected] of [[[editor, other], [3]], [[editor, other, own], []], [[editor, other, { ...own, isMinimized: true }], []]]) {
    const { browser, driver, state } = await setup(t);
    const focused = [];
    Object.assign(driver, { chromeWindows: async () => listed, windows: async () => windows, focusWindow: async (id) => { focused.push(id); return true; } });
    await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
    state.opened.length = 0;
    await browser.get(AGENT).read();
    assert.deepEqual([focused, state.opened], [expected, []]);
  }
});

test("computer control replaces Claude in Chrome only when the option is on, the agent is allowed and the screen can be driven", async (t) => {
  for (const [state, expected] of [[{}, true], [{ master: false }, false], [{ allowed: false }, false], [{ available: false }, false]]) {
    const { screenControl } = await setup(t, state);
    assert.equal(screenControl.replacesChrome(AGENT), expected, JSON.stringify(state));
  }
});

test("read shows the page's text and controls, click and type use their positions, a secret is never logged", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const tab = browser.get(AGENT);
  const page = await tab.read();
  assert.equal(page.title, "Create account - Google Chrome");
  assert.deepEqual(page.controls.map((control) => [control.tag, control.label, control.center]), [["input", "Email", { x: 100, y: 200 }], ["input", "Password", { x: 100, y: 260 }], ["button", "Sign up", { x: 100, y: 320 }], ["button", "Sign in", { x: 300, y: 320 }]]);
  await tab.act("agent", { type: "click", selector: "@100,200" });
  await tab.act("agent", { type: "type", selector: "@100,200", text: "team@example.com" });
  assert.ok(driver.calls.some(([name, text]) => name === "type" && text === "team@example.com"));
  await assert.rejects(tab.act("agent", { type: "click", selector: "#email" }), /No control named "#email" on this page. It shows: Email \| Password \| Sign up/);

  const stored = [];
  // A generated password goes into a password field only: in any other one the screen would show it to the agent.
  await assert.rejects(tab.fillSecret("agent", { name: "SHOP_NOYAU", generate: true, selector: "@100,200" }, async () => {}), /not a password field/);
  await assert.rejects(tab.fillSecret("agent", { name: "SHOP_NOYAU", generate: true }, async () => {}), /not a password field/);
  assert.equal(driver.calls.filter(([name]) => name === "type").length, 1, "only the e-mail above was typed");
  driver.isPasswordFocused = async () => true;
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
  assert.deepEqual(saved, ["AIza-the-key-2026"]);
  assert.deepEqual(reply, { name: "GOOGLE_NOYAU", secret: "API_KEY", saved: true, pending: false });
});

test("save-secret on the screen keeps only what the named field holds: never the window's title, a label or other text", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://console.cloud.google.com/apis/credentials" } });
  const title = "Clé API créée – API et services - Google Chrome";
  driver.page = { ...driver.page, title, controls: [
    { tag: "a", type: "", label: "Votre clé API", x: 100, y: 500, width: 200, height: 24 },
    { tag: "input", type: "text", label: "Votre clé API", x: 100, y: 600, width: 200, height: 24 },
  ] };
  const tab = browser.get(AGENT);
  const saved = [];
  const capture = (selector, shape = /^(?:AIza|AQ)/) => tab.captureSecret("agent", { name: "YouTube API key", secret: "YOUTUBE_API_KEY", selector, shape }, async (value) => { saved.push(value); return { service: "YouTube API key" }; });
  const reads = [];
  driver.readValueAt = async (point) => { reads.push(point); return "AIzaSy-the-real-key-1"; };
  await capture("Votre clé API");
  assert.deepEqual(saved, ["AIzaSy-the-real-key-1"]);
  assert.equal(reads.length, 1);
  saved.length = 0;
  for (const [answer, shape, message] of [[title, /^(?:AIza|AQ)/, /no space, accent/], ["Credentials", /^(?:AIza|AQ)/, /does not look like a key of this service/], ["Votre clé API", null, /not a key/]]) {
    driver.readValueAt = async () => answer;
    await assert.rejects(capture("Votre clé API", shape), message, answer);
  }
  // One word that is the field's own label, or text outside a field, is not a key.
  driver.readValueAt = async () => "APIKEY";
  driver.page.controls[1].label = "APIKEY";
  await assert.rejects(capture("APIKEY", null), /not a key/);
  await assert.rejects(capture("@900,700", null), /not a key/);
  await assert.rejects(capture("No such thing"), /No field named "No such thing"/);
  assert.deepEqual(saved, []);
  // A mailbox app password, shown as text in a window of the page: taken from the place the agent named.
  driver.readValueAt = async () => "abcd\u00a0efgh\u00a0ijkl\u00a0mnop";
  await capture("@900,700", null);
  assert.deepEqual(saved, ["abcdefghijklmnop"]);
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

test("an application that gives no places sends the agent to the screenshot at once, without reloading it", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  driver.page = { title: "Calculator", url: "", text: "[button] Close", controls: [], withoutPlaces: true, note: "This application gives wrong places for its controls: find them on a screenshot." };
  const tab = browser.get(AGENT);
  assert.equal((await tab.read()).withoutPlaces, true);
  await assert.rejects(tab.act("agent", { type: "click", selector: "Close" }), /find them on a screenshot/);
  assert.deepEqual(driver.calls.filter(([name]) => name === "press" || name === "button"), []);
  assert.equal((await tab.act("agent", { type: "wait-text", text: "Close" })).found, true, "its text can still be waited for");
});

test("what a bubble of the browser shows without a place is not clicked on the page behind, nor looked for by reloading", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  driver.page = { ...driver.page, controls: [{ tag: "button", type: "", label: "Save", x: 100, y: 300, width: 100, height: 30 }], unplaced: ["Save", "Never"], note: "A bubble is open: find it on a screenshot." };
  const tab = browser.get(AGENT);
  for (const selector of ["Save", "Never"]) await assert.rejects(tab.act("agent", { type: "click", selector }), /find it on a screenshot\. Nothing was clicked/);
  assert.deepEqual(driver.calls.filter(([name]) => name === "press" || name === "button"), []);
});

test("a browser list of earlier entries is closed before a click or typing behind it, so that the typed text stays", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const tab = browser.get(AGENT);
  const plain = driver.page;
  const listed = { ...plain, hasOpenList: true, controls: [...plain.controls, { tag: "listitem", type: "", label: "Noyau Shop Paris", x: 100, y: 320, width: 160, height: 36, inBrowserList: true }] };
  const done = () => driver.calls.filter(([name, , isDown]) => name === "press" || (name === "button" && isDown)).map(([name, key]) => (name === "press" ? key : "click"));
  Object.assign(driver, { page: listed, readValueAt: async () => "Noyau", press: async (key) => { driver.calls.push(["press", key]); driver.page = plain; } });
  await tab.act("agent", { type: "click", selector: "Sign up" });
  assert.deepEqual(done(), ["Escape", "click"]);
  driver.page = listed;
  await tab.act("agent", { type: "type", selector: "Email", text: "Noyau" });
  assert.deepEqual(done().slice(2), ["Escape", "click"]);
  driver.page = listed;
  await tab.act("agent", { type: "click", selector: "Noyau Shop Paris" });
  assert.deepEqual(done().slice(4), ["click"], "an entry of the list is chosen as it is");
  driver.press = async (key) => { driver.calls.push(["press", key]); };
  await assert.rejects(tab.act("agent", { type: "click", selector: "Sign up" }), /may hide "Sign up": nothing was clicked/);
  assert.deepEqual(done().slice(5), ["Escape"]);
});

test("a control is found by its visible text, and signing in needs the founder's one-tap approval", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const tab = browser.get(AGENT);
  const pressed = () => driver.calls.filter(([name]) => name === "button").length;
  await tab.act("agent", { type: "click", selector: "sign up" });
  assert.deepEqual(driver.calls.filter(([name]) => name === "move").at(-1), ["move", { x: 100, y: 320 }]);
  await tab.act("agent", { type: "type", selector: "Email", text: "team@example.com" });
  assert.ok(driver.calls.some(([name, text]) => name === "type" && text === "team@example.com"));

  const before = pressed();
  await assert.rejects(tab.act("agent", { type: "click", selector: "Sign in" }), /one-tap confirmation first \(sign-in\)/);
  assert.equal(pressed(), before, "nothing was pressed without the approval");
  const asked = await tab.requestConfirm("sign-in", "Sign in to the founder's Google account");
  tab.screen.answerConfirm(asked.id, true);
  await tab.act("agent", { type: "click", selector: "Sign in" });
  assert.equal(pressed(), before + 2, "one click: press and release");
  await assert.rejects(tab.act("agent", { type: "click", selector: "Sign in" }), /one-tap confirmation first/, "one approval, one click");
});

test("wait-text returns once the page shows the text and gives up with a clear message", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const tab = browser.get(AGENT);
  assert.equal((await tab.act("agent", { type: "wait-text", text: "create your shop", timeoutMs: 1000 })).found, true);
  setTimeout(() => { driver.page = { ...driver.page, text: "Welcome back" }; }, 200);
  assert.equal((await tab.act("agent", { type: "wait-text", text: "welcome back", timeoutMs: 3000 })).found, true);
  await assert.rejects(tab.act("agent", { type: "wait-text", text: "never there", timeoutMs: 1000 }), /did not appear/);
});

test("select picks an option from the page's list and checks the value, else falls back to the keyboard", async (t) => {
  const { browser, driver } = await setup(t);
  driver.page = { ...driver.page, controls: [
    { tag: "select", type: "", label: "Country", x: 100, y: 100, width: 200, height: 24 },
    { tag: "option", type: "", label: "France", x: 100, y: 140, width: 200, height: 20 },
  ] };
  let shown = "Choose";
  driver.readValueAt = async () => shown;
  const moved = [];
  const originalMove = driver.move;
  driver.move = async (point) => { moved.push(point); await originalMove(point); if (point.x === 100 && point.y === 140) shown = "France"; };
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/form" } });
  const picked = await browser.get(AGENT).act("agent", { type: "select", selector: "Country", option: "France" });
  assert.deepEqual([picked.method, picked.verified, picked.value], ["a11y", true, "France"]);

  // The list is not in the tree: the keyboard types the option and the value is checked again.
  shown = "Choose";
  driver.page = { ...driver.page, controls: [{ tag: "select", type: "", label: "Country", x: 100, y: 100, width: 200, height: 24 }] };
  const originalType = driver.type;
  driver.type = async (text, beforeEach) => { await originalType(text, beforeEach); if (text === "France") shown = "France"; };
  const keyed = await browser.get(AGENT).act("agent", { type: "select", selector: "Country", option: "France" });
  assert.equal(keyed.method, "keyboard");

  shown = "Choose";
  driver.type = originalType;
  await assert.rejects(browser.get(AGENT).act("agent", { type: "select", selector: "Country", option: "France" }), /take a screenshot and click the option by its position/);
});

test("detectCaptcha recognises the usual bot checks and leaves normal pages alone", () => {
  const page = (text, labels = []) => ({ title: "", text, controls: labels.map((label) => ({ label })) });
  assert.equal(detectCaptcha(page("Create your shop")), null);
  assert.equal(detectCaptcha(page("", ["I'm not a robot"])).kind, "recaptcha");
  assert.equal(detectCaptcha(page("Select all images with traffic lights")).kind, "image-check");
  assert.equal(detectCaptcha(page("Verify you are human")).kind, "turnstile");
  assert.equal(detectCaptcha(page("Press & hold to confirm")).kind, "image-check");
});

test("a captcha after an action is asked once, never retried, and the agent resumes when it is gone", async (t) => {
  const { browser, driver, state } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const tab = browser.get(AGENT);
  const clean = driver.page;
  driver.page = { ...clean, text: "Please complete the check", controls: [...clean.controls, { tag: "checkbox", type: "", label: "I'm not a robot", x: 10, y: 10, width: 20, height: 20 }] };
  const held = tab.act("agent", { type: "click", selector: "Sign up" });
  for (let waited = 0; !tab.ask && waited < 3000; waited += 50) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.match(tab.ask.reason, /^Captcha to solve on shop\.example$/);
  assert.equal(tab.askView().captcha, "recaptcha");
  assert.equal(state.asked.length, 1, "one push, one card");
  driver.page = clean;
  const done = await held;
  assert.equal(done.captcha, "solved");
  assert.equal(tab.ask, null);
  assert.equal(tab.controller, "agent");
  assert.equal(state.asked.length, 1, "no second ask once solved");
});

const until = async (check) => { for (let waited = 0; !check() && waited < 3000; waited += 50) await new Promise((resolve) => { setTimeout(resolve, 50); }); };
const CHROME = { id: 1, title: "Untitled - Google Chrome", app: "google-chrome", x: 0, y: 0, width: 1280, height: 800, isActive: false };
const PROMPT = { id: 9, title: "D\u00e9verrouiller le trousseau", app: "Gcr-prompter", x: 30, y: 30, width: 500, height: 200, isActive: true };

test("a page that waits for the computer's password store: the person is asked once, the agent does nothing there and goes on afterwards", async (t) => {
  for (const isShell of [false, true]) {
    const { browser, driver, state } = await setup(t);
    let isOpen = false;
    // GNOME's shell draws the request itself: no window is listed.
    Object.assign(driver, { windows: async () => (isOpen && !isShell ? [CHROME, PROMPT] : [{ ...CHROME, isActive: true }]), ...(isShell ? { isPasswordAsked: async () => isOpen } : {}) });
    await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
    const tab = browser.get(AGENT);
    const session = await tab.session();
    isOpen = true;
    await assert.rejects(session.screenshot(), /itself asks for a password/);
    for (const action of [{ type: "read" }, { type: "press", key: "Enter" }, { type: "click", x: 100, y: 100 }]) await assert.rejects(session.act("agent", action), /itself asks for a password/);
    const held = tab.act("agent", { type: "click", selector: "Sign up" });
    await until(() => tab.ask);
    assert.match(tab.ask.reason, /computer asks for a password, and the agent cannot go on/);
    assert.deepEqual([tab.askView().unlock, state.asked.length, tab.controller], [true, 1, "user"]);
    assert.deepEqual(driver.calls, [], "nothing was pressed or typed");
    isOpen = false;
    await held;
    assert.deepEqual([tab.ask, tab.controller, state.asked.length], [null, "agent", 1]);
    assert.equal(driver.calls.filter(([name]) => name === "button").length, 2, "the click it was asked for");
  }
});

test("the password window left open: the person is not asked again, until it has gone and another one comes", async (t) => {
  const { browser, driver, state } = await setup(t);
  let isOpen = false;
  driver.windows = async () => (isOpen ? [CHROME, PROMPT] : [{ ...CHROME, isActive: true }]);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const tab = browser.get(AGENT);
  driver.page = { ...driver.page, text: "Loading" };
  const waiting = tab.act("agent", { type: "wait-text", text: "Create your shop", timeoutMs: 20_000 });
  await new Promise((resolve) => { setTimeout(resolve, 700); });
  isOpen = true;
  await until(() => tab.ask);
  assert.equal(state.asked.length, 1, "it came while the page was awaited");
  tab.setController("agent");
  await assert.rejects(waiting, (error) => error.code === "unlock-left" && /Do not ask again/.test(error.message));
  await assert.rejects(tab.read(), /already asked once/);
  assert.equal(state.asked.length, 1);
  isOpen = false;
  assert.equal((await tab.read()).title, "Create account - Google Chrome");
  isOpen = true;
  const again = tab.read();
  await until(() => tab.ask);
  assert.equal(state.asked.length, 2, "a new window is a new request");
  isOpen = false;
  await again;
});

test("after the person had the screen, the next read says what changed so the agent goes on from there", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const tab = browser.get(AGENT);
  assert.equal((await tab.read()).handBack, undefined, "nothing to say before the person acted");
  tab.setController("user");
  tab.setController("agent");
  driver.page = { ...driver.page, url: "https://shop.example/step-2", title: "Step 2 - Google Chrome" };
  const next = await tab.read();
  assert.equal(next.handBack.changed, true);
  assert.equal(next.handBack.from.url, "https://shop.example/signup");
  assert.equal(next.handBack.to.url, "https://shop.example/step-2");
  assert.equal((await tab.read()).handBack, undefined, "said once");
});

test("a busy page: the agent reads a short list, and still clicks a control past its end by name", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  driver.page = { ...driver.page, controls: [...Array.from({ length: 300 }, (_, index) => ({ tag: "a", type: "", label: `Row ${index}`, x: 100, y: 100, width: 80, height: 20 })), { tag: "button", type: "", label: "Export", x: 300, y: 700, width: 80, height: 20 }] };
  const tab = browser.get(AGENT);
  const page = await tab.read();
  assert.equal(page.controls.length, 150);
  assert.match(page.note, /first 150 of 301/);
  await tab.act("agent", { type: "click", selector: "Export" });
  assert.ok(driver.calls.some(([name, point]) => name === "move" && point.x === 300 && point.y === 700));
});

test("on the real screen too, read masks the key a page shows and save-secret takes it without a selector", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://zernio.com/dashboard/api-keys" } });
  const key = "zrk_0123456789abcdef0123456789abcdef";
  driver.page = { ...driver.page, text: `Copy your key\n${key}` };
  const tab = browser.get(AGENT);
  const page = await tab.read();
  assert.match(page.text, /Copy your key/);
  assert.ok(!JSON.stringify(page).includes(key));
  const saved = [];
  const reply = await tab.captureSecret("agent", { name: "Zernio", secret: "ZERNIO_API_KEY" }, async (value) => { saved.push(value); return { service: "Zernio" }; });
  assert.deepEqual(saved, [key]);
  assert.ok(!JSON.stringify([reply, tab.state(), tab.screen.steps]).includes(key));
});

const NO_LENT_TAB = { get: () => null, blockedPorts: [], extensionOnline: () => false, extensionPaired: () => false, extensionReachable: () => false, handoverOf: () => null, refreshHandoverAsk: () => {} };

async function serveBrowser(t, deps) {
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.agentSessionId = request.get("x-agent") || undefined; request.profile = { id: "owner" }; next(); });
  app.use(missionBrowserRoutes({ missionBrowsers: { get: () => null }, lentTabs: NO_LENT_TAB, primaryProfileId: "owner", profileUploadDir: () => "/nonexistent", sessionVisible: () => true, store: new Map([[AGENT, { profileId: "owner" }]]), ...deps }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = await new Promise((resolve) => { const item = app.listen(0, "127.0.0.1", () => resolve(item)); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return async (method, route, body, agent = AGENT) => {
    const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/sessions/${AGENT}/browser${route}`, { method, headers: { "content-type": "application/json", ...(agent ? { "x-agent": agent } : {}) }, body: body && JSON.stringify(body) });
    return { status: reply.status, text: await reply.text() };
  };
}

test("no answer of the browser routes gives the agent a key: results, errors and state", async (t) => {
  const { browser, driver } = await setup(t);
  const long = `AAAA${"Zz9".repeat(30)}`;
  const plain = "correct-horse-battery-staple-9";
  const key = "zrk_0123456789abcdef0123456789abcdef";
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: `https://zernio.com/dashboard/api-keys?key=${key}` } });
  driver.page = { ...driver.page, url: `https://zernio.com/dashboard/api-keys?key=${key}`, title: `Key ${key}`, text: `Copy your key\n${key}\n${long}`, controls: [key, long.slice(0, 40), `Copy ${plain}`].map((label, index) => ({ tag: "button", type: "", label, x: 100, y: 200 + index * 60, width: 100, height: 30 })) };
  rememberSecret(browser.get(AGENT), plain);
  const call = await serveBrowser(t, { computerBrowser: browser });
  const missing = await call("POST", "/action", { type: "click", selector: "No such control" });
  assert.equal(missing.status, 404, missing.text);
  assert.match(missing.text, /It shows: \[secret hidden/);
  assert.equal(driver.calls.filter(([name, value]) => name === "press" && /F5/.test(String(value))).length, 0, "a key shown once is not lost to a reload");
  const answers = [missing, await call("GET", "/read"), await call("GET", ""), await call("POST", "/action", { type: "click", selector: "Copy" }), await call("POST", "/action", { type: "select", selector: "Copy", option: "Nothing" }), await call("POST", "/action", { type: "wait-text", text: key, timeoutMs: 1000 })];
  for (const [index, { text }] of answers.entries()) for (const part of [key, key.slice(0, 24), long.slice(0, 30), plain]) assert.ok(!text.includes(part), `answer ${index}: ${text.slice(0, 300)}`);
  assert.ok((await call("GET", "", null, null)).text.includes(key), "the person still sees the address of their own page");
});

test("an error of a lent tab or of the isolated browser carries no key to the agent", async (t) => {
  const key = "zrk_0123456789abcdef0123456789abcdef";
  const broken = { act: async () => { throw new Error(`locator resolved to <input value="${key}">`); }, state: () => ({}), setController: () => {} };
  for (const deps of [{ lentTabs: { ...NO_LENT_TAB, get: () => broken } }, { missionBrowsers: { get: () => broken } }]) {
    const { status, text } = await (await serveBrowser(t, deps))("POST", "/action", { type: "click", selector: "#key" });
    assert.equal(status, 500);
    assert.match(text, /secret hidden/);
    assert.ok(!text.includes(key.slice(0, 24)), text);
  }
});

test("in the founder's Chrome, a key that nothing announces is hidden from the agent that creates it, and save-secret still finds the right one", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://console.x.com/apps" } });
  const bearer = `AAAA${"Zz9".repeat(30)}`;
  const other = "q8ZtR4mXw2KpL9vYb7NcJd3FhG6sTa";
  driver.page = { ...driver.page, text: `Consumer value\n${other}\nBearer\n${bearer}`, controls: [{ tag: "button", type: "", label: other, x: 100, y: 200, width: 100, height: 30 }] };
  const saved = [];
  const vault = { deposit: async (_scope, { service, values }) => { saved.push(values); return { service }; } };
  const call = await serveBrowser(t, { computerBrowser: browser, isCreatingKey: () => true, vault, vaultProject: () => "project-p1", store: new Map([[AGENT, { profileId: "owner", projectId: "p1" }]]) });
  const answers = [await call("POST", "/action", { type: "click", selector: "No such control" }), await call("GET", "/read"), await call("POST", "/save-secret", { name: "X API bearer token", secret: "X_BEARER_TOKEN" }), await call("GET", "")];
  assert.match(answers[0].text, /It shows: \[secret hidden/);
  assert.deepEqual(saved, [{ X_BEARER_TOKEN: bearer }], answers[2].text);
  for (const { text } of answers) for (const part of [other, bearer.slice(0, 24)]) assert.ok(!text.includes(part), text.slice(0, 300));
});

test("the address of a link reaches the agent as cleaned as through Noyau for Chrome", async (t) => {
  const { browser, driver } = await setup(t);
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://x.com/acme" } });
  const link = (href) => ({ tag: "a", type: "", label: "2h", href, x: 100, y: 200, width: 40, height: 20 });
  driver.page = { ...driver.page, controls: [link(`https://${"me:pass"}@x.com/acme/status/12?s=1#photo`), link("javascript:alert(1)"), link(undefined)] };
  const { controls } = await browser.get(AGENT).read();
  assert.deepEqual(controls.map(({ href }) => href), ["https://x.com/acme/status/12?s=1", "", ""]);
});

test("answers under our own posts use Noyau for Chrome with computer control on, for those pages only", async (t) => {
  const { browser } = await setup(t);
  const POST = "https://x.com/acme/status/12";
  let isWorking = true;
  const asked = [];
  let tab = null;
  const lentTabs = {
    ...NO_LENT_TAB, get: () => tab, extensionPaired: () => true, stop: () => { tab = null; return true; },
    request: ({ url }) => {
      asked.push(url);
      tab = { url, state: () => ({ url: tab.url }), addressNow: async () => tab.url, read: async () => ({ url: tab.url, text: "page" }), act: async (_actor, { type, url: next }) => { if (type === "navigate") tab.url = next; return { type }; } };
      return tab;
    },
  };
  const call = await serveBrowser(t, { computerBrowser: browser, lentTabs, missionBrowsers: { get: () => null, close: async () => false }, prefersExtension: (_id, url) => isWorking && String(url).startsWith("https://x.com/acme") });
  const kinds = () => [Boolean(browser.get(AGENT)), Boolean(tab)];

  assert.equal((await call("POST", "/open", { url: "https://x.com/other/status/9" })).status, 200);
  assert.deepEqual(kinds(), [true, false], "comments on others' posts keep the screen");
  await call("POST", "/open", { url: POST });
  assert.deepEqual([kinds(), asked], [[false, true], [POST]]);
  assert.equal((await call("GET", "/read")).status, 200);
  assert.equal((await call("POST", "/action", { type: "click", selector: "#a" })).status, 200);

  const refused = [await call("POST", "/action", { type: "navigate", url: "https://bank.example/" }), await call("POST", "/fill-secret", { name: "Site" }), await call("POST", "/upload", {}), await call("POST", "/save-secret", { name: "Site", secret: "KEY" })];
  assert.deepEqual(refused.map(({ status }) => status), [409, 409, 409, 409]);
  for (const { text } of refused) assert.match(text, /only serves the answers/);
  tab.url = "https://x.com/messages";
  assert.deepEqual([(await call("GET", "/read")).status, (await call("POST", "/action", { type: "click", selector: "#a" })).status], [409, 409], "a link led elsewhere");
  tab.url = POST;
  isWorking = false;
  assert.equal((await call("GET", "/read")).status, 409, "the work is over");

  await call("POST", "/open", { url: "https://bank.example/" });
  assert.deepEqual([kinds(), asked.length], [[true, false], 1], "anything else goes back to the screen and its approvals");
});

const WHOLE = { url: "https://x.com/acme/status/12", title: "Post", lines: [{ text: "Same", kind: "text" }, { text: "Same", kind: "text" }, { text: "Reply", kind: "button" }], links: [{ label: "@fan", href: `https://${"me:pass"}@x.com/fan` }], fields: [{ label: "Post text", isFilled: false }], tabs: 1, isTruncated: false, hasGap: false };
test("a page of comments is read to its end, in its order; any other page is read as before", async (t) => {
  const { browser, driver } = await setup(t);
  const read = [];
  driver.readDocument = async () => { read.push("whole"); return driver.whole; };
  driver.whole = WHOLE;
  browser.readsWhole = (_id, url) => url.startsWith("https://x.com/");
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const tab = browser.get(AGENT);
  assert.equal((await tab.read()).text, "Create your shop");
  assert.deepEqual(read, []);
  driver.page = { ...driver.page, url: WHOLE.url };
  await tab.act("agent", { type: "navigate", url: WHOLE.url });
  const shown = await tab.read();
  assert.equal(shown.text, "Same\nSame\nReply");
  assert.deepEqual([shown.lines, shown.links, shown.draftFields], [undefined, undefined, undefined], "what the server keeps for itself");
  const asked = await tab.read({ isWhole: true });
  assert.deepEqual([asked.lines, asked.draftFields, asked.hasGap], [undefined, 0, false], "asked for: the number of filled fields, never what they hold");
  const whole = await tab.readWhole();
  assert.deepEqual([whole.draftFields, whole.hasGap, whole.links[0].href, whole.lines.length], [0, false, "https://x.com/fan", 3]);
  const draftOf = async (extra) => { driver.whole = { ...WHOLE, ...extra }; return (await tab.readWhole()).draftFields; };
  assert.equal(await draftOf({ fields: [{ label: "", isFilled: true }, { label: "", isFilled: false }] }), 1);
  assert.equal(await draftOf({ fields: [{ label: "Password", isFilled: null }] }), null);
  assert.equal(await draftOf({ isTruncated: true }), null);
  assert.equal(whole.dialogs, null, "a reader that says nothing of the windows over a page");
  driver.whole = { ...WHOLE, dialogs: 1, fields: [{ label: "", isFilled: false, inDialog: true, box: { x: 10, y: 20, width: 100, height: 40 } }, { label: "Search", isFilled: false }] };
  const over = await tab.readWhole();
  assert.deepEqual([over.dialogs, over.dialogFields.length, Boolean(over.dialogFields[0].center)], [1, 1, true]);
  const tries = read.length;
  assert.equal(await draftOf({ hasGap: true }), null);
  assert.equal(read.length - tries, 3, "a part that went away while the page loaded is asked for again");
  assert.match((await tab.read()).note, /Only a part of this page could be read/);
  driver.readDocument = undefined;
  assert.deepEqual([(await tab.readWhole()).hasGap, (await tab.readWhole()).text], [true, ""], "a computer that cannot read to the end says so, and mixes nothing");
});

// A desktop with the page of the comment (1), and Chrome windows that open and close.
const PROFILE = "https://www.youtube.com/profile";
const HOW = { isSiteAsked, isSamePage };
async function desktop(t) {
  const { browser, driver, state, screenControl } = await setup(t);
  const chrome = (id, isActive = false, url = PROFILE) => ({ id, url, title: "Same title - Google Chrome", app: "google-chrome", x: 0, y: 0, width: 1280, height: 800, isActive });
  const world = { windows: [chrome(1, true, WHOLE.url), chrome(5, false, "https://mail.example/draft")], closed: [], tabs: 1, opens: () => [chrome(9)], chrome };
  const show = (id) => { world.windows = world.windows.map((window) => ({ ...window, isActive: window.id === id })); };
  Object.assign(driver, {
    windows: async () => world.windows, focusWindow: async (id) => { show(id); return true; },
    closeWindow: async (id) => { world.closed.push(id); world.windows = world.windows.filter((window) => window.id !== id); return true; },
    readDocument: async () => ({ ...WHOLE, tabs: world.tabs, url: world.windows.find(({ isActive }) => isActive)?.url }),
  });
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: WHOLE.url } });
  screenControl.openPage = null;
  const session = await browser.get(AGENT).session();
  session.openPage = async (url, _browser, { isNewWindow } = {}) => { state.opened.push([url, isNewWindow]); if (isNewWindow) { const opened = world.opens(); world.windows.push(...opened); if (opened[0]) show(opened[0].id); } return url; };
  state.opened.length = 0;
  return { world, state, tab: browser.get(AGENT), front: () => world.windows.find(({ isActive }) => isActive)?.id };
}

test("the account is read in a window of Noyau's own: that one alone is closed, and the page of the comment comes back", async (t) => {
  const { world, state, tab, front } = await desktop(t);
  await tab.openBeside(PROFILE, HOW);
  assert.equal(front(), 9);
  await tab.goBeside("https://www.youtube.com/channel_switcher");
  world.tabs = 2;
  assert.deepEqual(state.opened, [["https://www.youtube.com/profile", true], ["https://www.youtube.com/channel_switcher", false]]);
  await tab.closeBeside();
  assert.deepEqual([world.closed, front(), tab.url, world.windows.map(({ id }) => id)], [[9], 1, WHOLE.url, [1, 5]]);
  await tab.closeBeside();
  assert.deepEqual(world.closed, [9], "closed once");
});

test("a window that is not surely Noyau's is never closed, and nothing goes on without the page of the comment", async (t) => {
  const two = await desktop(t);
  two.world.opens = () => [two.world.chrome(9), two.world.chrome(10)];
  await assert.rejects(two.tab.openBeside(PROFILE, HOW), { code: "windowUnknown" });
  assert.deepEqual([two.world.closed, two.front()], [[], 1], "both stay open");
  const joined = await desktop(t);
  await joined.tab.openBeside(PROFILE, HOW);
  joined.world.tabs = 2;
  await joined.tab.closeBeside();
  assert.deepEqual([joined.world.closed, joined.front()], [[], 1], "a tab Noyau did not open is in it");
  const unread = await desktop(t);
  await unread.tab.openBeside(PROFILE, HOW);
  unread.world.tabs = null;
  await unread.tab.closeBeside();
  assert.deepEqual(unread.world.closed, []);
  const gone = await desktop(t);
  await gone.tab.openBeside(PROFILE, HOW);
  gone.world.windows = gone.world.windows.filter(({ id }) => id !== 9);
  await assert.rejects(gone.tab.readWhole(), { code: "windowLost" }, "another window is not read in its place");
  const lost = await desktop(t);
  await lost.tab.openBeside(PROFILE, HOW);
  lost.world.windows = lost.world.windows.filter(({ id }) => id !== 1);
  await assert.rejects(lost.tab.closeBeside(), { code: "windowLost" });
});

test("a window that never opens stops the comment", async (t) => {
  const { world, tab, front } = await desktop(t);
  world.opens = () => [];
  let at = 0;
  tab.now = () => { at += 6_000; return at; };
  await assert.rejects(tab.openBeside(PROFILE, HOW), { code: "windowUnknown" });
  assert.deepEqual([world.closed, front()], [[], 1]);
});

test("a window of the person that opens just before ours is never taken for it, nor closed", async (t) => {
  const fake = (it) => { let at = 0; it.tab.now = () => { at += 1_000; return at; }; };
  // Ours never comes; then ours comes late.
  for (const isLate of [false, true]) {
    const it = await desktop(t);
    fake(it);
    it.world.opens = () => [it.world.chrome(9, false, "https://mail.example/new")];
    if (isLate) setTimeout(() => { it.world.windows.push(it.world.chrome(10)); }, 1_200);
    await assert.rejects(it.tab.openBeside(PROFILE, HOW), { code: "windowUnknown" });
    await it.tab.closeBeside();
    assert.deepEqual([it.world.closed, it.front()], [[], 1]);
  }
  const signIn = await desktop(t);
  signIn.world.opens = () => [signIn.world.chrome(9, false, "https://accounts.google.com/v3/signin")];
  await signIn.tab.openBeside(PROFILE, HOW);
  await signIn.tab.closeBeside();
  assert.deepEqual(signIn.world.closed, [9], "the sign-in page of the site is still ours");
  const moved = await desktop(t);
  await moved.tab.openBeside(PROFILE, HOW);
  moved.world.windows.find(({ id }) => id === 9).url = "https://mail.example/draft";
  await moved.tab.closeBeside();
  assert.deepEqual([moved.world.closed, moved.front()], [[], 1], "looked at again just before it is closed");
  const joined = await desktop(t);
  await joined.tab.openBeside(PROFILE, HOW);
  joined.world.windows.push(joined.world.chrome(12));
  await joined.tab.closeBeside();
  assert.deepEqual([joined.world.closed, joined.front()], [[], 1], "two new windows: either could be the person's");
});

test("the page of the comment is brought in front before the account is read, whatever window was there", async (t) => {
  const it = await desktop(t);
  const show = (id) => { it.world.windows = it.world.windows.map((window) => ({ ...window, isActive: window.id === id })); };
  show(5);
  await it.tab.openBeside(PROFILE, HOW);
  await it.tab.closeBeside();
  assert.deepEqual([it.world.closed, it.front(), it.tab.url], [[9], 1, WHOLE.url]);
  // Another post of the same site is not that page.
  it.world.windows.find(({ id }) => id === 1).url = "https://x.com/acme/status/13";
  it.state.opened.length = 0;
  await assert.rejects(it.tab.openBeside(PROFILE, HOW), { code: "pageChanged" });
  assert.deepEqual([it.state.opened, it.world.closed], [[], [9]], "nothing is opened");
  assert.equal(isSamePage("https://twitter.com/acme/status/12?s=20", WHOLE.url), true, "the same post under the site's other address");
  assert.equal(isSamePage("", ""), false);
});

test("the last look before a comment is published happens on both ways to Chrome, and its refusal presses nothing", async (t) => {
  const { browser, driver } = await setup(t);
  const order = [];
  let refusal = null;
  const recheck = async () => { order.push("look"); if (refusal) throw refusal; };
  const claimPress = { act: (_id, action, perform) => perform(action, { recheck }) };
  const lent = { state: () => ({ url: "https://shop.example/signup" }), addressNow: async () => "https://shop.example/signup", act: async () => { order.push("press"); return {}; } };
  const presses = () => driver.calls.filter(([name]) => name === "button").length;
  const inExtension = await serveBrowser(t, { lentTabs: { ...NO_LENT_TAB, get: () => lent }, claimPress });
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const session = await browser.get(AGENT).session();
  const batch = session.batch.bind(session);
  session.batch = (label, work, options) => { order.push("3 seconds"); return batch(label, work, options); };
  const onScreen = await serveBrowser(t, { computerBrowser: browser, claimPress });

  for (const [call, before] of [[inExtension, ["look"]], [onScreen, ["3 seconds", "look"]]]) {
    refusal = null;
    order.length = 0;
    assert.equal((await call("POST", "/action", { type: "click", selector: "Sign up" })).status, 200);
    assert.deepEqual(order.slice(0, before.length), before);
    const pressed = presses();
    refusal = Object.assign(new Error("The text changed."), { statusCode: 409 });
    order.length = 0;
    assert.equal((await call("POST", "/action", { type: "click", selector: "Sign up" })).status, 409);
    assert.deepEqual([order, presses()], [before, pressed]);
  }
  assert.ok(presses() > 0);
});
