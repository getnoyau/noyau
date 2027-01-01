// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AccountLeases } from "./account-leases.js";
import { CommentService } from "./comment-service.js";
import { incomingId, isLinkToOwnPost, proveOwnPost, readIncoming } from "./own-posts.js";

const timing = { looks: 2, everyMs: 0 };
const link = (href) => ({ tag: "a", label: "", href });

test("only the exact address of the account's own post counts", () => {
  const yes = [
    ["youtube", "https://www.youtube.com/watch?v=abc123&t=4s", "abc123"], ["youtube", "https://www.youtube.com/shorts/abc123", "abc123"],
    ["instagram", "https://www.instagram.com/p/Cx-9/", "Cx-9"], ["instagram", "https://www.instagram.com/acme/reel/Cx-9/?utm=1", "Cx-9"],
    ["tiktok", "https://www.tiktok.com/@Acme/video/77", "77"], ["threads", "https://www.threads.com/@acme/post/T_1", "T_1"], ["x", "https://twitter.com/acme/status/12/photo/1", "12"],
  ];
  for (const [network, href, key] of yes) assert.equal(isLinkToOwnPost(network, href, key, "acme"), true, href);
  const no = [
    ["youtube", "https://www.youtube.com/watch?v=abc1234", "abc123"], ["youtube", "https://youtube.com.evil.example/watch?v=abc123", "abc123"],
    ["instagram", "https://www.instagram.com/other/p/Cx-9/", "Cx-9"], ["tiktok", "https://www.tiktok.com/@other/video/77", "77"],
    ["x", "https://x.com/other/status/12", "12"], ["x", "https://x.com/acme/status/123", "12"], ["x", "https://x.com/acme?next=/acme/status/12", "12"], ["threads", "javascript:alert(1)", "T_1"],
    // Networks where an address does not say whose post it is.
    ["reddit", "https://www.reddit.com/r/tips/comments/ab1/", "ab1"], ["facebook", "https://www.facebook.com/acme/posts/99", "99"],
  ];
  for (const [network, href, key] of no) assert.equal(isLinkToOwnPost(network, href, key, "acme"), false, href);
});

const chrome = (pages) => { let at = ""; const log = []; return { log, goto: async (url) => { at = url; log.push(url); }, read: async () => ({ url: at, text: "", controls: [], ...pages[at] }) }; };

test("ownership is proved on the account's own page, and nothing unclear proves it", async () => {
  const prove = (network, postKey, pages) => proveOwnPost({ network, handle: "@acme", postKey, browser: chrome(pages), timing }).then(({ outcome }) => outcome);
  const profile = "https://x.com/acme";
  assert.equal(await prove("x", "12", { [profile]: { controls: [link("https://x.com/acme/status/12")] } }), "proven");
  assert.equal(await prove("x", "12", { [profile]: { controls: [link("https://x.com/other/status/12")] } }), "notFound", "a repost");
  assert.equal(await prove("x", "12", { [profile]: { controls: [{ tag: "a", label: "acme/status/12", href: "" }] } }), "noLinks", "this reader gives no address");
  assert.equal(await prove("x", "12", { [profile]: { text: "https://x.com/acme/status/12", controls: [link("https://x.com/home")] } }), "notFound", "an address written in the text");
  assert.equal(await prove("x", "12", { [profile]: { captcha: true } }), "unreadable");
  assert.equal(await prove("x", "12", { [profile]: { url: "https://x.com/i/flow/login" } }), "signedOut");
  assert.notEqual(await prove("x", "12", { [profile]: { url: "https://x.com/other", controls: [link("https://x.com/acme/status/12")] } }), "proven", "another page than the profile");
  const shorts = "https://www.youtube.com/@acme/shorts";
  assert.equal(await prove("youtube", "s1", { [shorts]: { controls: [link("https://www.youtube.com/shorts/s1")] } }), "proven", "the second page is read too");
  assert.equal(await prove("facebook", "99", {}), "unreadable");
  assert.equal(await prove("x", "12", {}), "unreadable", "a page with nothing on it yet");
  assert.equal(await prove("x", "12", { [profile]: { hasGap: true, links: [{ label: "acme/status/12", href: "" }] } }), "unreadable", "a page read in part");
  assert.equal(await prove("x", "12", { [profile]: { hasGap: true, links: [link("https://x.com/home")] } }), "unreadable", "the post may be in the part that is missing");
});

const PAGE = ["Acme", "New release", "fan_one", "2h", "Does it work", "on Linux too?", "3 likes", "Reply", "angry", "1d", "It was nice at first", "but I want a refund now, please answer me quickly", "Reply", "cut_off", "3d", "I tried it and…", "more", "Reply"].join("\n");
test("the comment is read on the page: another post, another author, a cut or an incomplete copy waits for a person", () => {
  const read = (author, text, page = {}) => readIncoming({ network: "instagram", page: { url: "https://www.instagram.com/p/Cx-9/", text: PAGE, ...page }, postKey: "Cx-9", author, text });
  const good = read("@fan_one", "Does it work\non Linux too?");
  assert.deepEqual([good.ok, good.around], [true, "2h\nDoes it work\non Linux too?\n3 likes"]);
  assert.equal(read("fan_one", "Does it work on Mars?").code, "parentUnreadable");
  assert.match(read("fan_one", "Does it work").around, /on Linux too\?/, "a short part left out reaches the safety rules");
  assert.equal(read("angry", "It was nice at first").code, "incomingPartial");
  assert.equal(read("fan_one", "It was nice at first\nbut I want a refund now, please answer me quickly").code, "parentUnreadable", "the author is not the one of the page");
  assert.equal(read("cut_off", "I tried it and…").code, "incomingCut");
  assert.equal(read("fan_one", "Does it work\non Linux too?", { url: "https://www.instagram.com/p/Other/" }).code, "otherPage");
  const answered = PAGE.replace("Reply\nangry", "Reply\nView replies\n@acme\nYes it does\nangry");
  const again = (own) => readIncoming({ network: "instagram", page: { url: "https://www.instagram.com/p/Cx-9/", text: answered }, postKey: "Cx-9", author: "fan_one", text: "Does it work\non Linux too?", own });
  assert.deepEqual([again("acme").code, again("somebody").code], ["hasAnswers", "hasAnswers"]);
  assert.equal(read("fan_one", "").ok, false);
  assert.equal(incomingId({ postKey: "a", author: "@Fan", text: "Hi  there" }), incomingId({ postKey: "a", author: "fan", text: "hi there" }));
  assert.notEqual(incomingId({ postKey: "a", author: "fan", text: "Hi" }), incomingId({ postKey: "b", author: "fan", text: "Hi" }));
});

const bob = (network, text, { controls, words = "Great product", own } = {}) => {
  const url = { youtube: "https://www.youtube.com/watch?v=abc123", x: "https://x.com/acme/status/12", threads: "https://www.threads.com/@acme/post/T_1", tiktok: "https://www.tiktok.com/@acme/video/77" }[network];
  return readIncoming({ network, page: { url, text: text.join("\n"), controls }, postKey: { youtube: "abc123", x: "12", threads: "T_1", tiktok: "77" }[network], author: "bob", text: words, own });
};

test("a comment that already has answers waits for a person: ours may be folded, or further down the page", () => {
  const youtube = (...rest) => bob("youtube", ["Version 2", "@bob", "2 hours ago", "Great product", "3", "Reply", ...rest], { own: "acme" });
  assert.equal(youtube("2 replies", "@carl", "1 day ago", "Nice", "Reply").code, "hasAnswers");
  assert.equal(youtube("2 replies", "@dan", "1 hour ago", "I agree with you", "4", "Reply", "@acme", "1 hour ago", "Thanks!", "Reply").code, "hasAnswers");
  assert.equal(youtube("12", "View all 3 replies").code, "hasAnswers");
  assert.equal(bob("youtube", ["Version 2", "@bob", "2 hours ago", "Great product", "Reply (2)", "@carl", "1 day ago", "Nice"]).code, "hasAnswers", "the count on the button itself");
  assert.equal(youtube("@carl", "1 day ago", "Nice", "Reply", "2 replies").ok, true, "the answers of the next comment are not this one's");
});

const BY = { agentId: "a1", name: "Agent", profileId: "me" };
const POST = "https://www.instagram.com/p/Cx-9/";
async function start(t, { proof = async () => ({ outcome: "proven" }), consent = true } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-own-posts-"));
  const world = { front: "acme", page: { url: POST, text: PAGE }, proofs: [], checked: [] };
  const leases = new AccountLeases({ file: path.join(dir, "leases.json") });
  await leases.load();
  t.after(async () => { await leases.store.queue; await fs.rm(dir, { recursive: true, force: true }); });
  const comments = new CommentService({
    file: path.join(dir, "comments.json"), leases,
    ownAnswerChecker: async (input) => { world.checked.push(input); return { action: "auto", verdict: "yes" }; },
    deps: {
      runStatus: () => world.status || "active", projectProfileId: () => "me", projectDocs: async () => "It works on Linux.", chromeWay: () => ({ way: "extension", isUndecided: false }), readsComments: () => true,
      readAgentPage: async () => world.page,
      useAccount: async ({ wanted }) => (world.front === wanted ? { outcome: "match", seen: wanted, inSwitcher: false, earlier: "" } : { outcome: "otherAccount", seen: world.front, inSwitcher: false, earlier: "" }),
      readAccount: async () => ({ state: "signedIn", handle: world.front }),
      proveOwnPost: async (input) => { world.proofs.push(input); return proof(input); },
    },
  });
  await comments.load();
  const settings = { ownAnswersOn: true, handle: "acme", ownMode: "browserAuto" };
  if (!consent) return { comments, settings };
  await comments.setNetwork("p1", "instagram", { ...settings, confirmOwnConsent: true });
  await comments.startRound("p1", BY);
  const answer = (extra = {}) => comments.proposeOwnAnswer("p1", { network: "instagram", url: POST, author: "fan_one", title: "New release", incomingText: "Does it work\non Linux too?", text: "Yes, it runs on Linux as well, from the same download page.", ...extra }, BY);
  return { comments, leases, world, answer };
}

test("an answer under our own post: read on the page, proved at the claim, then sent like any other", async (t) => {
  const { comments, leases, world, answer } = await start(t);
  const card = await answer();
  assert.deepEqual([card.status, card.mode, card.checkVerdict, card.serverVerifiedOwnPost], ["ready", "browserAuto", "yes", false]);
  assert.equal(world.proofs.length, 0, "the proof is read in the session that sends");
  assert.deepEqual(comments.brief("p1").readyToSend.map(({ id, isOwnAnswer }) => [id, isOwnAnswer]), [[card.id, true]]);
  const claim = await comments.claimCard("p1", card.id, BY);
  assert.deepEqual([claim.account, world.proofs[0].handle, world.proofs[0].postKey], ["acme", "acme", "Cx-9"]);
  assert.equal((await comments.checkClaim("p1", card.id, BY)).isRight, true);
  await assert.rejects(comments.reportSend("p1", card.id, { outcome: "sent" }, BY), { code: "notPressed" });
  await comments.notePress("p1", card.id, true);
  comments.deps.showsAnswer = async () => true;
  assert.equal((await comments.reportSend("p1", card.id, { outcome: "sent" }, BY)).status, "sent");
  assert.equal(leases.active("me", "instagram"), null);
  assert.equal((await answer()).code, "sameComment", "never answered twice, whatever --parent says");
  assert.equal((await answer({ parentCommentId: "made-up" })).code, "sameComment");
});

test("before anything is typed the comment is read again: gone, changed, or already answered, it waits for a person", async (t) => {
  for (const [page, code] of [
    [PAGE.replace("on Linux too?", "on Mars?"), "parentUnreadable"], [PAGE.replace("3 likes", "I want a refund"), "refund"],
    [PAGE.replace("Reply\nangry", "Reply\nView replies\nacme\n1h\nYes it does\nangry"), "hasAnswers"],
  ]) {
    const { comments, leases, world, answer } = await start(t);
    const card = await answer();
    await comments.claimCard("p1", card.id, BY);
    world.page = { url: "https://www.instagram.com/acme/", text: "" };
    await assert.rejects(comments.checkClaim("p1", card.id, BY), (error) => error.code === "noChromePage", "another page: open the post, then ask again");
    world.page = { url: POST, text: page };
    await assert.rejects(comments.checkClaim("p1", card.id, BY), (error) => error.code === code);
    assert.throws(() => leases.assertAction({ sessionId: "a1", profileId: "me", action: { type: "type", text: card.text }, pageUrl: POST }), (error) => error.code === "accountStopped");
    await comments.reportSend("p1", card.id, { outcome: "notSent" }, BY);
    const [waiting] = comments.view("p1").queue;
    assert.deepEqual([waiting.status, waiting.needsPerson, waiting.escalationCode], ["ready", true, code]);
    await assert.rejects(comments.claimCard("p1", card.id, BY), (error) => error.code === "needsPerson");
  }
  const { comments, leases, world, answer } = await start(t);
  const card = await answer();
  await comments.claimCard("p1", card.id, BY);
  world.page = { url: POST, text: PAGE.replace("3 likes", "4 likes").replace("2h", "1d") };
  assert.equal((await comments.checkClaim("p1", card.id, BY)).isRight, true, "a like more is not a change");
  leases.assertAction({ sessionId: "a1", profileId: "me", action: { type: "type", text: card.text }, pageUrl: POST });
  world.page = { url: POST, text: `${PAGE}\n${card.text}` };
  assert.equal((await comments.checkClaim("p1", card.id, BY)).isRight, true, "typed: the page now holds our own words");
});

test("a post that is not proved ours is never answered, and the card waits for a person", async (t) => {
  const { comments, leases, answer } = await start(t, { proof: async () => ({ outcome: "notFound" }) });
  const card = await answer();
  await assert.rejects(comments.claimCard("p1", card.id, BY), (error) => error.code === "postNotProven");
  const [waiting] = comments.view("p1").queue;
  assert.deepEqual([waiting.status, waiting.needsPerson, waiting.escalationCode, leases.active("me", "instagram")], ["ready", true, "postNotProven", null]);
  await assert.rejects(comments.claimCard("p1", card.id, BY), (error) => error.code === "needsPerson");
});
