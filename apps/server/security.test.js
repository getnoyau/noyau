// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createLoginThrottle, createSessionToken, sameWebSocketOrigin, SESSION_MAX_AGE_MS, verifySessionToken } from "./security.js";

test("websocket origin must exactly match transport and host", () => {
  assert.equal(sameWebSocketOrigin({ origin: "https://noyau.test:4242", host: "noyau.test:4242", secure: true }), true);
  assert.equal(sameWebSocketOrigin({ origin: "https://evil.test", host: "noyau.test:4242", secure: true }), false);
  assert.equal(sameWebSocketOrigin({ origin: "http://noyau.test:4242", host: "noyau.test:4242", secure: true }), false);
  assert.equal(sameWebSocketOrigin({ origin: "", host: "noyau.test:4242", secure: true }), false);
});

test("login throttle: parallel checks wait for a place instead of being refused, and failures still share the budget", async () => {
  const attempt = async (throttle, ok) => {
    const leave = await throttle.enter("device");
    try {
      if (throttle.retryAfter("device")) return "blocked";
      await new Promise((resolve) => setTimeout(resolve, 2));
      if (ok) throttle.clear("device"); else throttle.fail("device");
      return ok ? "ok" : "failed";
    } finally { leave(); }
  };
  const count = (results, value) => results.filter((result) => result === value).length;
  const valid = createLoginThrottle({ limit: 3 });
  assert.equal(count(await Promise.all(Array.from({ length: 20 }, () => attempt(valid, true))), "ok"), 20);
  const wrong = createLoginThrottle({ limit: 3 });
  const results = await Promise.all(Array.from({ length: 20 }, () => attempt(wrong, false)));
  assert.equal(count(results, "failed"), 3);
  assert.equal(count(results, "blocked"), 17);
});

test("session token expires at 2 hours max and rejects tampering", () => {
  const secret = "super-secret-key-32-chars-at-least";
  const now = 1_700_000_000_000;
  const token = createSessionToken({ profileId: "alex", issuedAt: now }, secret);

  // Valid right away
  const verified = verifySessionToken(token, secret, SESSION_MAX_AGE_MS, now);
  assert.equal(verified?.profileId, "alex");
  assert.equal(verified?.issuedAt, now);

  // Valide a 1h59m
  const nearExpiry = verifySessionToken(token, secret, SESSION_MAX_AGE_MS, now + 7_140_000);
  assert.equal(nearExpiry?.profileId, "alex");

  // Expires after 2h (7200s)
  const expired = verifySessionToken(token, secret, SESSION_MAX_AGE_MS, now + 7_200_001);
  assert.equal(expired, null);

  // Rejette secret different
  assert.equal(verifySessionToken(token, "wrong-secret", SESSION_MAX_AGE_MS, now), null);

  // Rejects tampered token
  const tampered = token.slice(0, -4) + "abcd";
  assert.equal(verifySessionToken(tampered, secret, SESSION_MAX_AGE_MS, now), null);
});
