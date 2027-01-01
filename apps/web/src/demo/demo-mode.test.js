// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoRouter } from "./demo-mode.js";
import { demoData } from "./demo-data.js";

test("router serves sessions and appends sent messages to the conversation", () => {
  const data = demoData(0);
  const route = createDemoRouter(data, () => 5);
  const { sessions } = route("GET", "/api/sessions");
  assert.deepEqual(sessions.map(({ id }) => id), data.sessions.map(({ id }) => id));
  assert.deepEqual(sessions.filter(({ core }) => core).map(({ id }) => id), ["demo-noyau"]);
  assert.equal(route("GET", "/api/auth/session").authenticated, true);
  assert.equal(route("POST", "/api/auth/biometric/session", "{}").profile.id, data.profile.id);
  const before = route("GET", "/api/sessions/demo-atlas-tests/conversation?limit=50").messages.length;
  route("POST", "/api/sessions/demo-atlas-tests/send", JSON.stringify({ text: "Oui, rembourse-les." }));
  const after = route("GET", "/api/sessions/demo-atlas-tests/conversation?limit=50").messages;
  assert.equal(after.length, before + 1);
  assert.equal(after.at(-1).text, "Oui, rembourse-les.");
});

test("demo: the gateway answers with complete shapes (the Settings screen does not crash)", () => {
  const route = createDemoRouter(demoData(0), () => 1_000_000_000);
  assert.deepEqual(route("GET", "/api/gateway/status").models, []);
  assert.deepEqual(route("GET", "/api/gateway/keys").keys, []);
  const overview = route("GET", "/api/gateway/admin/overview");
  assert.deepEqual([overview.providers, overview.keys, overview.policy.profiles], [[], [], {}]);
});
