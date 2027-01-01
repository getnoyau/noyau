// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { useAccount } from "./account-check.js";
import { AccountLeases } from "./account-leases.js";
import { switcherControl } from "./account-readers.js";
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
        useAccount: ({ network, wanted, canSwitch, remember, from }) => useAccount({ network, wanted, canSwitch, remember, from, browser: madeUpX(world), timing: { looks: 2, everyMs: 0, settleMs: 0 } }),
        readAccount: async () => (world.isUnreadable ? { state: "unreadable" } : world.front ? { state: "signedIn", handle: world.front } : { state: "signedOut" }),
      },
    });
    await comments.load();
    return { comments, leases, guard };
  };
  const noyau = await open();
  const card = async (project, handle, by, number, service = noyau.comments) => {
    await service.setNetwork(project, "x", { isOn: true, handle, mode: "browserAuto", confirmRisk: true, confirmSwitch: true });
    await service.startRound(project, by);
    return service.propose(project, { network: "x", url: `https://x.com/someone/status/${number}`, author: `author${number}`, title: "How do you run several agents?", publishedAt: "2026-12-26T06:00:00Z", score: 85, reason: "A real question.", text: `Running each agent in its own worktree stopped the merge conflicts for us, case ${number}.` }, by);
  };
  const act = (by, action, pageUrl = POST, browserKind = "lent") => noyau.guard.assertBrowserAction({ sessionId: by.agentId, profileId: "me", actor: "agent", action, pageUrl, browserKind });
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

test("an account that is not signed in is never chosen: the comment stays in the list and the page says what to do", async (t) => {
  const { comments, leases, world, card, statusOf } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  world.signedIn = ["personal", "acme_official"];
  await assert.rejects(comments.claimCard("p1", acme.id, ONE), (error) => refusedWith("accountMissing")(error) && /sign in to acme there/.test(error.message));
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

test("in the site's menu only the exact account is chosen, and never one of two", () => {
  const page = (url, ...labels) => ({ url, controls: labels.map((label) => ({ label })) });
  const nothing = new Set();
  const x = (...labels) => switcherControl("x", page("https://x.com/home", ...labels), "acme", nothing)?.label;
  assert.equal(x("Acme @acme", "Acme @acme_official"), "Acme @acme");
  assert.equal(x("@acme and @beacon"), undefined);
  assert.equal(x("Acme @acme", "Brand @acme"), undefined);
  assert.equal(switcherControl("instagram", page("https://www.instagram.com/", "acme.cc", "acme.cc2"), "acme.cc", nothing).label, "acme.cc");
  assert.equal(switcherControl("youtube", page("https://www.youtube.com/channel_switcher", "@Acme • 12 subscribers"), "acme").label, "@Acme • 12 subscribers");
  assert.equal(switcherControl("youtube", page("https://www.youtube.com/", "@Acme • 12 subscribers"), "acme"), null, "the home page only suggests channels");
});
