// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { screenHelperApp } from "./app.js";
import { runScreenHelper } from "./cli.js";

test("the command installs unless screen control is turned off or the Mac is too old, and reports what the helper says", async () => {
  const lines = [];
  const log = (line) => lines.push(line);
  const report = { installed: true, outdated: false, permissions: null, problem: "refused", lostAfterUpdate: false };
  const calls = [];
  const helper = { install: async () => { calls.push("install"); return { isRebuilt: true }; }, remove: async () => ({ removed: true }), status: async () => report };
  assert.equal(await runScreenHelper({ action: "install", env: { NOYAU_MAC_SCREEN: "0" }, log, helper, release: "25.0.0" }), 1);
  assert.equal(await runScreenHelper({ action: "install", env: {}, log, helper, release: "22.6.0" }), 1);
  assert.match(lines.at(-1), /macOS 14 or newer/);
  assert.deepEqual(calls, []);
  assert.equal(await runScreenHelper({ action: "install", env: {}, log, helper, release: "25.0.0" }), 0);
  assert.deepEqual(calls, ["install"]);
  assert.equal(await runScreenHelper({ action: "status", env: {}, log, helper }), 0);
  assert.match(lines.at(-1), /Settings > Agents/);
  assert.equal(await runScreenHelper({ action: "remove", env: {}, log, helper }), 0);
});

test("a server offers the helper on any Mac that can run it, without any variable", () => {
  assert.equal(screenHelperApp({ platform: "linux", env: {} }), null);
  assert.equal(screenHelperApp({ platform: "darwin", env: { NOYAU_MAC_SCREEN: "0" }, release: "25.0.0" }), null);
  assert.equal(screenHelperApp({ platform: "darwin", env: {}, release: "22.6.0" }), null);
  assert.equal(typeof screenHelperApp({ platform: "darwin", env: {}, release: "23.0.0" }).install, "function");
});
