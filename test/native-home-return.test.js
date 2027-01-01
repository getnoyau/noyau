// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { HOME_RETURN_RETRY_MS, shouldReturnHome } from "../apps/web/src/native-home-return.js";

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
