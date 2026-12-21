// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import webpush from "web-push";
import { PushService, pushEndpointAllowed } from "./push-service.js";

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

test("unsubscribing with a profile drops only that account's device", async () => {
  const push = new PushService({ dataDir: "/nonexistent", defaultProfileId: "admin" });
  push.persist = async () => {};
  push.subscriptions = [{ endpoint: "https://push.example/a", profileId: "alex" }, { endpoint: "https://push.example/b" }];
  await push.unsubscribe("https://push.example/a", "sam");
  await push.unsubscribe("https://push.example/b", "sam");
  assert.equal(push.subscriptions.length, 2, "an endpoint alone proves nothing");
  await push.unsubscribe("https://push.example/b", "admin");
  assert.deepEqual(push.subscriptions.map((item) => item.endpoint), ["https://push.example/a"]);
});

test("a failed save is reported once, then saving works again", async () => {
  const push = new PushService({ dataDir: "/nonexistent", defaultProfileId: "admin" });
  push.subscriptions = [{ endpoint: "https://push.example/a", profileId: "admin" }];
  const saved = [];
  let isDiskFull = true;
  push.write = async (_file, value) => { if (isDiskFull) throw new Error("ENOSPC"); saved.push(value.length); };
  await assert.rejects(push.persist(), /ENOSPC/);
  isDiskFull = false;
  await push.unsubscribe("https://push.example/a", "admin");
  assert.deepEqual(saved, [0]);
});

const keys = { p256dh: "p", auth: "a" };

test("push endpoints: only known browser push services", () => {
  for (const endpoint of ["https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x", "https://web.push.apple.com/x", "https://api.push.apple.com/x"]) {
    assert.equal(pushEndpointAllowed(endpoint), true, endpoint);
  }
  for (const endpoint of ["https://127.0.0.1/x", "https://169.254.169.254/latest", "https://example.org/x", "https://fcm.googleapis.com.evil.org/x", "https://evilpush.apple.com.example/x", "https://notify.windows.com.evil/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", `https://user:pw${"@"}fcm.googleapis.com/x`, "https://push.apple.com/x"]) {
    assert.equal(pushEndpointAllowed(endpoint), false, endpoint);
  }
  const push = new PushService({ dataDir: "/nonexistent" });
  assert.equal(push.valid({ endpoint: "https://10.0.0.1/x", keys }), false);
});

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

test("send: the push service's response body is never returned, stored foreign endpoints are skipped", async (t) => {
  const push = new PushService({ dataDir: "/nonexistent", defaultProfileId: "admin" });
  push.persist = async () => {};
  const sent = [];
  t.mock.method(webpush, "sendNotification", async (subscription) => {
    sent.push(subscription.endpoint);
    throw Object.assign(new Error("Received unexpected response code"), { statusCode: 500, body: "SECRET internal page" });
  });
  push.subscriptions = [{ endpoint: "https://169.254.169.254/latest/meta-data", keys, profileId: "admin" }, { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys, profileId: "admin" }];
  await assert.rejects(push.send({ title: "x" }), (error) => !/SECRET/.test(error.message) && /500/.test(error.message));
  assert.deepEqual(sent, ["https://fcm.googleapis.com/fcm/send/a"]);
});
