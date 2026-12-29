// SPDX-License-Identifier: AGPL-3.0-only
// Computer tab: finding a control, signing in, waiting, lists and bot checks.
import test from "node:test";
import assert from "node:assert/strict";
import { detectCaptcha } from "./computer-tab.js";
import { AGENT, setup } from "./test-support/computer-tab-setup.js";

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
