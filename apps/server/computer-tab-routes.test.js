// SPDX-License-Identifier: AGPL-3.0-only
// Computer tab through the browser routes: no key reaches the agent, and which browser answers.
import test from "node:test";
import assert from "node:assert/strict";
import { rememberSecret } from "./mission-browser/secret-mask.js";
import { AGENT, serveBrowser, setup } from "./test-support/computer-tab-setup.js";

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
