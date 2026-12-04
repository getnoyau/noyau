// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { HOME_RETURN_RETRY_MS, homeReturnUrl, runningBundledShell, shouldReturnHome } from "../apps/web/src/native-home-return.js";

test("only the UI bundled in the native app counts as the bundled shell", () => {
  assert.equal(runningBundledShell({ native: true, location: { protocol: "capacitor:", hostname: "localhost" } }), true);
  assert.equal(runningBundledShell({ native: true, location: { protocol: "https:", hostname: "localhost" } }), true);
  assert.equal(runningBundledShell({ native: true, location: { protocol: "https:", hostname: "noyau.example.net" } }), false);
  assert.equal(runningBundledShell({ native: false, location: { protocol: "https:", hostname: "localhost" } }), false);
});

test("the server URL keeps the open screen and nothing else", () => {
  assert.equal(homeReturnUrl("https://home.example:4242", ""), "https://home.example:4242/");
  assert.equal(homeReturnUrl("https://home.example:4242/", "?view=groceries&reset=1&profile=p1"), "https://home.example:4242/?view=groceries&profile=p1");
});

test("back to the server UI once reachable, never with unsynced changes or a draft", () => {
  const ready = { bundled: true, homeUrl: "https://home.example", offlineMode: false, authenticated: true, now: 100_000 };
  assert.equal(shouldReturnHome(ready), true);
  assert.equal(shouldReturnHome({ ...ready, homeUrl: null }), false, "store app: no server UI to load");
  assert.equal(shouldReturnHome({ ...ready, bundled: false }), false);
  assert.equal(shouldReturnHome({ ...ready, offlineMode: true }), false);
  assert.equal(shouldReturnHome({ ...ready, authenticated: false }), false);
  assert.equal(shouldReturnHome({ ...ready, pending: 2 }), false);
  assert.equal(shouldReturnHome({ ...ready, editing: true }), false);
  assert.equal(shouldReturnHome({ ...ready, lastAttemptAt: ready.now - 1000 }), false);
  assert.equal(shouldReturnHome({ ...ready, lastAttemptAt: ready.now - HOME_RETURN_RETRY_MS }), true);
});
