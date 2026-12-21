// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { PluginService } from "./service.js";

const manifest = (voice, server = "server.js") => ({ name: "Social", server, contributes: { voice } });
const voice = { links: [{ id: "calendar", view: "main", title: "Calendar", params: {} }], queries: [{ id: "figures", description: "d", route: "GET /voice/figures", params: {} }] };

// The voice methods only use a few members of the service: a stand-in keeps the test small.
function stand({ granted = ["voice:read"], available = true, bundled = false } = {}) {
  const entry = { manifest: manifest(voice) };
  const invoked = [];
  return {
    invoked,
    self: {
      bundled: new Map(bundled ? [["social", entry]] : []),
      thirdParty: new Map(bundled ? [] : [["social", entry]]),
      availableTo: () => available,
      granted: () => granted,
      need(id, permission) { if (!granted.includes(permission)) throw Object.assign(new Error("not granted"), { status: 403 }); },
      runnable: () => ({ manifest: entry.manifest }),
      invoke: async (...args) => { invoked.push(args); return { status: 200, body: { value: 1 } }; },
    },
  };
}

test("a plugin's voice declaration is offered only when voice:read was granted and the plugin is available", () => {
  const call = (options) => PluginService.prototype.voiceDeclarations.call(stand(options).self, { admin: false });
  assert.equal(call({}).length, 1);
  assert.deepEqual(call({}).at(0).queries.map((query) => query.id), ["figures"]);
  assert.deepEqual(call({ granted: [] }), []);
  assert.deepEqual(call({ available: false }), []);
  assert.equal(call({ granted: [], bundled: true }).length, 1);
});

test("a voice query calls only a declared GET route, with the checked query, for the person", async () => {
  const { self, invoked } = stand();
  const body = await PluginService.prototype.voiceQuery.call(self, "social", "figures", { project: "p1" }, { profileId: "u1", admin: false });
  assert.deepEqual(body, { value: 1 });
  assert.deepEqual(invoked[0], ["social", "route", null, { method: "GET", path: "/voice/figures", query: { project: "p1" }, body: null }, { profileId: "u1", admin: false }]);
  await assert.rejects(PluginService.prototype.voiceQuery.call(self, "social", "secret", {}, { profileId: "u1" }), /Unknown voice query/);
  const denied = stand({ granted: [] });
  await assert.rejects(PluginService.prototype.voiceQuery.call(denied.self, "social", "figures", {}, { profileId: "u1" }), /not granted/);
});
