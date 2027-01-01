// SPDX-License-Identifier: AGPL-3.0-only
// Computer tab for comments: whole pages, and the account read in a window of Noyau's own.
import test from "node:test";
import assert from "node:assert/strict";
import { AGENT, NO_LENT_TAB, serveBrowser, setup } from "./test-support/computer-tab-setup.js";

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
