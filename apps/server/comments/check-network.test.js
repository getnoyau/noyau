// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAccountBrowser } from "./account-browser.js";
import { CommentService } from "./comment-service.js";

async function start(t, deps = {}, senders = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-comment-check-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const clock = { now: Date.parse("2026-12-26T09:00:00Z") };
  const comments = new CommentService({ file: path.join(dir, "comments.json"), senders, now: () => clock.now, deps: { runStatus: () => "active", chromeWay: () => "extension", ...deps } });
  await comments.load();
  return { comments, clock };
}
const setupOf = (comments, network) => comments.view("p1").networks.find((item) => item.id === network).setup;
const sees = (seen, outcome = "match", inSwitcher = false) => async () => ({ outcome, seen, inSwitcher });

test("the account read in Chrome makes the network ready, and another account takes that away", async (t) => {
  const deps = { checkAccount: sees("Acme") };
  const { comments } = await start(t, deps);
  await comments.setNetwork("p1", "instagram", { isOn: true, handle: "@acme", mode: "browserAuto", confirmRisk: true });
  assert.equal(setupOf(comments, "instagram").code, "neverChecked");
  const { check, view } = await comments.checkNetwork("p1", "instagram");
  assert.deepEqual(check, { outcome: "match", seen: "Acme", inSwitcher: false });
  assert.equal(view.networks.find((item) => item.id === "instagram").setup.state, "ready");
  comments.deps.checkAccount = sees("other", "otherAccount");
  await comments.checkNetwork("p1", "instagram");
  assert.equal(setupOf(comments, "instagram").code, "otherAccount");
  comments.deps.checkAccount = sees("", "signedOut");
  await comments.checkNetwork("p1", "instagram");
  assert.equal(setupOf(comments, "instagram").code, "signedOut");
});

test("no account yet: what was seen is kept only if the person keeps that very account, and soon", async (t) => {
  const { comments, clock } = await start(t, { checkAccount: sees("acme_dev") });
  const { view } = await comments.checkNetwork("p1", "instagram");
  assert.equal(view.networks.find((item) => item.id === "instagram").handle, "", "nothing is saved before the person says yes");
  await comments.setNetwork("p1", "instagram", { handle: "someone_else" });
  await comments.setNetwork("p1", "instagram", { isOn: true, mode: "browserAuto", confirmRisk: true });
  assert.equal(setupOf(comments, "instagram").code, "neverChecked", "a typed name is not a check");
  await comments.setNetwork("p1", "instagram", { handle: "@acme_dev", confirmRisk: true });
  assert.equal(setupOf(comments, "instagram").state, "ready");
  await comments.setNetwork("p1", "instagram", { handle: "someone_else", confirmRisk: true });
  clock.now += 11 * 60_000;
  await comments.setNetwork("p1", "instagram", { handle: "acme_dev", confirmRisk: true });
  assert.equal(setupOf(comments, "instagram").code, "neverChecked");
});

test("an account changed while Chrome was read keeps no answer about the old one; two clicks make one check", async (t) => {
  let finish;
  const { comments } = await start(t, { checkAccount: () => new Promise((resolve) => { finish = resolve; }) });
  await comments.setNetwork("p1", "x", { isOn: true, handle: "acme", mode: "browser", confirmRisk: true });
  const running = comments.checkNetwork("p1", "x");
  await assert.rejects(comments.checkNetwork("p1", "x"), { code: "checking" });
  await comments.setNetwork("p1", "x", { handle: "newname", confirmRisk: true });
  finish({ outcome: "match", seen: "acme", inSwitcher: false });
  await running;
  assert.equal(setupOf(comments, "x").code, "neverChecked");
});

test("a computer that cannot be used says what is missing, and a failed check frees the button", async (t) => {
  const { comments } = await start(t, { chromeWay: () => null, checkAccount: sees("acme") });
  await assert.rejects(comments.checkNetwork("p1", "x"), { code: "screenUnavailable", statusCode: 409 });
  comments.deps.computerMissing = () => ({ code: "screenHelper", action: "computer", message: "Install the helper." });
  await assert.rejects(comments.checkNetwork("p1", "x"), { code: "screenHelper", message: "Install the helper.", statusCode: 409 });
  comments.deps.chromeWay = () => "extension";
  comments.deps.checkAccount = async () => { throw new Error("gone"); };
  await assert.rejects(comments.checkNetwork("p1", "x"), /gone/);
  await assert.rejects(comments.checkNetwork("p1", "x"), /gone/, "not stuck on 'already running'");
});

test("an official connection in use is asked again once a day, never one that is not used", async (t) => {
  const asked = [];
  const sender = { updatedAt: 0, status: () => ({ connected: true, handle: "acme", updatedAt: sender.updatedAt }), verify: async (projectId) => { asked.push(projectId); sender.updatedAt = clock.now; } };
  const { comments, clock } = await start(t, {}, { youtube: sender, instagram: sender });
  await comments.setNetwork("p1", "youtube", { isOn: true, handle: "acme", mode: "auto", confirmConsent: true });
  await comments.setNetwork("p1", "instagram", { isOn: true, handle: "acme", mode: "copy" });
  await comments.verifySenders();
  await comments.verifySenders();
  assert.deepEqual(asked, ["p1"]);
  clock.now += 25 * 3_600_000;
  await comments.verifySenders();
  assert.equal(asked.length, 2);
});

test("Chrome is given back after an answer, an error and a page that never answers", async () => {
  const stopped = [];
  const sessions = new Map();
  const sent = [];
  const lentTabs = { extensionReachable: () => true, request: () => ({ read: () => new Promise(() => {}), dispatch: async (action) => { sent.push(action.type); } }), stop: (id) => stopped.push(id) };
  const browser = createAccountBrowser({ sessions, lentTabs: () => lentTabs, computerBrowser: () => null, wayOf: () => "extension", holdMs: 20 });
  const who = { projectId: "p1", profileId: "me" };
  assert.equal(await browser.use(who, async () => "done"), "done");
  await assert.rejects(browser.use(who, async () => { throw new Error("no"); }), /no/);
  await assert.rejects(browser.use(who, async (tab) => { await tab.goto("https://x.com/home"); return tab.read(); }), { code: "timeout" });
  assert.deepEqual([stopped.length, sessions.size, sent.length], [3, 0, 0]);
  const closesTab = (result) => result === "match";
  for (const result of ["signedOut", "match"]) await browser.use(who, async (tab) => { await tab.goto("https://x.com/home"); return result; }, { closesTab });
  assert.deepEqual(sent, ["close"], "the page stays only when the person still needs it");
  const left = new AbortController();
  const waiting = browser.use(who, async (tab) => { await tab.goto("https://x.com/home"); return tab.read(); }, { signal: left.signal });
  left.abort();
  await assert.rejects(waiting, { code: "stopped" });
});

test("on the screen: a stop ends the check for good, and no key is ever sent", async () => {
  const sessions = new Map();
  const log = [];
  let front = "";
  const acts = [];
  const act = async (_actor, action) => { acts.push(action.type); };
  const tab = { read: async () => ({ url: front }), act, perform: act, dispatch: (action) => act("agent", action) };
  const computer = { route: async ({ body }) => { log.push(body.url); front = body.url; return {}; }, get: (id) => (sessions.has(id) ? tab : null), tidy: async () => { tidied.push(front); }, stop: () => {} };
  const tidied = [];
  const browser = createAccountBrowser({ sessions, lentTabs: () => ({ extensionReachable: () => false }), computerBrowser: () => computer, retryMs: 0 });
  const who = { projectId: "p1", profileId: "me" };
  await browser.use(who, async (page) => { await page.goto("https://x.com/home"); await page.goto("https://x.com/account"); return "match"; }, { closesTab: () => true });
  assert.deepEqual(log, ["https://x.com/home", "https://x.com/account"]);
  await browser.use(who, async (page) => { await page.goto("https://x.com/home"); await page.click({ center: { x: 1, y: 2 } }); return "match"; }, { closesTab: () => true });
  assert.deepEqual(acts, ["click"], "only the click asked for: a tab in front, even of the same site, may be the person's");
  // The check's tab closes when the right account was read, never otherwise, and an agent's waits for its done.
  tidied.length = 0;
  for (const result of ["otherAccount", "match"]) await browser.use(who, async (page) => { await page.goto(`https://x.com/${result}`); return result; }, { closesTab: (seen) => seen === "match" });
  await browser.use({ ...who }, async () => "match", { closesTab: () => true, agentSession: "agent-1" });
  assert.deepEqual(tidied, ["https://x.com/match"]);
  log.length = 0;
  await assert.rejects(browser.use(who, async (page) => { await page.goto("https://x.com/home"); sessions.clear(); await page.goto("https://x.com/account"); }), { code: "stopped" });
  assert.deepEqual(log, ["https://x.com/home"]);
});
