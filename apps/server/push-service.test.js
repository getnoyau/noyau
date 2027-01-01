// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { PushService } from "./push-service.js";

// An alert without an explicit recipient must reach the primary profile only, never every account's phones.
test("devices without a recipient fall back to the primary profile, not to everyone", () => {
  const push = new PushService({ dataDir: "/nonexistent", defaultProfileId: "admin" });
  push.subscriptions = [
    { endpoint: "https://push/a", profileId: "admin" },
    { endpoint: "https://push/legacy" },
    { endpoint: "https://push/b", profileId: "bob" },
  ];
  assert.deepEqual(push.devices().map((item) => item.endpoint), ["https://push/a", "https://push/legacy"]);
  assert.deepEqual(push.devices("bob").map((item) => item.endpoint), ["https://push/b"]);
  assert.deepEqual(new PushService({ dataDir: "/nonexistent" }).devices(), []);
});

const keys = { p256dh: "p", auth: "a" };

test("subscribe: an endpoint already owned by another account is refused, the owner can refresh it", async () => {
  const push = new PushService({ dataDir: "/nonexistent", defaultProfileId: "admin" });
  push.persist = async () => {};
  const endpoint = "https://fcm.googleapis.com/fcm/send/device";
  await push.subscribe({ endpoint, keys }, "alex", "phone");
  await assert.rejects(push.subscribe({ endpoint, keys: { p256dh: "x", auth: "y" } }, "sam"), { statusCode: 409 });
  assert.equal(push.subscriptions[0].profileId, "alex");
  await push.subscribe({ endpoint, keys: { p256dh: "p2", auth: "a2" }, extra: "dropped" }, "alex", "phone");
  assert.deepEqual(push.subscriptions, [{ endpoint, keys: { p256dh: "p2", auth: "a2" }, profileId: "alex", deviceId: "phone" }]);
  await assert.rejects(push.subscribe({ endpoint: "https://127.0.0.1:4242/api", keys }, "sam"), { statusCode: 400 });
});
