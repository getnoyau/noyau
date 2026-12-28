// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { checkRunAccount } from "./social-account-check.js";
import { parsePage } from "./social-signup.js";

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

test("in Studio the account menu names the channel; only what it adds counts, and it is closed again", async () => {
  const page = studio([button("Account")], "Latest comment by @somebody");
  const menu = (text) => studio([button("Account")], `Latest comment by @somebody\n${text}`);
  const fake = browser(page, menu("Brand\n@getbrand"));
  assert.deepEqual(await checkRunAccount(account, fake, { settleMs: 0 }), { state: "match", seen: "@getbrand" });
  assert.deepEqual(fake.done, ["Account", "Escape"]);
  assert.deepEqual(await check(page, menu("Other shop\n@othershop")), { state: "other", seen: "@othershop" });
  assert.equal((await check(page, menu("Brand"))).state, "match", "no handle yet: the channel's name");
  assert.equal((await check(page, menu("Settings"))).state, "unknown");
});

test("once the channel exists, another channel of the same Google account is the wrong one too", async () => {
  const page = studio([button("Google Account: Team (team@brand.test)")]);
  const other = studio(page.controls, "Dashboard\n@personal");
  assert.deepEqual(await check(page, other, { isCreated: true }), { state: "other", seen: "@personal" });
  assert.equal((await check(page, other)).state, "match", "before it exists, the Google account is what counts");
});

test("a read of noyau-browser gives its address, text and controls", () => {
  const page = parsePage("# YouTube\nhttps://www.youtube.com/@brand\n\nHello\n@brand\n\n## Controls\n1. [button] Account menu  @10,20\n");
  assert.deepEqual([page.url, page.title, page.text], ["https://www.youtube.com/@brand", "YouTube", "Hello\n@brand"]);
  assert.deepEqual(page.controls, [{ tag: "button", type: "", label: "Account menu", selector: "@10,20" }]);
});
