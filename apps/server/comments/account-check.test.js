// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { COMMENT_NETWORKS } from "../../../packages/shared/comment-networks.js";
import { checkAccount } from "./account-check.js";
import { ACCOUNT_READERS, isInSwitcher, readOwnAccount } from "./account-readers.js";

const link = (label, href) => ({ tag: "a", label, href });
const button = (label) => ({ tag: "button", label, href: "" });
const page = (url, controls = [], text = "") => ({ url, controls, text });
const timing = { looks: 3, everyMs: 0 };

// pages: address asked -> what the site shows (or a list, one per look). Clicking a control shows `after`.
function fakeBrowser(pages, after = null) {
  const log = [];
  let current = null;
  return {
    log,
    async goto(url) { log.push(["goto", url]); current = [pages[url]].flat(); },
    async read() { return current.length > 1 ? current.shift() : current[0]; },
    async click(control) { log.push(["click", control.label]); current = [after]; },
  };
}

test("every network says which account is signed in, from its own page", () => {
  const cases = {
    reddit: page("https://www.reddit.com/user/acme_dev/"),
    facebook: page("https://www.facebook.com/acme.brand"),
    linkedin: page("https://www.linkedin.com/in/acme-brand/"),
    tiktok: page("https://www.tiktok.com/@acme.brand?lang=en"),
    youtube: page("https://www.youtube.com/channel/UCabc", [], "Acme\n@acme-brand • 12 subscribers"),
    x: page("https://x.com/home", [link("Profil", "https://x.com/acme_dev"), link("Someone", "https://x.com/stranger")]),
    instagram: page("https://www.instagram.com/accounts/edit/", [button("acme.brand's profile picture")]),
    threads: page("https://www.threads.com/", [link("Profile", "https://www.threads.com/@acme.brand")]),
  };
  assert.deepEqual(Object.keys(cases).sort(), Object.keys(COMMENT_NETWORKS).sort());
  for (const [network, shown] of Object.entries(cases)) {
    const read = readOwnAccount(network, shown);
    assert.equal(read.state, "signedIn", network);
    assert.match(read.handle, /^acme/, network);
  }
  assert.equal(readOwnAccount("facebook", page("https://www.facebook.com/profile.php?id=1000123")).handle, "1000123");
});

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

test("signed out is told apart from unreadable", () => {
  assert.equal(readOwnAccount("reddit", page("https://www.reddit.com/login/?dest=x")).state, "signedOut");
  assert.equal(readOwnAccount("youtube", page("https://accounts.google.com/v3/signin")).state, "signedOut");
  assert.equal(readOwnAccount("linkedin", page("https://www.linkedin.com/authwall?trk=x")).state, "signedOut");
  assert.equal(readOwnAccount("threads", page("https://www.threads.com/", [button("Log in")])).state, "signedOut");
});

test("only the exact name counts in the switcher", () => {
  const shown = page("https://www.youtube.com/channel_switcher", [button("Acme Labs @acme-labs 3 subscribers")], "");
  assert.equal(isInSwitcher("youtube", shown, "acme-labs"), true);
  assert.equal(isInSwitcher("youtube", shown, "@ACME-labs"), true);
  assert.equal(isInSwitcher("youtube", shown, "acme"), false);
});

test("the check waits for a slow page, compares with the project's account, and never types", async () => {
  const url = ACCOUNT_READERS.reddit.url;
  const slow = fakeBrowser({ [url]: [page(url), page("https://www.reddit.com/user/Acme_Dev/")] });
  assert.deepEqual(await checkAccount({ network: "reddit", wanted: "acme_dev", browser: slow, timing }), { outcome: "match", seen: "Acme_Dev", inSwitcher: false });
  const none = fakeBrowser({ [url]: page("https://www.reddit.com/user/acme_dev/") });
  assert.equal((await checkAccount({ network: "reddit", browser: none, timing })).seen, "acme_dev");
  const out = fakeBrowser({ [url]: page("https://www.reddit.com/login/") });
  assert.equal((await checkAccount({ network: "reddit", wanted: "acme_dev", browser: out, timing })).outcome, "signedOut");
});

test("another account: looks for the project's one in the site's own switcher, without picking it", async () => {
  const { url } = ACCOUNT_READERS.x;
  const home = page("https://x.com/home", [link("Profile", "https://x.com/other_brand"), button("Follow @other_brand"), button("Account menu")]);
  const has = fakeBrowser({ [url]: home }, page("https://x.com/home", [button("Acme @acme_dev"), button("Log out @other_brand")]));
  assert.deepEqual(await checkAccount({ network: "x", wanted: "acme_dev", browser: has, timing }), { outcome: "otherAccount", seen: "other_brand", inSwitcher: true });
  assert.deepEqual(has.log, [["goto", url], ["click", "Account menu"]]);
  const lacks = fakeBrowser({ [url]: home }, page("https://x.com/home", [button("Add an existing account")]));
  assert.equal((await checkAccount({ network: "x", wanted: "acme_dev", browser: lacks, timing })).inSwitcher, false);
  const reddit = fakeBrowser({ [ACCOUNT_READERS.reddit.url]: page("https://www.reddit.com/user/other_brand/") });
  assert.equal((await checkAccount({ network: "reddit", wanted: "acme_dev", browser: reddit, timing })).inSwitcher, false);
  assert.equal(reddit.log.length, 1, "a site without a reliable switcher is not explored");
});
