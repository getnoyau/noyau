// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { PushService } from "../apps/server/push-service.js";

test("push subscriptions require HTTPS endpoint and keys", () => {
  const push = new PushService({ dataDir: "/tmp/noyau-test-unused" });
  assert.equal(push.valid({ endpoint: "http://push.test", keys: { p256dh: "a", auth: "b" } }), false);
  assert.equal(push.valid({ endpoint: "https://fcm.googleapis.com/fcm/send/device", keys: { p256dh: "a", auth: "b" } }), true);
});
