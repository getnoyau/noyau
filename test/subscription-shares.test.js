// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { SubscriptionShares } from "../apps/server/subscription-shares.js";

function memoryStore() {
  const data = {};
  return { get: (key) => data[key], set: async (key, value) => { data[key] = value; } };
}

function shares(legacy = {}) {
  const changes = [];
  const service = new SubscriptionShares({
    store: memoryStore(),
    primaryProfileId: "owner",
    legacyAll: (id) => legacy[id] === true,
    setLegacyAll: async (id, on) => { legacy[id] = on; changes.push([id, on]); },
  });
  return { service, changes, legacy };
}

test("an owner shares one subscription, all of them, or nothing, per person", async () => {
  const { service } = shares();
  await service.set("alex", "owner", ["claude:claude-abc"]);
  assert.equal(service.allows("alex", "owner", "claude:claude-abc"), true);
  assert.equal(service.allows("alex", "owner", "codex:codex-x"), false);
  assert.equal(service.allows("alex", "sam", "claude:claude-abc"), false, "only the chosen people");
  await service.set("alex", "sam", "all");
  assert.equal(service.allows("alex", "sam", "codex:codex-x"), true);
  await service.set("alex", "sam", []);
  assert.equal(service.grant("alex", "sam"), null);
  assert.deepEqual(service.given("alex", ["owner", "sam", "alex"]), [{ profileId: "owner", grant: ["claude:claude-abc"] }]);
  assert.deepEqual(service.received("owner", ["owner", "sam", "alex"]), [{ profileId: "alex", grant: ["claude:claude-abc"] }]);
});

test("the owner always uses their own subscriptions", () => {
  const { service } = shares();
  assert.equal(service.allows("alex", "alex", "claude:claude-abc"), true);
});

test("the primary's former shared-subscription mode reads as all, and stays in step", async () => {
  const { service, changes } = shares({ alex: true });
  assert.equal(service.grant("owner", "alex"), "all");
  assert.equal(service.allows("owner", "alex", "claude:primary"), true);
  await service.set("owner", "alex", ["claude:claude-1"]);
  assert.deepEqual(changes.at(-1), ["alex", false]);
  assert.deepEqual(service.grant("owner", "alex"), ["claude:claude-1"]);
  assert.equal(service.allows("owner", "alex", "claude:primary"), false);
});

test("machine sign-ins are shared one by one like any subscription", async () => {
  const { service } = shares();
  await service.set("owner", "alex", ["codex:primary", "antigravity", "gemini:primary"]);
  assert.equal(service.allows("owner", "alex", "codex:primary"), true);
  assert.equal(service.allows("owner", "alex", "antigravity"), true);
  assert.equal(service.allows("owner", "alex", "claude:primary"), false);
});

test("malformed keys cannot be shared", async () => {
  const { service } = shares();
  await assert.rejects(service.set("owner", "alex", ["../../etc"]), /Invalid/);
  await assert.rejects(service.set("owner", "owner", "all"), /someone else/);
});

test("a deleted profile's grants go away", async () => {
  const { service } = shares();
  await service.set("alex", "owner", "all");
  await service.set("owner", "alex", "all");
  await service.forget("alex");
  assert.equal(service.grant("alex", "owner"), null);
  assert.equal(service.grant("owner", "alex"), null);
});
