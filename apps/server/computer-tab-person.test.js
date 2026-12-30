// SPDX-License-Identifier: AGPL-3.0-only
// Computer tab: password windows, the person taking the screen, busy pages.
import test from "node:test";
import assert from "node:assert/strict";
import { AGENT, setup } from "./test-support/computer-tab-setup.js";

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

// Nobody answered for five minutes, then another agent took the screen: the screen is no longer this agent's to judge.
for (const [what, arrange] of [
  ["captcha", (driver) => { driver.page = { ...driver.page, controls: [{ tag: "input", type: "checkbox", label: "I'm not a robot", x: 100, y: 400, width: 24, height: 24 }] }; }],
  ["password window", (driver) => { driver.windows = async () => [CHROME, PROMPT]; }],
]) {
  test(`a ${what} nobody answers, the screen gone to another agent: said so, never taken for solved`, async (t) => {
    const { browser, driver, state, screenControl } = await setup(t);
    driver.hearsPerson = true;
    await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
    const tab = browser.get(AGENT);
    arrange(driver);
    const held = tab.act("agent", { type: "click", x: 120, y: 330 }).then((done) => ({ done }), (error) => ({ error }));
    await until(() => tab.ask);
    assert.equal(state.asked.length, 1);
    const asked = tab.ask;
    asked.atMs -= 5 * 60_000;
    // What the other agent then has in front: no check at all.
    driver.page = { ...driver.page, controls: [] };
    driver.windows = async () => [{ ...CHROME, isActive: true }];
    await screenControl.acquire("noyau-agent-two");
    const { done, error } = await held;
    assert.equal(done, undefined);
    assert.equal(error.statusCode, 409);
    assert.match(error.message, /another agent took the screen.*ask again/s);
    assert.equal((await tab.waitForAsk(asked.id, 1)).status, "unanswered");
    assert.equal(screenControl.get("noyau-agent-two").controller, "agent");
  });
}
