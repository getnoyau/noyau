// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { AGENT, setup } from "./test-support/computer-tab-setup.js";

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
