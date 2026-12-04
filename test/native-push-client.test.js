// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { restorePush, pushActiveKey } from "../apps/web/src/native-push-client.js";

const memoryStorage = (entries = {}) => { const map = new Map(Object.entries(entries)); return { getItem: (key) => map.has(key) ? map.get(key) : null, setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key), map }; };
function fakePlugin({ receive = "granted", fail = null } = {}) {
  const listeners = {}; const plugin = { prompts: 0, registers: 0, listeners,
    async checkPermissions() { return { receive }; }, async requestPermissions() { plugin.prompts++; return { receive }; },
    async addListener(name, fn) { listeners[name] = fn; return { remove: () => { delete listeners[name]; } }; },
    async register() { plugin.registers++; queueMicrotask(() => fail ? listeners.registrationError?.({ error: fail }) : listeners.registration?.({ value: "b".repeat(64) })); } };
  return plugin;
}
const fakeApi = (status) => { const calls = []; const api = async (path, options = {}) => { calls.push([path, options.method || "GET", options.body ? JSON.parse(options.body) : null]); if (path === "/api/mobile/push-status") return status; return null; }; api.calls = calls; return api; };

test("launch re-sends the token without prompting when iOS already allows notifications", async () => {
  const api = fakeApi({ configured: { ios: true }, sources: { ios: "relay" } }); const plugin = fakePlugin(); const storage = memoryStorage({ "noyau:profile": "sam", "noyau:local-alerts:https://home:sam": "1" });
  assert.deepEqual(await restorePush({ api, platform: "ios", deviceId: "phone-123456", plugin, storage, server: "https://home" }), { state: "registered", source: "relay" });
  assert.equal(plugin.prompts, 0); assert.equal(plugin.registers, 1);
  assert.deepEqual(api.calls[1], ["/api/mobile/push", "POST", { platform: "ios", token: "b".repeat(64), deviceId: "phone-123456" }]);
  assert.equal(storage.getItem(pushActiveKey("https://home", "sam")), "1"); assert.equal(storage.getItem("noyau:local-alerts:https://home:sam"), null);
  assert.deepEqual(Object.keys(plugin.listeners), [], "listeners removed");
});
test("launch leaves the phone alone when the permission is not granted yet", async () => {
  const api = fakeApi({ configured: { ios: true }, sources: { ios: "local" } }); const plugin = fakePlugin({ receive: "prompt" });
  assert.deepEqual(await restorePush({ api, platform: "ios", deviceId: "phone-123456", plugin, storage: memoryStorage(), server: "s" }), { state: "inactive", source: "local" });
  assert.equal(plugin.prompts + plugin.registers, 0); assert.equal(api.calls.length, 1);
});
test("launch reports an unpaired relay instead of registering", async () => {
  const api = fakeApi({ configured: { ios: false }, sources: { ios: "unpaired" } }); const plugin = fakePlugin();
  assert.deepEqual(await restorePush({ api, platform: "ios", deviceId: "phone-123456", plugin, storage: memoryStorage(), server: "s" }), { state: "unavailable", source: "unpaired" });
  assert.equal(plugin.registers, 0);
  // Older servers without sources.
  assert.deepEqual(await restorePush({ api: fakeApi({ configured: { ios: false } }), platform: "ios", deviceId: "phone-123456", plugin, storage: memoryStorage(), server: "s" }), { state: "unavailable", source: "none" });
});
test("an APNs refusal is reported to the server with its stage and the phone is not marked active", async () => {
  const api = fakeApi({ configured: { ios: true }, sources: { ios: "relay" } }); const storage = memoryStorage({ "noyau:profile": "sam" });
  await assert.rejects(restorePush({ api, platform: "ios", deviceId: "phone-123456", plugin: fakePlugin({ fail: "no valid aps-environment entitlement" }), storage, server: "s" }), /Enregistrement push refusé/);
  assert.deepEqual(api.calls.at(-1), ["/api/mobile/push-report", "POST", { stage: "registration", platform: "ios", deviceId: "phone-123456", message: "no valid aps-environment entitlement" }]);
  assert.equal(storage.getItem(pushActiveKey("s", "sam")), null);
});

test("a full storage after the server stored the token is not reported as a failure", async () => {
  const api = fakeApi({ configured: { ios: true }, sources: { ios: "local" } }); const plugin = fakePlugin(); const storage = memoryStorage({ "noyau:profile": "sam" });
  storage.setItem = () => { throw Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" }); };
  assert.deepEqual(await restorePush({ api, platform: "ios", deviceId: "phone-123456", plugin, storage, server: "https://home" }), { state: "registered", source: "local" });
});
