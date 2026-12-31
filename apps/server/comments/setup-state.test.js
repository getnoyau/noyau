// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { CHECK_LIFE_MS, setupOf } from "./setup-state.js";

const NOW = Date.parse("2026-12-26T09:00:00Z");
const HOUR = 3_600_000;
const check = (extra = {}) => ({ at: NOW - HOUR, handle: "acme", outcome: "match", seen: "acme", inSwitcher: false, ...extra });
const browser = (extra = {}) => ({ isOn: true, handle: "acme", mode: "browserAuto", ...extra });
const api = (extra = {}) => ({ isOn: true, handle: "acme", mode: "auto", ...extra });
const sender = (extra = {}) => ({ connected: true, handle: "acme", updatedAt: NOW - HOUR, ...extra });
const setup = (settings, extra = {}) => setupOf({ network: "instagram", settings, runStatus: "active", now: NOW, ...extra });
const brief = ({ state, code, action }) => [state, code, action];

test("browser: each missing step has its own state and its own button", () => {
  const missing = { code: "screenHelper", action: "computer", alsoAction: "chrome", message: "Install the helper." };
  const setupState = setup(browser({ accountCheck: check() }), { missing });
  assert.deepEqual([...brief(setupState), setupState.alsoAction, setupState.message], ["todo", "screenHelper", "computer", "chrome", "Install the helper."]);
  assert.deepEqual(brief(setup(browser())), ["todo", "neverChecked", "check"]);
  assert.deepEqual(brief(setup(browser({ accountCheck: check({ outcome: "signedOut", seen: "" }) }))), ["todo", "signedOut", "signIn"]);
  const other = setup(browser({ accountCheck: check({ outcome: "otherAccount", seen: "other.brand" }) }));
  assert.deepEqual(brief(other), ["todo", "otherAccount", "signIn"]);
  assert.match(other.message, /signed in as @other\.brand: switch to @acme/);
  assert.deepEqual(brief(setup(browser({ accountCheck: check({ outcome: "unreadable" }) }))), ["todo", "unreadable", "check"]);
  assert.deepEqual(brief(setup(browser({ accountCheck: check() }))), ["ready", "signedIn", null]);
  for (const outcome of ["new", "", undefined, "MATCH"]) assert.equal(setup(browser({ accountCheck: check({ outcome }) })).state, "todo", `only a match is ready, not ${outcome}`);
});

test("another account is in front and the right one is signed in too: Noyau switches only where it can prove it, for a comment it sends alone", () => {
  const seen = { switchConsentAt: NOW - HOUR, accountCheck: check({ outcome: "otherAccount", seen: "other.brand", inSwitcher: true }) };
  for (const network of ["instagram", "x", "youtube"]) {
    const there = setup(browser(seen), { network });
    assert.deepEqual(brief(there), ["ready", "switches", null], network);
    assert.match(there.message, /signed in as @other\.brand\. @acme is signed in there too: Noyau switches to it for each comment, then back/);
    const notAgreed = setup(browser({ ...seen, switchConsentAt: null }), { network });
    assert.deepEqual(brief(notAgreed), ["todo", "otherAccount", "signIn"], "the person has not agreed to the change of account");
    assert.match(notAgreed.message, /switch to @acme, already there in the site's account menu/);
    assert.equal(setup(browser({ ...seen, accountCheck: { ...seen.accountCheck, inSwitcher: false } }), { network }).state, "todo", "not signed in: the person signs in");
    assert.equal(setup(browser({ ...seen, mode: "browser" }), { network }).state, "todo", "a comment the person sends is not switched for");
    assert.equal(setup(browser({ ...seen, accountCheck: { ...seen.accountCheck, at: NOW - CHECK_LIFE_MS } }), { network }).code, "checkOld");
  }
  for (const network of ["facebook", "linkedin", "threads", "tiktok", "reddit"]) assert.deepEqual(brief(setup(browser(seen), { network })), ["todo", "otherAccount", "signIn"], network);
});

test("a check that is old, or was about another account, never says ready", () => {
  const old = setup(browser({ accountCheck: check({ at: NOW - CHECK_LIFE_MS }) }));
  assert.deepEqual(brief(old), ["todo", "checkOld", "check"]);
  assert.equal(old.checkedAt, NOW - CHECK_LIFE_MS);
  assert.deepEqual(brief(setup(browser({ accountCheck: check({ handle: "before" }) }))), ["todo", "neverChecked", "check"]);
});

test("API: no permission, read only, expired, another account, never or long ago checked", () => {
  assert.deepEqual(brief(setup(api())), ["todo", "apiMissing", "useComputer"], "the computer is offered first, the API stays a second way out");
  assert.equal(setup(api()).alsoAction, "connect");
  assert.deepEqual(brief(setup(api(), { sender: sender({ canWrite: false }) })), ["todo", "writeMissing", "connect"]);
  assert.deepEqual(brief(setup(api(), { sender: sender({ canWrite: null }) })), ["todo", "neverChecked", "check"]);
  assert.deepEqual(brief(setup(api(), { sender: sender({ isRefused: true }) })), ["todo", "apiExpired", "connect"]);
  assert.deepEqual(brief(setup(api({ autoStoppedCode: "authExpired" }), { sender: sender() })), ["todo", "apiExpired", "connect"]);
  assert.deepEqual(brief(setup(api(), { sender: sender({ handle: "other" }) })), ["todo", "apiOtherAccount", "connect"]);
  const named = setup(api({ handle: "Acme Page" }), { network: "facebook", sender: sender({ handle: "1001", accountId: "1001", title: "Acme Page" }) });
  assert.deepEqual([named.state, named.code, named.action, named.seen], ["todo", "apiNameOnly", "connect", "1001"]);
  assert.match(named.message, /only the display name.*choose @1001.*or connect Facebook again/);
  for (const handle of ["1001", "@acme"]) assert.equal(setup(api({ handle }), { network: "facebook", sender: sender({ accountId: "1001", title: "Acme Page" }) }).code, "apiConnected", handle);
  assert.deepEqual(brief(setup(api(), { sender: sender({ updatedAt: null }) })), ["todo", "neverChecked", "check"]);
  assert.deepEqual(brief(setup(api(), { sender: sender({ updatedAt: NOW - CHECK_LIFE_MS }) })), ["todo", "checkOld", "check"]);
  assert.deepEqual(brief(setup(api(), { sender: sender() })), ["ready", "apiConnected", "useComputer"]);
  assert.equal(setup(api(), { sender: sender({ canWrite: false }) }).alsoAction, "useComputer", "the repair first, the computer beside it");
});

test("ready is impossible without a recent check in every mode where something leaves or is typed without the person", () => {
  for (const mode of ["tap", "auto", "browser", "browserAuto"]) {
    for (const own of [false, true]) {
      const settings = own ? { ownAnswersOn: true, handle: "acme", ownMode: mode } : { isOn: true, handle: "acme", mode };
      for (const when of [null, NOW - CHECK_LIFE_MS]) {
        const setupState = setup({ ...settings, ...(when ? { accountCheck: check({ at: when }) } : {}) }, { sender: sender({ updatedAt: when }) });
        assert.equal(setupState.state, "todo", `${mode} own=${own} ${when}`);
      }
    }
  }
});

test("comments that work are never hidden by answers that cannot leave", () => {
  const both = { isOn: true, handle: "acme", mode: "browserAuto", accountCheck: check(), ownAnswersOn: true, ownMode: "auto" };
  for (const network of ["instagram", "facebook"]) {
    const state = setup(both, { network });
    assert.deepEqual([state.state, state.code, state.kind, state.action], ["ready", "signedIn", "others", null], network);
    assert.deepEqual(brief(state.kinds.own), ["todo", "apiMissing", network === "instagram" ? "useComputer" : "byHand"], "the official API is never the only way out");
    assert.equal(state.kinds.own.alsoAction, "connect");
  }
  assert.deepEqual(brief(setup({ ...both, isOn: false })), ["todo", "apiMissing", "useComputer"]);
  assert.deepEqual(brief(setup({ ...both, ownMode: "copy" }).kinds.own), ["manual", "byHand", "useComputer"]);
  assert.deepEqual(brief(setup({ ...both, ownMode: "copy" }, { network: "facebook" }).kinds.own), ["manual", "byHand", null]);
  const computer = setup({ ...both, ownMode: "browserAuto" }, { readingNeeds: "helper" });
  assert.deepEqual([computer.state, ...brief(computer.kinds.own), computer.kinds.own.alsoAction], ["ready", "todo", "answersNeedHelper", "byHand", "chrome"], "Chrome is never the first way out");
  const apiBusy = setup({ ...both, retryAfter: NOW + HOUR }, { sender: sender() });
  assert.deepEqual([apiBusy.state, apiBusy.kinds.own.code], ["ready", "retryLater"], "the wait of the API is not the wait of the computer");
});

test("off, paused, not started and by hand", () => {
  assert.deepEqual(brief(setup({ isOn: false, handle: "" })), ["off", "noAccount", "account"]);
  assert.deepEqual(brief(setup({ isOn: false, handle: "acme" })), ["off", "off", null]);
  assert.deepEqual(brief(setup(browser(), { runStatus: "paused" })), ["paused", "paused", null]);
  assert.deepEqual(brief(setup(browser({ pausedUntil: NOW + HOUR }))), ["paused", "refusedPause", "resume"]);
  assert.deepEqual(brief(setup(browser({ needsPerson: true }))), ["paused", "refusedTwice", "resume"]);
  assert.deepEqual(brief(setup(api({ retryAfter: NOW + HOUR }), { sender: sender() })), ["paused", "retryLater", null]);
  assert.deepEqual(brief(setup(browser({ accountCheck: check() }), { runStatus: "none" })), ["todo", "notStarted", "start"]);
  assert.deepEqual(brief(setup({ isOn: true, handle: "acme", mode: "copy" })), ["manual", "byHand", "useComputer"]);
  assert.deepEqual(brief(setup({ isOn: true, handle: "acme", mode: "copy" }, { network: "x" })), ["manual", "byHand", null], "X is never pushed towards the computer");
  assert.deepEqual(brief(setup({ ownAnswersOn: true, handle: "acme", ownMode: "copy" }, { network: "x" })), ["manual", "byHand", null], "answers have no such way");
});

test("Threads answers need the screen: a connected Chrome never hides what the computer misses, and is never offered for them", () => {
  const settings = { handle: "acme", isOn: true, mode: "browserAuto", ownAnswersOn: true, ownMode: "browserAuto", accountCheck: { at: 1, handle: "acme", outcome: "match" } };
  const off = { code: "screenOff", action: "computer", alsoAction: "chrome", message: "Computer control is off." };
  const of = (network, extra) => setupOf({ network, settings, runStatus: "active", now: 2, ...extra }).kinds;
  const brief = ({ code, action, alsoAction }) => [code, action, alsoAction];
  const threads = of("threads", { screenMissing: off });
  assert.deepEqual(brief(threads.own), ["screenOff", "computer", undefined]);
  assert.equal(threads.others.code, "signedIn", "comments on others' posts still go through Chrome");
  assert.deepEqual(brief(of("threads", { missing: off }).own), ["screenOff", "computer", undefined], "without a Chrome, the same");
  assert.deepEqual(brief(of("threads", { screenMissing: { ...off, code: "screenUnavailable", action: null } }).own), ["screenUnavailable", "byHand", undefined]);
  assert.deepEqual(brief(of("threads", { screenMissing: off, readingNeeds: "helper" }).own), ["answersNeedHelper", "byHand", undefined], "a Mac: turning it on would not be enough");
  assert.equal(of("youtube", { screenMissing: off, readsComments: true }).own.code, "signedIn", "the others answer through that Chrome");
});

test("a YouTube key that only reads figures is said so, the computer first", () => {
  const step = setup(api(), { network: "youtube", hasReadKey: true });
  assert.deepEqual([...brief(step), step.alsoAction], ["todo", "keyReadsOnly", "useComputer", "connect"]);
  assert.match(step.message, /only reads figures/);
  assert.equal(setup(api(), { network: "youtube" }).code, "apiMissing");
  assert.equal(setup(api(), { network: "youtube", hasReadKey: true, sender: sender() }).state, "ready", "a real connection wins over the key");
});
