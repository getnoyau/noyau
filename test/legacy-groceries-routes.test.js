// SPDX-License-Identifier: AGPL-3.0-only
// Former Courses paths kept for the UI bundled in the 0.285 app binary (TODO remove after store review 0.285).
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { legacyGroceriesRoutes } from "../apps/server/legacy-groceries-routes.js";

function fakeService() {
  const devices = [];
  const jobs = new Map();
  const calls = [];
  return {
    calls, jobs,
    listDevices: (id, who) => devices.filter((device) => device.profileId === who.profileId),
    addDevice: async (id, who, label) => { const device = { id: `d${devices.length + 1}`, profileId: who.profileId, label, createdAt: 1, expiresAt: 2 }; devices.push(device); return { id: device.id, token: "secret", expiresAt: 2 }; },
    revokeDevice: async (id, who, deviceId) => { const at = devices.findIndex((device) => device.id === deviceId && device.profileId === who.profileId); if (at < 0) throw Object.assign(new Error("Appareil introuvable."), { statusCode: 404 }); devices.splice(at, 1); return { revoked: true }; },
    invoke: async (id, kind, _name, { method, path, body }, who) => {
      calls.push([id, kind, method, path, who.profileId]);
      if (method === "POST" && path === "/import-jobs") {
        if (!String(body?.url).startsWith("https://")) return { status: 400, body: { error: "Lien https public requis." } };
        const job = { id: `j${jobs.size + 1}`, url: body.url, status: "queued", polls: 0 };
        jobs.set(job.id, job);
        return { status: 202, body: { job } };
      }
      const job = jobs.get(path.split("/")[2]);
      if (method === "DELETE") { jobs.delete(job.id); return { status: 204, body: null }; }
      if (++job.polls >= 2) Object.assign(job, job.url.includes("fail") ? { status: "error", error: "Recette introuvable." } : { status: "ready", result: { title: "Soupe" } });
      return { body: { job } };
    },
  };
}

async function serve(t, service) {
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: "alex" }; next(); });
  app.use("/api/groceries", legacyGroceriesRoutes({ service, isAdmin: () => true, poll: 5, wait: 2000 }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/api/groceries`;
}
const json = (method, body) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("phone pairing keeps the former replies on top of the plugin's devices", async (t) => {
  const root = await serve(t, fakeService());
  let response = await fetch(`${root}/devices`, json("POST", { name: "iPhone" }));
  assert.deepEqual([response.status, await response.json()], [201, { id: "d1", token: "secret", expiresAt: 2, scope: "groceries.sync" }]);
  response = await fetch(`${root}/devices`);
  assert.deepEqual(await response.json(), { devices: [{ id: "d1", name: "iPhone", createdAt: 1, expiresAt: 2 }] });
  assert.equal((await fetch(`${root}/devices/d1`, { method: "DELETE" })).status, 204);
  assert.equal((await fetch(`${root}/devices/unknown`, { method: "DELETE" })).status, 204, "logout revokes blindly");
  assert.deepEqual(await (await fetch(`${root}/devices`)).json(), { devices: [] });
});

test("the one-shot recipe import waits for the plugin's background job and answers the recipe", async (t) => {
  const service = fakeService();
  const root = await serve(t, service);
  let response = await fetch(`${root}/recipe-import`, json("POST", { url: "https://example.com/soupe" }));
  assert.deepEqual([response.status, await response.json()], [200, { title: "Soupe" }]);
  assert.equal(service.jobs.size, 0, "the job is removed once answered");
  response = await fetch(`${root}/recipe-import`, json("POST", { url: "https://example.com/fail" }));
  assert.deepEqual([response.status, await response.json()], [422, { error: "Recette introuvable." }]);
  response = await fetch(`${root}/recipe-import`, json("POST", { url: "ftp://example.com" }));
  assert.deepEqual([response.status, await response.json()], [400, { error: "Lien https public requis." }]);
  assert.ok(service.calls.every(([id, kind, , , profileId]) => id === "noyau-groceries" && kind === "route" && profileId === "alex"));
});
