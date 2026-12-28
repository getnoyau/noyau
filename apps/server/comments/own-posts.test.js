// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AccountLeases } from "./account-leases.js";
import { CommentService } from "./comment-service.js";
import { isSameIncoming } from "./comment-rules.js";
import { buttonAt, incomingId, mayBeOwnPage, isLinkToOwnPost, proveOwnPost, readIncoming } from "./own-posts.js";
import { setupOf } from "./setup-state.js";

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

test("the words of a commenter never end the reading of the comment", () => {
  const youtube = (...rest) => bob("youtube", ["Version 2", "@bob", "2 hours ago", "Great product", ...rest]);
  assert.equal(youtube("Reply asap, I want a refund", "my lawyer will write", "3", "Reply").code, "incomingPartial");
  assert.equal(youtube("Reply", "I want a refund", "my lawyer will write", "3", "Reply").code, "incomingEndUnclear", "a line that is exactly the button's word");
  assert.equal(youtube("3", "Beantwoorden", "@carl", "1 day ago", "Nice").code, "incomingEndUnclear", "a language whose button is not known");
  assert.equal(youtube("refund?", "3", "Reply").around, "2 hours ago\nGreat product\nrefund?\n3");
  for (const next of [[], ["@carl", "1 day ago", "Nice"], ["12", "@carl", "1 day ago", "Nice"]]) assert.equal(youtube("3", "Reply", ...next).around, "2 hours ago\nGreat product\n3", next.join());
  assert.equal(readIncoming({ network: "youtube", page: { url: "https://www.youtube.com/watch?v=abc123", text: "@bob\n2 hours ago\nGreat product\nReply", isTruncated: true }, postKey: "abc123", author: "bob", text: "Great product" }).code, "incomingEndUnclear", "the page was cut there");
  const named = ["Clips", "bob", "Great product", "2d ago", "Reply", "Carl Smith", "Nice", "1d ago", "Reply"];
  assert.equal(bob("tiktok", named).code, "incomingEndUnclear");
  assert.equal(bob("tiktok", named, { controls: [{ tag: "a", label: "Carl Smith", href: "https://www.tiktok.com/@carl" }] }).ok, true, "a name that links to its profile");
});

test("the last comment of a page ends at its own button, whatever the site shows below, unless that speaks of answers", () => {
  const last = (rest, extra = {}) => readIncoming({ network: "youtube", page: { url: "https://www.youtube.com/watch?v=abc123", text: ["Version 2", "@bob", "2 hours ago", "Great product", "3", "Reply", ...rest].join("\n"), ...extra }, postKey: "abc123", author: "bob", text: "Great product" });
  assert.equal(last(["Up next", "Another video", "12:04"]).around, "2 hours ago\nGreat product\n3");
  assert.equal(last(["Up next"], { isTruncated: true }).code, "incomingEndUnclear", "the end of the page is missing");
  assert.equal(last(["Acme and 2 others replied", "Up next"]).code, "incomingEndUnclear");
  assert.equal(last(["my lawyer will write", "Reply"]).code, "incomingEndUnclear", "the button below is the real one");
});

test("a comment that already has answers waits for a person: ours may be folded, or further down the page", () => {
  const youtube = (...rest) => bob("youtube", ["Version 2", "@bob", "2 hours ago", "Great product", "3", "Reply", ...rest], { own: "acme" });
  assert.equal(youtube("2 replies", "@carl", "1 day ago", "Nice", "Reply").code, "hasAnswers");
  assert.equal(youtube("2 replies", "@dan", "1 hour ago", "I agree with you", "4", "Reply", "@acme", "1 hour ago", "Thanks!", "Reply").code, "hasAnswers");
  assert.equal(youtube("12", "View all 3 replies").code, "hasAnswers");
  assert.equal(bob("youtube", ["Version 2", "@bob", "2 hours ago", "Great product", "Reply (2)", "@carl", "1 day ago", "Nice"]).code, "hasAnswers", "the count on the button itself");
  assert.equal(youtube("@carl", "1 day ago", "Nice", "Reply", "2 replies").ok, true, "the answers of the next comment are not this one's");
});

test("the pages that answers are read on: our profile and our posts, never another account's or another site", () => {
  const yes = [["x", "https://x.com/acme"], ["x", "https://x.com/acme/status/12"], ["youtube", "https://www.youtube.com/watch?v=abc123"], ["youtube", "https://www.youtube.com/@acme/videos"]];
  const no = [["x", "https://x.com/other/status/12"], ["x", "https://x.com/messages"], ["x", "https://bank.example/acme/status/12"], ["youtube", "https://www.youtube.com/@other/videos"], ["facebook", "https://www.facebook.com/acme"], ["x", ""]];
  for (const [network, url] of yes) assert.equal(mayBeOwnPage(network, url, "@acme"), true, url);
  for (const [network, url] of no) assert.equal(mayBeOwnPage(network, url, "@acme"), false, url);
  assert.equal(mayBeOwnPage("x", "https://x.com/acme", ""), false);
});

test("on X and Threads the comment goes on until the next author, and an end that is not clear waits for a person", () => {
  const x = (...rest) => bob("x", ["Bob", "@bob", "·", "2h", "Great product", ...rest]);
  const all = ["I use it daily", "With my team", "Every morning", "But I want a refund now", "1", "2"];
  assert.equal(x(...all, "Carl", "@carl").code, "incomingEndUnclear");
  assert.equal(x(...all, "Carl", "@carl", "·", "1h").code, "incomingPartial");
  assert.equal(x("1", "2").code, "incomingEndUnclear", "the last comment of the page");
  assert.match(x("a refund?", "1", "Carl", "@carl", "·", "1h", "Me too").around, /a refund\?/);
  assert.equal(x("@acme", "a refund?", "Carl", "@carl", "·", "1h").around.includes("a refund?"), true, "a mention is not an author");
  assert.equal(bob("threads", ["bob", "2h", "Great product", "refund", "3", "1", "carl", "1h", "Nice"]).around.includes("refund"), true, "a word above a count is not an author");
  assert.equal(bob("x", ["Bob", "@bob", "·", "2h", "Great product", "1", "Acme", "@acme", "·", "1h", "Thanks!"], { own: "acme" }).code, "maybeAnswered");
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

test("no address on the page, or a Chrome that closes: the answer stays in the list and the network says so", async (t) => {
  let isBroken = false;
  const { comments, leases, answer } = await start(t, { proof: async () => { if (isBroken) throw new Error("Chrome closed"); return { outcome: "noLinks" }; } });
  const card = await answer();
  await assert.rejects(comments.claimCard("p1", card.id, BY), (error) => error.code === "proofUnread");
  const instagram = comments.view("p1").networks.find(({ id }) => id === "instagram");
  assert.deepEqual([instagram.setup.state, instagram.setup.code, comments.view("p1").queue[0].needsPerson], ["todo", "ownPostsUnread", undefined]);
  isBroken = true;
  await assert.rejects(comments.claimCard("p1", card.id, BY), /Chrome closed/);
  assert.equal(leases.active("me", "instagram"), null);
});

test("a refund, a cut comment, another account and a missing consent stop it", async (t) => {
  const { comments, world, answer } = await start(t);
  world.page = { url: POST, text: PAGE.replace("3 likes", "I want a refund") };
  assert.equal((await answer()).escalationCode, "refund", "the agent did not copy that line, the page shows it");
  world.page = { url: POST, text: PAGE };
  assert.equal((await answer({ author: "cut_off", incomingText: "I tried it and…" })).escalationCode, "incomingCut");
  assert.equal(world.checked.length, 0, "what waits for a person is not sent to the check model");
  const longer = await start(t);
  longer.world.page = { url: POST, text: PAGE.replace("3 likes", "and on Mac?") };
  await longer.answer();
  assert.match(longer.world.checked[0].incomingText, /and on Mac\?/, "the check model reads the page, not the agent's copy");
  world.page = null;
  await assert.rejects(answer({ author: "angry" }), (error) => error.code === "noChromePage");
  const other = await start(t);
  const card = await other.answer();
  other.world.front = "beacon";
  await assert.rejects(other.comments.claimCard("p1", card.id, BY), (error) => error.code === "accountMissing");
  assert.equal(other.world.proofs.length, 0);
  other.world.front = "acme";
  await other.comments.claimCard("p1", card.id, BY);
  await other.comments.setNetwork("p1", "instagram", { ownAnswersOn: false });
  await assert.rejects(other.comments.checkClaim("p1", card.id, BY), (error) => error.code === "consentGone");
  const { comments: fresh, settings } = await start(t, { consent: false });
  await assert.rejects(fresh.setNetwork("p1", "instagram", settings), (error) => error.code === "consentNotConfirmed");
  await assert.rejects(fresh.setNetwork("p1", "facebook", { ...settings, confirmOwnConsent: true }), (error) => error.code === "modeNotOffered");
  await fresh.setNetwork("p1", "instagram", { ...settings, ownMode: "auto", confirmOwnConsent: true });
  await assert.rejects(fresh.setNetwork("p1", "instagram", { ownMode: "browserAuto" }), (error) => error.code === "consentNotConfirmed", "a yes to the API is not a yes to the computer");
  assert.ok(comments);
});

test("one comment never gives two cards, whatever part of it the agent copied or where its id came from", async (t) => {
  const { world, answer } = await start(t);
  const both = await Promise.all([answer(), answer()]);
  assert.deepEqual(both.map(({ status }) => status).sort(), ["ready", "refused"]);
  assert.equal(both.find(({ status }) => status === "refused").code, "sameComment");
  const part = await answer({ incomingText: "Does it work" });
  assert.deepEqual([part.status, part.code], ["refused", "sameComment"]);
  world.page = { url: POST, text: `${PAGE}\nfan_one\n1h\nIs there a Windows build?\nReply` };
  assert.equal((await answer({ incomingText: "Is there a Windows build?", text: "Yes, Windows is supported too, from the same download page as Linux." })).status, "ready", "another comment of the same person");
  const other = { postKey: "1", author: "@Fan", incomingText: "Does it  work" };
  assert.equal(isSameIncoming("x", { ...other, parentCommentId: "api-1" }, { ...other, author: "fan", parentCommentId: "web-1" }), true, "answered through the API before");
  assert.equal(isSameIncoming("x", { ...other, parentCommentId: "api-1" }, { ...other, parentCommentId: "api-2" }), false);
  assert.equal(isSameIncoming("x", { ...other, parentCommentId: "web-1" }, { ...other, postKey: "2", parentCommentId: "web-2" }), false);
});

test("the whole page is read for our own answers only: this agent, its open round, our pages, then the site of the claimed answer", async (t) => {
  const { comments, world, answer } = await start(t);
  const uses = (url, sessionId = "a1") => comments.answersOwnPosts({ projectId: "p1", sessionId, url });
  assert.deepEqual([uses(POST), uses("https://www.instagram.com/acme/"), uses("https://www.instagram.com/other/"), uses("https://bank.example/"), uses("https://x.com/acme")], [true, true, false, false, false]);
  assert.equal(uses(POST, "a2"), false, "another agent");
  const card = await answer();
  await comments.claimCard("p1", card.id, BY);
  assert.deepEqual([uses("https://www.instagram.com/other/"), uses("https://x.com/acme")], [true, false], "the site of the claimed answer");
  world.status = "paused";
  assert.equal(uses(POST), false);
  world.status = "active";
  await comments.reportSend("p1", card.id, { outcome: "notSent" }, BY);
  await comments.endRound("p1", { found: 1 }, BY);
  assert.equal(uses(POST), false, "the round is over");
});

test("a computer that cannot read a whole page says it is coming, and never asks for a piece that would not be enough", () => {
  const settings = { ownAnswersOn: true, handle: "acme", ownMode: "browserAuto", accountCheck: { at: 1, handle: "acme", outcome: "match", seen: "acme" } };
  const missing = { code: "screenHelper", action: "computer", alsoAction: "chrome", message: "Install the helper." };
  const state = (extra) => { const { code, action, alsoAction } = setupOf({ network: "youtube", settings, runStatus: "active", now: 2, ...extra }); return [code, action, alsoAction]; };
  assert.deepEqual(state({ readingNeeds: "helper", missing }), ["answersNeedHelper", "byHand", "chrome"], "a Mac: the helper alone would not read the page");
  assert.deepEqual(state({}), ["answersComing", "byHand", undefined]);
  assert.deepEqual(state({ missing }), ["screenHelper", "computer", "chrome"], "a computer that reads pages once this piece is there");
  assert.equal(state({ readsComments: true, readingNeeds: "helper" })[0], "signedIn", "a Chrome already connected");
});

// What the screen's reader gives: each line says what it is.
const screenPage = (lines, extra = {}) => ({ url: "https://www.youtube.com/watch?v=abc123DEF45", text: lines.map(([, text]) => text).join("\n"), lines: lines.map(([kind, text]) => ({ kind, text })), controls: [], links: [], hasGap: false, isTruncated: false, ...extra });
const YOUTUBE = [
  ["link", "@tom"], ["link", "3 hours ago"], ["text", "Same line"], ["text", "Same line"], ["text", "I want a refund"], ["button", "Like this comment"], ["text", "12"], ["button", "Dislike this comment"], ["button", "Reply"],
  ["link", "@sam"], ["link", "2 days ago"], ["text", "Reply"], ["text", "is what I wait for"], ["button", "Like this comment"], ["text", "3"], ["button", "Dislike this comment"], ["button", "Reply"], ["button", "2 replies"],
  ["link", "@ana"], ["link", "3 days ago"], ["text", "Nice"], ["button", "Read more"], ["button", "Like this comment"], ["button", "Reply"],
  ["link", "@bob"], ["link", "4 days ago"], ["text", "Good work"], ["button", "Like this comment"], ["text", "1"], ["button", "Reply"],
];
test("on the screen: a button is the site's, whatever a person wrote, and a hole in the page waits for a person", () => {
  const find = (author, text, extra) => readIncoming({ network: "youtube", page: screenPage(YOUTUBE, extra), postKey: "abc123DEF45", author, text });
  const tom = find("tom", "Same line\nSame line\nI want a refund");
  assert.equal(tom.ok, true, tom.detail);
  assert.match(tom.around, /refund/);
  assert.equal(find("tom", "Same line\nI want a refund").code, undefined);
  assert.match(find("tom", "Same line\nI want a refund").around, /^3 hours ago\nSame line\nSame line/, "what the agent left out is read all the same");
  assert.equal(find("sam", "Reply\nis what I wait for").code, "hasAnswers");
  assert.equal(find("ana", "Nice").code, "incomingCut");
  assert.equal(find("bob", "Good work").ok, true);
  assert.equal(find("bob", "Good work", { isTruncated: true }).code, "incomingEndUnclear", "the last one read, on a page whose end is missing");
  assert.equal(find("tom", "Same line\nSame line\nI want a refund", { isTruncated: true }).ok, true);
  assert.equal(find("tom", "Same line\nSame line\nI want a refund", { hasGap: true }).code, "pagePartial");
  assert.equal(find("bob", "Like this comment").code, "parentUnreadable", "a button is nobody's comment");
  const written = YOUTUBE.map(([kind, text]) => (text === "Reply" && kind === "button" ? ["text", text] : [kind, text]));
  assert.equal(readIncoming({ network: "youtube", page: screenPage(written), postKey: "abc123DEF45", author: "bob", text: "Good work" }).code, "incomingEndUnclear", "somebody's word never ends a comment");
});

test("TikTok: only the Post button of our own reply box, under that very comment, publishes the answer", () => {
  const person = (name, handle, words) => [["link", name, `https://www.tiktok.com/@${handle}`], ["text", "2h"], ["text", words], ["button", "Reply"], ["text", "3"]];
  const box = [["field", "Add a reply..."], ["button", "Emoji"], ["button", "Post"]];
  const video = [["field", "Add comment..."], ["button", "Post"]];
  const [dan, bob] = [person("Dan", "dan.1", "Nice"), person("Bob B", "bob_7", "Good work")];
  const read = (way, ...parts) => {
    const items = parts.flat().filter(([, text]) => way === "screen" || text !== "Emoji").map(([kind, text, href = ""], index) => ({ kind, text, href, center: { x: 1, y: index } }));
    const controls = items.filter(({ kind }) => kind !== "text").map(({ kind, text, href, center }) => ({ tag: { link: "a", button: "button", field: "div" }[kind], label: text, href, center }));
    const page = { url: "https://www.tiktok.com/@acme/video/77", controls, text: items.filter(({ kind }) => kind !== "field").map(({ text }) => text).join("\n"), ...(way === "screen" ? { lines: items.map(({ kind, text, center }) => ({ kind, text, center })) } : {}) };
    const found = readIncoming({ network: "tiktok", page, postKey: "77", author: "Bob B", text: "Good work", own: "acme", box: { answer: "Thank you" } });
    assert.equal(found.ok, true, found.detail);
    // Without it nothing is typed either.
    if (found.publishAt < 0) return null;
    const post = buttonAt({ network: "tiktok", page, at: found.publishAt, author: "Bob B" });
    return post && items[post.y].text === "Post" ? post.y - items.findIndex(({ text }) => text === "Bob B") : "no place";
  };
  for (const [way, at] of [["screen", 7], ["extension", 6]]) {
    assert.equal(read(way, dan, bob, box, video), at, `${way}: the box of the comment`);
    assert.equal(read(way, dan, bob, box), at, way);
    assert.equal(read(way, dan, bob, video), null, `${way}: only the box of a new comment is there`);
    assert.equal(read(way, dan, bob, [["button", "Post"]]), null, `${way}: a Post without its box`);
    assert.equal(read(way, dan, box, bob, video), null, `${way}: the box is under somebody else`);
    assert.equal(read(way, dan, bob, person("Eve", "eve", "Post"), video), null, `${way}: a word somebody wrote`);
    assert.equal(read(way, bob, box, dan, box, video), way === "screen" ? at : null, `${way}: two boxes, and no way to tell without the kind of each line`);
  }
});
