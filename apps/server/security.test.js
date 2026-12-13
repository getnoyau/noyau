// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkPasswordStrength, createLoginThrottle, createSessionToken, hashPassword, loadAccessToken, sameWebSocketOrigin, SESSION_MAX_AGE_MS, validAccessToken, validatePasswordStrength, verifyPassword, verifySessionToken } from "./security.js";

test("access token is preserved if present and generated privately when missing", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-token-"));
  const file = path.join(directory, "access-token");
  await fs.writeFile(file, "custom-secret-token\n", { mode: 0o644 });
  const result = await loadAccessToken(file);
  assert.equal(result.token, "custom-secret-token");
  assert.equal(result.rotated, false);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);

  const missingFile = path.join(directory, "missing-token");
  const genResult = await loadAccessToken(missingFile);
  assert.equal(validAccessToken(genResult.token), true);
  assert.equal(genResult.token.length >= 32, true);
  assert.equal((await fs.stat(missingFile)).mode & 0o777, 0o600);

  await fs.rm(directory, { recursive: true });
});

test("websocket origin must exactly match transport and host", () => {
  assert.equal(sameWebSocketOrigin({ origin: "https://noyau.test:4242", host: "noyau.test:4242", secure: true }), true);
  assert.equal(sameWebSocketOrigin({ origin: "https://evil.test", host: "noyau.test:4242", secure: true }), false);
  assert.equal(sameWebSocketOrigin({ origin: "http://noyau.test:4242", host: "noyau.test:4242", secure: true }), false);
  assert.equal(sameWebSocketOrigin({ origin: "", host: "noyau.test:4242", secure: true }), false);
});

test("login throttle blocks repeated failures and clears after success", () => {
  const throttle = createLoginThrottle({ limit: 2, windowMs: 10_000 });
  throttle.fail("device", 1_000);
  assert.equal(throttle.retryAfter("device", 2_000), 0);
  throttle.fail("device", 2_000);
  assert.equal(throttle.retryAfter("device", 3_000), 8);
  throttle.clear("device");
  assert.equal(throttle.retryAfter("device", 3_000), 0);
});

test("login throttle forgets expired keys instead of growing forever", () => {
  const throttle = createLoginThrottle({ limit: 2, windowMs: 10_000 });
  for (let i = 0; i < 50; i += 1) throttle.fail(`device-${i}`, 1_000 + i);
  assert.equal(throttle.size, 50);
  throttle.fail("late", 20_000);
  assert.equal(throttle.size, 1);
  throttle.fail("late", 20_001);
  assert.equal(throttle.retryAfter("late", 20_002) > 0, true);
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

test("password hashing and verification", () => {
  const { hash, salt } = hashPassword("secret-pass-123");
  assert.equal(typeof hash, "string");
  assert.equal(typeof salt, "string");
  assert.equal(verifyPassword("secret-pass-123", hash, salt), true);
  assert.equal(verifyPassword("wrong-pass", hash, salt), false);
  assert.equal(verifyPassword("", hash, salt), false);
  assert.equal(verifyPassword(null, hash, salt), false);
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

test("password strength validation rejects weak passwords and accepts strong ones", () => {
  // Too short (< 8 characters)
  assert.throws(() => validatePasswordStrength("short"), /too short/i);
  assert.throws(() => validatePasswordStrength("1234567"), /too short/i);

  // Repetition
  assert.throws(() => validatePasswordStrength("aaaaaaaa"), /repeated character/i);
  assert.throws(() => validatePasswordStrength("11111111"), /repeated character/i);

  // Common passwords
  assert.throws(() => validatePasswordStrength("password"), /too simple/i);
  assert.throws(() => validatePasswordStrength("12345678"), /too simple/i);
  assert.throws(() => validatePasswordStrength("admin123"), /too simple/i);
  assert.throws(() => validatePasswordStrength("noyau123"), /too simple/i);

  // Lack of variety if < 12 chars.
  assert.throws(() => validatePasswordStrength("abcdefgh"), /combine letters/i);
  assert.throws(() => validatePasswordStrength("87654321"), /too simple|combine letters/i);

  // Valid: >= 8 chars with letters and digits/symbols
  assert.equal(validatePasswordStrength("Noyau-2026!"), true);
  assert.equal(validatePasswordStrength("chateau123"), true);

  // Valid: long passphrase (>= 12 chars)
  assert.equal(validatePasswordStrength("mon-chateau-secret"), true);
  assert.equal(validatePasswordStrength("un mot de passe long"), true);

  // checkPasswordStrength scores
  assert.equal(checkPasswordStrength("Noyau-2026!").level, "strong");
  assert.equal(checkPasswordStrength("pass1234").level, "medium");
  assert.equal(checkPasswordStrength("short").level, "weak");
});
