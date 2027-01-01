// SPDX-License-Identifier: AGPL-3.0-only
// Computer tab: password windows, the person taking the screen, busy pages.
import test from "node:test";
import assert from "node:assert/strict";
import { AGENT, setup } from "./test-support/computer-tab-setup.js";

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
