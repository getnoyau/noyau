// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { PluginService } from "./service.js";

test("a connection that worked is told once with its project, and nothing else is", async () => {
  const told = [];
  const connection = { id: "instagram", route: "PUT /connections/instagram", field: "key", create: "instagram" };
  const manifest = { id: "noyau-social", contributes: { connections: [connection] } };
  const service = { onConnection: (event) => { told.push(event); } };
  const call = (input, reply) => PluginService.prototype.announceConnection.call(service, manifest, { method: "PUT", path: "/connections/instagram", body: { key: "k", project: "p1" }, ...input }, reply, "owner");

  call({}, { services: [] });
  assert.deepEqual(told, [{ plugin: "noyau-social", connection, projectId: "p1", profileId: "owner" }]);
  call({}, { status: 422, body: { error: "refused" } });
  call({ method: "DELETE" }, {});
  call({ path: "/connections/instagram/use" }, {});
  call({ body: { project: "p1" } }, {});
  assert.equal(told.length, 1);
});
