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
const setup = (settings, extra = {}) => setupOf({ network: "instagram", settings, runStatus: "active", hasChrome: true, now: NOW, ...extra });
const brief = ({ state, code, action }) => [state, code, action];

test("browser: each missing step has its own state and its own button", () => {
  assert.deepEqual(brief(setup(browser({ accountCheck: check() }), { hasChrome: false })), ["todo", "chromeMissing", "chrome"]);
  assert.deepEqual(brief(setup(browser())), ["todo", "neverChecked", "check"]);
  assert.deepEqual(brief(setup(browser({ accountCheck: check({ outcome: "signedOut", seen: "" }) }))), ["todo", "signedOut", "signIn"]);
  const other = setup(browser({ accountCheck: check({ outcome: "otherAccount", seen: "other.brand" }) }));
  assert.deepEqual(brief(other), ["todo", "otherAccount", "signIn"]);
  assert.match(other.message, /signed in as @other\.brand: switch to @acme/);
  assert.deepEqual(brief(setup(browser({ accountCheck: check({ outcome: "unreadable" }) }))), ["todo", "unreadable", "check"]);
  assert.deepEqual(brief(setup(browser({ accountCheck: check() }))), ["ready", "signedIn", null]);
  for (const outcome of ["new", "", undefined, "MATCH"]) assert.equal(setup(browser({ accountCheck: check({ outcome }) })).state, "todo", `only a match is ready, not ${outcome}`);
});

test("the right account in the site's own switcher is ready, except where switching cannot be relied on", () => {
  const settings = browser({ accountCheck: check({ outcome: "otherAccount", seen: "other.brand", inSwitcher: true }) });
  assert.deepEqual(brief(setup(settings)), ["ready", "switches", null]);
  for (const network of ["linkedin", "tiktok", "reddit", "threads"]) assert.deepEqual(brief(setup(settings, { network })), ["todo", "switchByHand", "signIn"], network);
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
  assert.equal(setup({ ownAnswersOn: true, handle: "acme", ownMode: "auto" }).action, "connect", "answers have no computer mode on this network");
  assert.deepEqual(brief(setup(api(), { sender: sender({ canWrite: false }) })), ["todo", "writeMissing", "connect"]);
  assert.deepEqual(brief(setup(api(), { sender: sender({ canWrite: null }) })), ["todo", "neverChecked", "check"]);
  assert.deepEqual(brief(setup(api({ autoStoppedCode: "authExpired" }), { sender: sender() })), ["todo", "apiExpired", "connect"]);
  assert.deepEqual(brief(setup(api(), { sender: sender({ handle: "other" }) })), ["todo", "apiOtherAccount", "connect"]);
  assert.deepEqual(brief(setup(api(), { sender: sender({ updatedAt: null }) })), ["todo", "neverChecked", "check"]);
  assert.deepEqual(brief(setup(api(), { sender: sender({ updatedAt: NOW - CHECK_LIFE_MS }) })), ["todo", "checkOld", "check"]);
  assert.deepEqual(brief(setup(api(), { sender: sender() })), ["ready", "apiConnected", null]);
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

test("two kinds of sending: the one with something missing speaks for the network", () => {
  const both = setup({ isOn: true, handle: "acme", mode: "browserAuto", accountCheck: check(), ownAnswersOn: true, ownMode: "auto" });
  assert.deepEqual([both.state, both.code, both.kind], ["todo", "apiMissing", "own"]);
});

test("off, paused, not started and by hand", () => {
  assert.deepEqual(brief(setup({ isOn: false, handle: "" })), ["off", "noAccount", "account"]);
  assert.deepEqual(brief(setup({ isOn: false, handle: "acme" })), ["off", "off", null]);
  assert.deepEqual(brief(setup(browser(), { runStatus: "paused" })), ["paused", "paused", null]);
  assert.deepEqual(brief(setup(browser({ pausedUntil: NOW + HOUR }))), ["paused", "refusedPause", "resume"]);
  assert.deepEqual(brief(setup(browser({ needsPerson: true }))), ["paused", "refusedTwice", "resume"]);
  assert.deepEqual(brief(setup(api({ retryAfter: NOW + HOUR }), { sender: sender() })), ["paused", "retryLater", null]);
  assert.deepEqual(brief(setup(browser({ accountCheck: check() }), { runStatus: "none" })), ["todo", "notStarted", "start"]);
  assert.deepEqual(brief(setup({ isOn: true, handle: "acme", mode: "copy" })), ["manual", "byHand", null]);
});
