// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { checkRunAccount } from "./social-account-check.js";

const account = { email: "team@brand.test", handles: ["brand", "getbrand"], brand: "Brand", isCreated: false };
const button = (label, selector = "#avatar") => ({ tag: "button", type: "", label, selector });
const studio = (controls, text = "Dashboard") => ({ url: "https://studio.youtube.com/channel/UCabc", title: "Studio", text, controls });
// A browser whose account menu, once opened, shows the second page.
const browser = (before, after = before) => {
  const done = [];
  let isOpen = false;
  return { done, read: async () => (isOpen ? after : before), click: async (control) => { isOpen = true; done.push(control.label); }, escape: async () => { isOpen = false; done.push("Escape"); } };
};
const check = (page, extra, settings = {}) => checkRunAccount({ ...account, ...settings }, browser(page, extra), { settleMs: 0 });

test("the Google account on the avatar button decides: another brand's is never a match", async () => {
  assert.deepEqual(await check(studio([button("Google Account: Other (hi@other.test)")])), { state: "other", seen: "hi@other.test" });
  assert.deepEqual(await check(studio([button("Compte Google : Équipe (Team@Brand.test)")])), { state: "match", seen: "team@brand.test" });
  // An address written in the page is not the account.
  assert.equal((await check(studio([], "Contact team@brand.test"))).state, "unknown");
  assert.equal((await check({ url: "https://accounts.google.com/signin", title: "", text: "", controls: [] })).state, "signedOut");
});
