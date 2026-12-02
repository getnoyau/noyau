// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { LoginAttempts } from "./login-attempts.js";

test("tentatives : adresse masquée, plus récente en tête, limite tenue", () => {
  let now = 1_000_000;
  const attempts = new LoginAttempts({ limit: 3, now: () => now });
  attempts.record({ outcome: "failed", address: "::ffff:192.168.1.23", identifier: "camille" });
  now += 10;
  attempts.record({ outcome: "ok", address: "10.0.0.4", identifier: "camille" });
  attempts.record({ outcome: "unknown", address: "10.0.0.4" });
  attempts.record({ outcome: "blocked", address: "10.0.0.5" });
  attempts.record({ outcome: "failed", address: "10.0.0.6" });
  const list = attempts.list();
  assert.equal(list.length, 3);
  assert.equal(list[0].address, "10.0.0.x");
  assert.equal(list[0].outcome, "failed");
  assert.ok(list.every((entry) => !/\d+\.\d+\.\d+\.\d+$/.test(entry.address)));
});

test("tentatives : résumé sur 24 h", () => {
  let now = 0;
  const attempts = new LoginAttempts({ now: () => now });
  attempts.record({ outcome: "failed", address: "1.2.3.4" });
  now = 2 * 86_400_000;
  attempts.record({ outcome: "failed", address: "5.6.7.8" });
  attempts.record({ outcome: "blocked", address: "5.6.7.9" });
  attempts.record({ outcome: "ok", address: "9.9.9.9" });
  assert.deepEqual(attempts.summary(), { ok: 1, failed: 1, blocked: 1, addresses: 1, since: 0 });
});
