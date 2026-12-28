// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkAccount, useAccount } from "./account-check.js";
import { AccountLeases, LEASE_IDLE_MS } from "./account-leases.js";
import { readAccountOnPost, switcherControl } from "./account-readers.js";
import { CommentService } from "./comment-service.js";
import { CommentSendGuard, sanitizePreparedText } from "./send-guard.js";
import { COMMENT_NETWORKS } from "../../../packages/shared/comment-networks.js";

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

test("a tab of the site opened before the claim cannot act in it, on the screen either", async (t) => {
  const { comments, guard, card, act, visit } = await start(t);
  visit(TWO);
  act(TWO, { type: "click", selector: "@1,2" });
  assert.equal(guard.needsAddress({ sessionId: "a2", profileId: "me", actor: "agent" }), false);
  const acme = await card("p1", "acme", ONE, 1);
  await comments.claimCard("p1", acme.id, ONE);
  assert.equal(guard.needsAddress({ sessionId: "a2", profileId: "me", actor: "agent" }), true);
  assert.equal(guard.needsAddress({ sessionId: "a1", profileId: "me", actor: "agent" }), false);
  for (const type of ["click", "type", "press", "scroll", "back", "reload", "upload", "fill-secret"]) {
    assert.throws(() => act(TWO, { type, text: "hi", key: "Enter" }), refusedWith("accountBusy"), type);
    assert.throws(() => act(TWO, { type, text: "hi", key: "Enter" }, ""), refusedWith("accountBusy"), `${type}, unknown address`);
  }
  act(TWO, { type: "read" });
  act(TWO, { type: "click", selector: "@1,2" }, "https://example.com/");
  act(TWO, { type: "click", selector: "@1,2" }, "", "server");
  guard.assertBrowserAction({ sessionId: "a2", profileId: "me", actor: "user", action: { type: "click" } });
  const screen = (windows) => guard.assertScreenAction({ sessionId: "a2", profileId: "me", actor: "agent", windows, action: { type: "click", x: 1, y: 2 } });
  assert.throws(() => screen(null), refusedWith("accountBusy"));
  assert.throws(() => screen([{ url: "", active: true }]), refusedWith("accountBusy"));
  assert.throws(() => screen([{ url: "https://example.com/", active: true }, { url: POST, active: false }]), refusedWith("accountBusy"), "a click also reaches a window behind");
  screen([{ url: "https://example.com/", active: true }]);
  screen([]);
  await comments.reportSend("p1", acme.id, { outcome: "sent" }, ONE);
  act(TWO, { type: "click", selector: "@1,2" });
});

test("while a comment is claimed only the named actions pass: no key before the text, and a new page forgets nothing", async (t) => {
  const { comments, card, act, visit } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  const { text } = await comments.claimCard("p1", acme.id, ONE);
  visit(ONE);
  act(ONE, { type: "scroll", deltaY: 300 });
  act(ONE, { type: "click", selector: "@1,2" });
  for (const type of ["select", "upload", "fill-secret", "script", "evaluate", "drag", "key", "keyboard", ""]) assert.throws(() => act(ONE, { type }), refusedWith("leaseAction"), type);
  assert.throws(() => act(ONE, { type: "press", key: "h" }), refusedWith("leaseAction"));
  await comments.checkClaim("p1", acme.id, ONE);
  assert.throws(() => act(ONE, { type: "press", key: "Enter" }), refusedWith("leaseAction"), "a fresh reading does not open the keyboard");
  act(ONE, { type: "type", text });
  // X keeps the text as a draft: after a new page, a click can still send it.
  for (const leave of [() => act(ONE, { type: "navigate", url: POST }), () => act(ONE, { type: "reload" }), () => visit(ONE)]) {
    await comments.checkClaim("p1", acme.id, ONE);
    leave();
    assert.throws(() => act(ONE, { type: "click", selector: "@9,9" }), refusedWith("accountUnchecked"));
    assert.throws(() => act(ONE, { type: "press", key: "Enter" }), refusedWith("accountUnchecked"));
  }
  act(ONE, { type: "scroll", deltaY: 300 });
});

test("a comment prepared for the person holds the site too", async (t) => {
  const { comments, guard, card, statusOf } = await start(t);
  const acme = await card("p1", "acme", ONE, 1);
  guard.openPrepared({ cardId: "cc_other", projectId: "p2", profileId: "me", sessionId: "a2", network: "x", postUrl: POST, text: "Hello" });
  await assert.rejects(comments.claimCard("p1", acme.id, ONE), refusedWith("accountBusy"));
  assert.equal(statusOf(comments, "p1", acme.id), "ready");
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

test("a lone Follow button, a lone mention or a feed link that names the account is never clicked", async () => {
  const home = "https://x.com/home";
  const names = { x: ["https://x.com/home", "Account menu @personal"], instagram: ["https://www.instagram.com/", "Switch"] };
  // shown: what the page has before the click on the menu; late: what appears after it.
  const run = async (network, { shown = [], late = [] }) => {
    const [url, opener] = names[network];
    const clicks = [];
    let isOpen = false;
    const own = { label: "Profile", href: network === "x" ? "https://x.com/personal" : "https://www.instagram.com/personal/" };
    const browser = { goto: async () => { isOpen = false; }, read: async () => ({ url, text: "@acme says hello", controls: [own, { tag: "button", label: opener }, ...shown, ...(isOpen ? late : [])] }), click: async (control) => { clicks.push(control.label); isOpen = true; } };
    const timing = { looks: 3, everyMs: 0, settleMs: 0 };
    const used = await useAccount({ network, wanted: "acme", browser, timing });
    const checked = await checkAccount({ network, wanted: "acme", browser, timing });
    assert.deepEqual([used.outcome, used.earlier, checked.inSwitcher], ["otherAccount", "", false], JSON.stringify({ shown, late }));
    assert.deepEqual(clicks, [opener, opener], "only the menu itself was clicked");
  };
  const button = (label) => ({ tag: "button", label });
  for (const label of ["Follow @acme", "Suivre @acme", "Seguir a @acme", "@acme folgen", "Follow back @acme", "Mute @acme", "Log out @acme"]) {
    await run("x", { shown: [button(label)] });
    await run("x", { late: [button(label)] });
    await run("x", { late: [{ ...button(label), inMenu: true }] });
  }
  await run("x", { shown: [{ tag: "a", label: "@acme", href: "https://x.com/acme" }] });
  await run("x", { late: [{ tag: "a", label: "@acme", href: "https://x.com/acme" }] });
  await run("x", { late: [{ tag: "a", label: "@acme", href: "" }] });
  await run("x", { shown: [button("Acme @acme")] });
  await run("x", { late: [button("Acme @acme"), { ...button("Add an existing account"), inMenu: true }] });
  await run("instagram", { shown: [{ tag: "a", label: "acme", href: "https://www.instagram.com/acme/" }] });
  await run("instagram", { late: [{ tag: "a", label: "acme", href: "https://www.instagram.com/acme/" }] });
  await run("instagram", { late: [button("acme Follow")] });
  const menu = { url: home, controls: [button("Acme @acme"), { ...button("Acme @acme"), inMenu: true }] };
  assert.equal(switcherControl("x", menu, "acme", new Set(["Acme @acme"])), menu.controls[1], "inside the menu it is chosen, whatever the page behind shows");
});

test("without the person's agreement to change accounts, Noyau only reads: the network says what to do", async (t) => {
  const { comments, world, statusOf } = await start(t);
  await comments.setNetwork("p1", "x", { isOn: true, handle: "acme", mode: "browserAuto", confirmRisk: true, confirmSwitch: true });
  await comments.setNetwork("p1", "x", { mode: "copy" });
  await comments.setNetwork("p1", "x", { mode: "browserAuto", confirmRisk: true });
  assert.equal(comments.view("p1").networks.find(({ id }) => id === "x").switchConsentAt, null, "the earlier agreement ends with the mode");
  await comments.startRound("p1", ONE);
  const again = await comments.propose("p1", { network: "x", url: "https://x.com/someone/status/8", author: "author8", title: "How do you share a port?", publishedAt: "2026-12-26T06:00:00Z", score: 85, reason: "A real question.", text: "A lock file around the suite was enough on our side, with one port per run." }, ONE);
  await assert.rejects(comments.claimCard("p1", again.id, ONE), refusedWith("accountMissing"));
  assert.deepEqual([world.front, world.log.some((line) => line.startsWith("switch")), statusOf(comments, "p1", again.id)], ["personal", false, "ready"]);
  assert.equal(comments.view("p1").networks.find(({ id }) => id === "x").setup.state, "todo");
  await comments.setNetwork("p1", "x", { confirmSwitch: true }, "", { fromPlugin: true });
  assert.equal(comments.view("p1").networks.find(({ id }) => id === "x").switchConsentAt, null, "a plugin never agrees for the person");
  world.front = "acme";
  assert.equal((await comments.claimCard("p1", again.id, ONE)).account, "acme", "the right account in front needs no change");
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

// A line break is typed as Enter, which sends on most sites, and a tab as Tab, which leaves the box: whatever the driver of the computer does with them.
for (const network of Object.keys(COMMENT_NETWORKS).filter((id) => [...COMMENT_NETWORKS[id].modes, ...(COMMENT_NETWORKS[id].ownModes || [])].includes("browserAuto"))) {
  test(`${network}: a text of several lines is typed on one, and typed any other way it is refused`, async (t) => {
    const { leases } = await start(t);
    const url = { youtube: "https://www.youtube.com/watch?v=abc123DEF45", threads: "https://www.threads.com/@acme/post/C1", reddit: "https://www.reddit.com/r/node/comments/1/a/" }[network] || `https://www.${network}.com/acme`;
    leases.take({ profileId: "me", network, projectId: "p1", cardId: "ca_1", sessionId: "a1", account: "acme" });
    const type = (text, action = "type") => leases.assertAction({ sessionId: "a1", profileId: "me", action: { type: action, selector: "#c", text }, pageUrl: url });
    const written = "First line.\nSecond line.\r\n\r\nThird\tpart.\u2028Fourth.\u0085Fifth.\u001b";
    assert.equal(sanitizePreparedText(written), "First line. Second line. Third part. Fourth. Fifth.");
    for (const text of [written, "One\ntwo", "One\rtwo", "One\ttwo", "One\u2028two", "One\u2029two", "One\u0085two"]) {
      for (const action of ["type", "fill"]) assert.throws(() => type(text, action), refusedWith("lineBreak"), JSON.stringify(text));
    }
    leases.touch(leases.forSession("a1"), { checkedAt: leases.now() });
    type(sanitizePreparedText(written));
  });
}
