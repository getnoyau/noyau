// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { useAccount } from "./account-check.js";
import { AccountLeases, LEASE_IDLE_MS } from "./account-leases.js";
import { readAccountOnPost, switcherControl } from "./account-readers.js";
import { CommentService } from "./comment-service.js";
import { CommentSendGuard } from "./send-guard.js";

const MINUTE = 60_000;
const ONE = { agentId: "a1", name: "Agent one", profileId: "me" };
const TWO = { agentId: "a2", name: "Agent two", profileId: "me" };
const POST = "https://x.com/someone/status/1";
const refusedWith = (code) => (error) => { assert.equal(error.code, code, error.message); return true; };

// A made-up X: `signedIn` accounts in its menu, one in front. Clicking a name brings that account in front.
function madeUpX(world) {
  let menu = false;
  const page = () => ({
    url: "https://x.com/home", text: "",
    controls: !world.front ? [{ label: "Log in" }] : [
      { label: "Profile", href: `https://x.com/${world.front}` }, { label: `Account menu @${world.front}` }, { label: "Follow @stranger" },
      ...(menu ? world.signedIn.filter((name) => name !== world.front).map((name) => ({ label: `Display of ${name} @${name}`, name })) : []),
    ],
  });
  return {
    goto: async (url) => { menu = false; world.log.push(`goto ${url}`); if (world.breaks) throw new Error("Chrome closed"); },
    read: async () => page(),
    click: async (control) => {
      if (/^Account menu/.test(control.label)) { menu = true; return; }
      world.log.push(`switch ${control.name}`);
      if (!world.isStuck) world.front = control.name;
    },
  };
}

async function start(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-comment-lease-"));
  const stores = [];
  t.after(async () => { await Promise.all(stores.map((store) => store.queue)); await fs.rm(dir, { recursive: true, force: true }); });
  const clock = { now: Date.parse("2026-12-26T09:00:00Z") };
  const world = { front: "personal", signedIn: ["personal", "acme", "beacon"], log: [], alive: new Set(["a1", "a2"]) };
  const now = () => clock.now;
  let guard = null;
  const open = async () => {
    const leases = new AccountLeases({ file: path.join(dir, "leases.json"), now, isAgentAlive: (id) => world.alive.has(id), isPrepared: (where) => guard.holds(where) });
    await leases.load();
    stores.push(leases.store);
    guard = new CommentSendGuard({ now, leases });
    const comments = new CommentService({
      file: path.join(dir, "comments.json"), now, leases, sendGuard: guard,
      deps: {
        runStatus: () => "active", projectProfileId: () => "me", chromeWay: () => "extension", canRestoreAlone: () => true, checkAccount: async () => ({ outcome: "match", seen: world.front, inSwitcher: false }),
        useAccount: ({ network, wanted, remember, from }) => useAccount({ network, wanted, remember, from, browser: madeUpX(world), timing: { looks: 2, everyMs: 0, settleMs: 0 } }),
        readAccount: async () => (world.isUnreadable ? { state: "unreadable" } : world.front ? { state: "signedIn", handle: world.front } : { state: "signedOut" }),
      },
    });
    await comments.load();
    return { comments, leases, guard };
  };
  const noyau = await open();
  const card = async (project, handle, by, number, service = noyau.comments) => {
    await service.setNetwork(project, "x", { isOn: true, handle, mode: "browserAuto", confirmRisk: true });
    await service.startRound(project, by);
    return service.propose(project, { network: "x", url: `https://x.com/someone/status/${number}`, author: `author${number}`, title: "How do you run several agents?", publishedAt: "2026-12-26T06:00:00Z", score: 85, reason: "A real question.", text: `Running each agent in its own worktree stopped the merge conflicts for us, case ${number}.` }, by);
  };
  const act = (by, action) => noyau.guard.assertBrowserAction({ sessionId: by.agentId, profileId: "me", actor: "agent", action });
  const visit = (by, url = POST) => noyau.guard.assertBrowserOpen({ sessionId: by.agentId, profileId: "me", actor: "agent", url });
  const statusOf = (service, project, id) => service.state(project).cards.find((item) => item.id === id).status;
  return { ...noyau, clock, world, open, card, act, visit, statusOf };
}

test("two projects, two accounts, one Chrome: claimed together, one sends and the other waits, each with its own account", async (t) => {
  const { comments, world, card, statusOf } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  const beacon = await card("p2", "beacon", TWO, 2);
  const [first, second] = await Promise.allSettled([comments.claimCard("p1", acme.id, ONE), comments.claimCard("p2", beacon.id, TWO)]);
  assert.equal(first.status, "fulfilled");
  assert.equal(second.reason.code, "accountBusy");
  assert.deepEqual([first.value.account, world.front], ["acme", "acme"]);
  assert.equal(statusOf(comments, "p2", beacon.id), "ready", "the second comment is neither lost nor failed");
  await comments.reportSend("p1", acme.id, { outcome: "sent" }, ONE);
  assert.equal(world.front, "personal", "the earlier account is back");
  assert.equal((await comments.claimCard("p2", beacon.id, TWO)).account, "beacon");
  assert.equal(world.front, "beacon");
  await comments.reportSend("p2", beacon.id, { outcome: "sent" }, TWO);
  assert.equal(world.front, "personal");
});

for (const outcome of ["sent", "refused", "captcha", "notSent", "unknown"]) {
  test(`the earlier account is back after "${outcome}"`, async (t) => {
    const { comments, leases, world, card } = await start(t);
    const acme = await card("p1", "acme", ONE, 1);
    await comments.claimCard("p1", acme.id, ONE);
    assert.equal(world.front, "acme");
    await comments.reportSend("p1", acme.id, { outcome }, ONE);
    assert.deepEqual([world.front, leases.active("me", "x")], ["personal", null]);
  });
}

test("an account that is not signed in is never chosen: the comment stays in the list and the page says what to do", async (t) => {
  const { comments, leases, world, card, statusOf } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  world.signedIn = ["personal", "acme_official"];
  await assert.rejects(comments.claimCard("p1", acme.id, ONE), (error) => refusedWith("accountMissing")(error) && /sign in to acme in Chrome/.test(error.message));
  assert.deepEqual([world.front, statusOf(comments, "p1", acme.id), leases.active("me", "x")], ["personal", "ready", null]);
  assert.equal(comments.view("p1").networks.find(({ id }) => id === "x").setup.code, "otherAccount");
  world.front = "";
  await assert.rejects(comments.claimCard("p1", acme.id, ONE), refusedWith("accountMissing"));
  assert.equal(comments.view("p1").networks.find(({ id }) => id === "x").setup.code, "signedOut");
});

test("a click that changed nothing, and a Chrome that closes, both leave the comment in the list", async (t) => {
  const { comments, leases, world, card, statusOf } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  world.isStuck = true;
  await assert.rejects(comments.claimCard("p1", acme.id, ONE), refusedWith("accountMissing"));
  world.breaks = true;
  await assert.rejects(comments.claimCard("p1", acme.id, ONE), /Chrome closed/);
  assert.deepEqual([statusOf(comments, "p1", acme.id), leases.active("me", "x")], ["ready", null]);
});

test("nothing is typed or sent before the server read the account, and one reading serves one step", async (t) => {
  const { comments, clock, card, act, visit } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  const { text } = await comments.claimCard("p1", acme.id, ONE);
  visit(ONE);
  act(ONE, { type: "click", selector: "@1,2" });
  assert.throws(() => act(ONE, { type: "type", text }), refusedWith("accountUnchecked"));
  await comments.checkClaim("p1", acme.id, ONE);
  assert.throws(() => act(ONE, { type: "type", text: "one\ntwo" }), refusedWith("lineBreak"));
  act(ONE, { type: "type", text });
  assert.throws(() => act(ONE, { type: "click", selector: "@9,9" }), refusedWith("accountUnchecked"));
  assert.throws(() => act(ONE, { type: "press", key: "Enter" }), refusedWith("accountUnchecked"));
  await comments.checkClaim("p1", acme.id, ONE);
  clock.now += 2 * MINUTE;
  assert.throws(() => act(ONE, { type: "click", selector: "@9,9" }), refusedWith("accountUnchecked"), "an old reading no longer counts");
  await comments.checkClaim("p1", acme.id, ONE);
  act(ONE, { type: "click", selector: "@9,9" });
  assert.throws(() => act(ONE, { type: "click", selector: "@9,9" }), refusedWith("accountUnchecked"));
});

test("the account changes between typing and Send: nothing is sent, and the comment waits for its account", async (t) => {
  const { comments, world, card, act, visit } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  const { text } = await comments.claimCard("p1", acme.id, ONE);
  visit(ONE);
  await comments.checkClaim("p1", acme.id, ONE);
  act(ONE, { type: "type", text });
  world.front = "beacon";
  await assert.rejects(comments.checkClaim("p1", acme.id, ONE), refusedWith("accountStopped"));
  assert.throws(() => act(ONE, { type: "click", selector: "@9,9" }), refusedWith("accountStopped"));
  world.front = "acme";
  await assert.rejects(comments.checkClaim("p1", acme.id, ONE), refusedWith("accountStopped"), "it does not start again by itself");
  world.front = "beacon";
  const back = await comments.reportSend("p1", acme.id, { outcome: "notSent" }, ONE);
  assert.deepEqual([back.status, back.fallbackCode, world.front], ["ready", undefined, "beacon"], "the account the person chose stays");
});

test("an unreadable page, a network switched off and another agent: nothing is sent", async (t) => {
  const { comments, world, card, act, visit } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  const { text } = await comments.claimCard("p1", acme.id, ONE);
  visit(ONE);
  world.isUnreadable = true;
  await assert.rejects(comments.checkClaim("p1", acme.id, ONE), refusedWith("accountUnreadable"));
  assert.throws(() => act(ONE, { type: "type", text }), refusedWith("accountUnchecked"));
  world.isUnreadable = false;
  await assert.rejects(comments.checkClaim("p1", acme.id, TWO), refusedWith("claimOver"));
  await assert.rejects(comments.checkClaim("p2", acme.id, ONE), refusedWith("claimOver"));
  await comments.setNetwork("p1", "x", { mode: "copy" });
  await assert.rejects(comments.checkClaim("p1", acme.id, ONE), refusedWith("consentGone"));
  assert.throws(() => act(ONE, { type: "type", text }), refusedWith("accountStopped"));
});

test("the agent dies while it holds Chrome: the next one gets in, and the account of before both comes back", async (t) => {
  const { comments, leases, clock, world, card } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  const beacon = await card("p2", "beacon", TWO, 2);
  await comments.claimCard("p1", acme.id, ONE);
  await assert.rejects(comments.claimCard("p2", beacon.id, TWO), refusedWith("accountBusy"));
  world.alive.delete("a1");
  await comments.claimCard("p2", beacon.id, TWO);
  assert.equal(world.front, "beacon");
  await comments.reportSend("p2", beacon.id, { outcome: "sent" }, TWO);
  assert.equal(world.front, "personal", "not the account the dead agent had chosen");
  await comments.reportSend("p1", acme.id, { outcome: "unknown" }, ONE).catch(() => {});
  assert.deepEqual([world.front, leases.active("me", "x"), clock.now > 0], ["personal", null, true]);
});

test("an agent that says nothing for long loses its turn, and a restart does not give Chrome to two", async (t) => {
  const { comments, clock, card, open } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  const beacon = await card("p2", "beacon", TWO, 2);
  await comments.claimCard("p1", acme.id, ONE);
  const again = await open();
  await assert.rejects(again.comments.claimCard("p2", beacon.id, TWO), refusedWith("accountBusy"));
  clock.now += LEASE_IDLE_MS;
  await again.comments.claimCard("p2", beacon.id, TWO);
});

test("with no other comment, the earlier account of a dead agent comes back by itself, once, and never over the person's choice", async (t) => {
  const { comments, world, card } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  await comments.claimCard("p1", acme.id, ONE);
  await comments.recoverLeases();
  assert.equal(world.front, "acme", "a working agent is left alone");
  world.alive.delete("a1");
  world.isStuck = true;
  await comments.recoverLeases();
  const tries = world.log.length;
  await comments.recoverLeases();
  assert.equal(world.log.length, tries, "one try: the person's Chrome does not open pages all day");
  world.isStuck = false;
  world.alive.add("a1");
  const second = await card("p2", "beacon", TWO, 3);
  world.front = "acme";
  await comments.claimCard("p2", second.id, TWO);
  world.alive.delete("a2");
  world.front = "chosen_by_hand";
  await comments.recoverLeases();
  assert.equal(world.front, "chosen_by_hand");
});

test("while a comment holds the site, other agents stay out of it, and the holder does not drive the screen directly", async (t) => {
  const { comments, guard, card, act, visit } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  await comments.claimCard("p1", acme.id, ONE);
  assert.throws(() => visit(TWO), refusedWith("accountBusy"));
  assert.throws(() => act(TWO, { type: "navigate", url: POST }), refusedWith("accountBusy"));
  assert.throws(() => guard.assertBrowserOpen({ sessionId: "a2", profileId: "me", actor: "agent", url: "https://mobile.twitter.com/home" }), refusedWith("accountBusy"));
  visit(TWO, "https://example.com/");
  guard.assertBrowserOpen({ sessionId: "a9", profileId: "somebody-else", actor: "agent", url: POST });
  guard.assertBrowserOpen({ sessionId: "a2", profileId: "me", actor: "user", url: POST });
  assert.throws(() => guard.assertScreenAction({ sessionId: "a1", profileId: "me", actor: "agent", action: { type: "key", key: "Enter" } }), refusedWith("leaseScreen"));
  await assert.rejects(comments.checkNetwork("p2", "x"), refusedWith("accountBusy"));
});

test("a comment prepared for the person holds the site too", async (t) => {
  const { comments, guard, card, statusOf } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  guard.openPrepared({ cardId: "cc_other", projectId: "p2", profileId: "me", sessionId: "a2", network: "x", postUrl: POST, text: "Hello" });
  await assert.rejects(comments.claimCard("p1", acme.id, ONE), refusedWith("accountBusy"));
  assert.equal(statusOf(comments, "p1", acme.id), "ready");
});

test("in the site's menu only the exact account is chosen, and never one of two", () => {
  const page = (...labels) => ({ controls: labels.map((label) => ({ label })) });
  assert.equal(switcherControl("x", page("Acme @acme", "Acme @acme_official"), "acme").label, "Acme @acme");
  assert.equal(switcherControl("x", page("@acme and @beacon"), "acme"), null);
  assert.equal(switcherControl("x", page("Acme @acme", "Follow @acme"), "acme"), null);
  assert.equal(switcherControl("instagram", page("acme.cc", "acme.cc2"), "acme.cc").label, "acme.cc");
  assert.equal(switcherControl("youtube", page("@Acme • 12 subscribers"), "acme").label, "@Acme • 12 subscribers");
});

test("on the post itself, the author is never taken for the signed-in account", () => {
  const profile = (href) => ({ label: "Profile", href });
  assert.deepEqual(readAccountOnPost("tiktok", { url: "https://www.tiktok.com/@creator/video/1", controls: [profile("https://www.tiktok.com/@acme")] }), { state: "signedIn", handle: "acme" });
  assert.equal(readAccountOnPost("tiktok", { url: "https://www.tiktok.com/@creator/video/1", controls: [] }).state, "unreadable");
  assert.equal(readAccountOnPost("instagram", { url: "https://www.instagram.com/p/abc/", controls: [{ label: "creator's profile picture" }] }).state, "unreadable");
  assert.equal(readAccountOnPost("x", { url: "https://x.com/creator/status/1", controls: [{ tag: "button", label: "Account menu @acme" }, { tag: "button", label: "Follow @creator" }] }).handle, "acme");
  assert.equal(readAccountOnPost("youtube", { url: "https://www.youtube.com/watch?v=1", controls: [] }).state, "unreadable");
  assert.equal(readAccountOnPost("x", { url: "https://evil.example/", controls: [profile("https://x.com/acme")] }).state, "unreadable");
});
