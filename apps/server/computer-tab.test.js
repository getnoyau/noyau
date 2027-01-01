// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { AGENT, setup } from "./test-support/computer-tab-setup.js";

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
