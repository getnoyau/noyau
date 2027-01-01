// SPDX-License-Identifier: AGPL-3.0-only
// Computer tab: finding a control, signing in, waiting, lists and bot checks.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { AGENT, setup } from "./test-support/computer-tab-setup.js";

// Each has its own made-up screen: side by side, their waits overlap.
describe("controls of the real screen", { concurrency: true }, () => {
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
});
