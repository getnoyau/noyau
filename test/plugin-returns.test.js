// contributes.returns: a bank's or an OAuth provider's return reaches only the GET routes a plugin declared.
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { pluginRoutes } from "../apps/server/plugins/routes.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { closeServer, onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

const base = { manifestVersion: 1, id: "bank-link", name: "Bank", version: "1.0.0", author: "A", license: "MIT", noyau: ">=0.1.0", server: "server.js" };

test("service: only an active plugin with the permission and the declared path", () => {
  const manifest = { permissions: ["returns"], contributes: { returns: ["/oauth/callback"] } };
  const fake = (active, value = manifest, granted = ["returns"]) => ({ active: () => active, entry: () => ({ manifest: value }), granted: () => granted });
  const route = (self, path) => PluginService.prototype.returnRoute.call(self, "bank-link", path);
  assert.equal(route(fake(true), "/oauth/callback"), "/api/plugins/bank-link/routes/oauth/callback");
  assert.equal(route(fake(true), "/oauth/other"), null);
  assert.equal(route(fake(false), "/oauth/callback"), null);
  assert.equal(route(fake(true, { ...manifest, permissions: [] }), "/oauth/callback"), null);
  assert.equal(route(fake(true, manifest, []), "/oauth/callback"), null, "permission declared but refused at install");
});

// A plugin whose return route links an outside account to the signed-in one.
const PLUGIN_SERVER = `export default {
  routes: {
    "GET /start": async (_request, ctx) => ({ state: await ctx.returns.state() }),
    "GET /oauth/callback": async ({ query }, ctx) => { await ctx.storage.set("linked", query.code); return { linked: query.code }; },
  },
};
`;

test("return route: runs only with a one-time state of the same account, 10 minutes", async (t) => {
  const temps = [];
  const tempDir = async (prefix) => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
  onTeardown(t, () => Promise.all(temps.map((dir) => removeTempDir(dir))));
  const src = await tempDir("noyau-returns-src-");
  await fs.writeFile(path.join(src, "noyau-plugin.json"), JSON.stringify({ ...base, availability: "members", permissions: ["returns"], contributes: { returns: ["/oauth/callback"] } }));
  await fs.writeFile(path.join(src, "server.js"), PLUGIN_SERVER);
  let now = Date.parse("2026-12-03T10:00:00Z");
  const svc = new PluginService({ pluginsDir: path.resolve(import.meta.dirname, "..", "plugins"), dataDir: await tempDir("noyau-returns-data-"), version: "0.229.1", legacyModules: () => ({}), adminIds: () => ["alex"], clock: () => now });
  await svc.load();
  const preview = await svc.stage({ kind: "folder", path: src });
  await svc.confirm(preview.token, { accepted: ["returns"] });
  onTeardown(t, () => svc.stopAll?.());

  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") || "lea" }; next(); });
  app.use("/api/plugins", pluginRoutes({ service: svc, isAdmin: (request) => request.profile.id === "alex" }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  onTeardown(t, () => closeServer(server));
  const call = async (rest, profile = "lea") => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/plugins/bank-link/routes${rest}`, { headers: { "x-profile": profile } });
    return { status: response.status, body: await response.json() };
  };
  const linked = (profile) => svc.hostCall("storage.get", { key: "linked" }, { pluginId: "bank-link", profileId: profile });

  // No state, an invented one, or the attacker's own state sent to the victim: refused, the plugin never runs.
  for (const query of ["?code=evil", "?code=evil&state=made-up"]) {
    const refused = await call(`/oauth/callback${query}`);
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, "return-state");
  }
  const fromSam = await call("/start", "sam");
  const attacker = fromSam.body.state;
  assert.ok(attacker, JSON.stringify(fromSam));
  assert.equal((await call(`/oauth/callback?code=evil&state=${attacker}`, "lea")).status, 403);
  assert.equal(await linked("lea"), null);
  assert.equal(await linked("sam"), null);

  // The account's own state works once.
  const started = await call("/start");
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const state = started.body.state;
  assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(await call(`/oauth/callback?code=mine&state=${state}`), { status: 200, body: { linked: "mine" } });
  assert.equal(await linked("lea"), "mine");
  assert.equal((await call(`/oauth/callback?code=again&state=${state}`)).status, 403);

  // Expired after 10 minutes.
  const late = (await call("/start")).body.state;
  now += 10 * 60_000;
  assert.equal((await call(`/oauth/callback?code=late&state=${late}`)).status, 403);
  assert.equal(await linked("lea"), "mine");

  // Only routes declared as returns are guarded; ctx.returns needs the permission.
  await svc.store.set("bank-link", { ...svc.state("bank-link"), granted: [] });
  await assert.rejects(svc.hostCall("returns.state", {}, { pluginId: "bank-link", profileId: "lea" }), /returns/);
  await assert.rejects(svc.hostCall("returns.state", {}, { pluginId: "bank-link", profileId: null }), /returns|tâche de fond/);
});
