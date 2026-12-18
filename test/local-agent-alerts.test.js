// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { tr } from "../apps/web/src/i18n.js";
import { enableLocalAgentAlerts, sendLocalAgentAlert } from "../apps/web/src/local-agent-alerts.js";
function context(display = "granted") {
  const store = new Map(), sent = [];
  return { profileId: "owner", server: "https://home.example", storage: { getItem: k => store.get(k), setItem: (k,v) => store.set(k,v) }, notifications: { requestPermissions: async () => ({ display }), checkPermissions: async () => ({ display }), schedule: async value => sent.push(value) }, randomId: () => 123, sent };
}
test("local alerts require consent, profile scope and supported event", async () => {
  const c = context(); assert.equal(await sendLocalAgentAlert({ ...c, sessionId: "agent", type: "done" }), false);
  await enableLocalAgentAlerts(c); assert.equal(await sendLocalAgentAlert({ ...c, sessionId: "agent", agentName: "Telegram", projectName: "Atlas", type: "done" }), true);
  assert.equal(c.sent[0].notifications[0].extra.session, "agent"); assert.equal(c.sent[0].notifications[0].title, "Atlas"); assert.equal(c.sent[0].notifications[0].body, "Telegram finished replying.");
  assert.equal(await sendLocalAgentAlert({ ...c, profileId: "other", sessionId: "agent", type: "done" }), false);
  assert.equal(await sendLocalAgentAlert({ ...c, sessionId: "agent", type: "waiting" }), false);
  assert.equal(await sendLocalAgentAlert({ ...c, sessionId: "agent", type: "unknown" }), false);
});
test("denied permission never stores consent or schedules alerts", async () => {
  const c = context("denied"); await assert.rejects(enableLocalAgentAlerts(c), { message: tr("native.notificationsTurnedOffPhoneSettings") });
  assert.equal(await sendLocalAgentAlert({ ...c, sessionId: "agent", type: "done" }), false); assert.equal(c.sent.length, 0);
});
test("background alerts upgrade at launch never asks for location", async () => {
  const { enableBackgroundAgentAlerts } = await import("../apps/web/src/local-agent-alerts.js");
  const run = async (location, requestLocation) => {
    const c = context(); const calls = [];
    const plugin = { status: async () => ({ location }), enable: async (value) => calls.push(value) };
    const api = async () => ({ token: "t", cursor: 4 });
    const result = await enableBackgroundAgentAlerts({ ...c, deviceId: "d", api, plugin, requestLocation });
    return { result, calls };
  };
  assert.deepEqual(await run("notDetermined", false), { result: false, calls: [] });
  assert.deepEqual(await run("denied", false), { result: false, calls: [] });
  const silent = await run("always", false); assert.equal(silent.result, true); assert.equal(silent.calls[0].requestLocation, false);
  const asked = await run("notDetermined", true); assert.equal(asked.result, true); assert.equal(asked.calls[0].requestLocation, true);
});
