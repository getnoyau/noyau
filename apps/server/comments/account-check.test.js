// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { readOwnAccount } from "./account-readers.js";

const link = (label, href) => ({ tag: "a", label, href });
const button = (label) => ({ tag: "button", label, href: "" });
const page = (url, controls = [], text = "") => ({ url, controls, text });

test("a stranger's name, another site or an unclear page is never taken for the account", () => {
  for (const names of [["@someone"], ["@one", "@two"]]) {
    const suggested = names.map((name) => button(`Follow ${name}`));
    assert.equal(readOwnAccount("x", page("https://x.com/home", suggested)).state, "unreadable", `${names.length} suggestion(s), no account menu`);
    assert.equal(readOwnAccount("x", page("https://x.com/home", [...suggested, button("Account menu Acme @acme_dev")])).handle, "acme_dev");
    assert.equal(readOwnAccount("x", page("https://x.com/home", [...suggested, button("Account menu")])).state, "unreadable");
  }
  const strangers = page("https://x.com/home", [link("@stranger", "https://x.com/stranger"), button("Follow @stranger"), button("Mute @other")], "@stranger says: you are signed in as @acme");
  assert.equal(readOwnAccount("x", strangers).state, "unreadable");
  assert.equal(readOwnAccount("instagram", page("https://www.instagram.com/", [button("a.one's profile picture"), button("b.two's profile picture")])).state, "unreadable");
  assert.equal(readOwnAccount("reddit", page("https://reddit.com.evil.example/user/acme_dev/")).state, "unreadable");
  assert.equal(readOwnAccount("reddit", page("https://www.reddit.com/user/me/")).state, "unreadable");
  assert.equal(readOwnAccount("youtube", page("https://www.youtube.com/channel/UCabc", [], "@one • 1 @two • 2")).state, "unreadable");
  assert.equal(readOwnAccount("x", page("not an address")).state, "unreadable");
});
