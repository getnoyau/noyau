// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { screenHelperApp } from "./app.js";
import { runScreenHelper } from "./cli.js";

test("the command installs only for a server meant for screen control, and reports what the helper says", async () => {
  const lines = [];
  const log = (line) => lines.push(line);
  const report = { installed: true, outdated: false, permissions: null, problem: "refused", lostAfterUpdate: false };
  const calls = [];
  const helper = { install: async () => { calls.push("install"); return { isRebuilt: true }; }, remove: async () => ({ removed: true }), status: async () => report };
  assert.equal(await runScreenHelper({ action: "install", env: {}, log, helper }), 1);
  assert.deepEqual(calls, []);
  assert.equal(await runScreenHelper({ action: "install", env: { NOYAU_MAC_SCREEN: "1" }, log, helper }), 0);
  assert.deepEqual(calls, ["install"]);
  assert.equal(await runScreenHelper({ action: "status", env: {}, log, helper }), 0);
  assert.match(lines.at(-1), /Settings > Agents/);
  assert.equal(await runScreenHelper({ action: "remove", env: {}, log, helper }), 0);
});

test("a server offers the helper only on a Mac started for screen control", () => {
  assert.equal(screenHelperApp({ platform: "linux", env: { NOYAU_MAC_SCREEN: "1" } }), null);
  assert.equal(screenHelperApp({ platform: "darwin", env: {} }), null);
  assert.equal(typeof screenHelperApp({ platform: "darwin", env: { NOYAU_MAC_SCREEN: "1" } }).install, "function");
});
