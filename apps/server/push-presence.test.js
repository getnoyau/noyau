// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { DevicePresence, IDLE_MS } from "./device-presence.js";
import { NotificationGateway, heldNotice } from "./native-push-service.js";

// One push channel: records each send and knows which devices it can reach.
function channel(devices) {
  const sent = [];
  return { sent, devices: (_profileId, deviceId) => devices.filter((id) => !deviceId || id === deviceId), send: async (payload, _profileId, target) => { const hit = devices.filter((id) => !target || id === target); sent.push(...hit); return hit.length; } };
}

function setup({ reachable = ["phone"] } = {}) {
  let now = 1_000_000;
  const presence = new DevicePresence({ now: () => now });
  const native = channel(reachable); const web = channel([]); const held = [];
  const push = new NotificationGateway(web, native, null, { activeDevice: (profileId) => presence.active(profileId), onHeld: (payload, profileId) => held.push({ payload, profileId }) });
  return { presence, native, held, push, advance: (ms) => { now += ms; } };
}

test("an attended desktop tab without push keeps the phone quiet and gets the alert in-app", async () => {
  const { presence, native, held, push } = setup();
  presence.update("alex", "desk", null, true, 5_000);
  assert.equal(await push.send({ title: "Done", body: "Turn over", sessionId: "s1", kind: "done" }, "alex"), 0);
  assert.deepEqual(native.sent, []);
  assert.equal(held.length, 1);
  assert.deepEqual(heldNotice(held[0].payload).target, { kind: "session", id: "s1", state: "done" });
});

test("a caller that already wrote the feed is not recorded twice", async () => {
  const { presence, held, push } = setup();
  presence.update("alex", "desk", null, true);
  assert.equal(await push.send({ title: "Done" }, "alex", null, { inFeed: true }), 0);
  assert.equal(held.length, 0);
});

test("an idle, hidden or closed desktop lets the phone ring again", async () => {
  const { presence, native, push, advance } = setup();
  presence.update("alex", "desk", null, true, IDLE_MS + 1);
  assert.equal(await push.send({ title: "Idle" }, "alex"), 1);
  presence.update("alex", "desk", null, true, 0);
  advance(IDLE_MS + 1);
  assert.equal(presence.active("alex"), null, "no input since the last ping");
  presence.update("alex", "desk", null, false);
  assert.equal(await push.send({ title: "Hidden" }, "alex"), 1);
  presence.update("alex", "desk", null, true);
  advance(46_000);
  assert.equal(await push.send({ title: "Closed without a goodbye" }, "alex"), 1);
  assert.deepEqual(native.sent, ["phone", "phone", "phone"]);
});

test("a reachable attended device gets the alert alone", async () => {
  const { presence, native, push } = setup({ reachable: ["phone", "tablet"] });
  presence.update("alex", "tablet", null, true);
  assert.equal(await push.send({ title: "Only here" }, "alex"), 1);
  assert.deepEqual(native.sent, ["tablet"]);
});

test("the most recently used screen wins and other profiles are unaffected", async () => {
  const { presence, native, push } = setup();
  presence.update("alex", "desk", null, true, 60_000);
  presence.update("alex", "phone", null, true, 1_000);
  assert.equal(presence.active("alex"), "phone");
  presence.update("sam", "desk-sam", null, true);
  assert.equal(await push.send({ title: "Alex" }, "alex"), 1);
  assert.deepEqual(native.sent, ["phone"]);
});

test("security exceptions go to every device even while a screen is in use", async () => {
  const { presence, native, held, push } = setup({ reachable: ["phone", "tablet"] });
  presence.update("alex", "desk", null, true);
  assert.equal(await push.send({ title: "Connect this browser?" }, "alex", null, { everywhere: true }), 2);
  assert.deepEqual(native.sent, ["phone", "tablet"]);
  assert.equal(held.length, 0);
});

test("an idle screen on an agent no longer counts as watching it", () => {
  const presence = new DevicePresence();
  presence.update("alex", "desk", "s1", true);
  assert.equal(presence.watching("alex", "s1"), true);
  presence.update("alex", "desk", "s1", true, IDLE_MS + 1);
  assert.equal(presence.watching("alex", "s1"), false);
});
