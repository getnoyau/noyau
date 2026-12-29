// SPDX-License-Identifier: AGPL-3.0-only
// Computer tab through the browser routes: no key reaches the agent, and which browser answers.
import test from "node:test";
import assert from "node:assert/strict";
import { rememberSecret } from "./mission-browser/secret-mask.js";
import { AGENT, NO_LENT_TAB, serveBrowser, setup } from "./test-support/computer-tab-setup.js";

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
