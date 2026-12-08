// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { suitsUserChrome } from "./user-chrome.js";

test("bot checks and sign-ins continue in the user's Chrome, other asks stay in the agent's browser", () => {
  assert.equal(suitsUserChrome({ reason: "Tick the box", botCheck: "cloudflare" }), true);
  assert.equal(suitsUserChrome({ reason: "Tick the box" }, "turnstile"), true);
  for (const reason of ["Sign in to npm, then hand back", "Please log in", "Enter the 2FA code", "Type your password"]) assert.equal(suitsUserChrome({ reason }), true, reason);
  for (const reason of ["Pick the blue shirt", "Enter the SMS code", "Signal when done"]) assert.equal(suitsUserChrome({ reason }), false, reason);
  assert.equal(suitsUserChrome(null), false);
});
