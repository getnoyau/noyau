// SPDX-License-Identifier: AGPL-3.0-only
// contributes.returns: a bank's or an OAuth provider's return reaches only the GET routes a plugin declared.
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { pluginReturnRoutes, pluginRoutes } from "../apps/server/plugins/routes.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { permissionInfo, validateManifest } from "../packages/shared/plugin-manifest.js";
import { closeServer, onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

const base = { manifestVersion: 1, id: "bank-link", name: "Bank", version: "1.0.0", author: "A", license: "MIT", noyau: ">=0.1.0", server: "server.js" };

test("manifest: returns needs its permission, a server and 1 to 5 fixed GET paths", () => {
  assert.equal(permissionInfo("returns").risk, "medium");
  const ok = validateManifest({ ...base, permissions: ["returns"], contributes: { returns: ["/oauth/callback", "/oauth/callback"] } });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.manifest.contributes.returns, ["/oauth/callback"]);
  assert.match(validateManifest({ ...base, contributes: { returns: ["/cb"] } }).errors.join(), /returns permission/);
  assert.match(validateManifest({ ...base, server: undefined, permissions: ["returns"], contributes: { returns: ["/cb"] } }).errors.join(), /server entry point/);
  for (const bad of [[], ["/a", "/b", "/c", "/d", "/e", "/f"], ["cb"], ["/a/../b"], ["/:id"], ["/a?x=1"], ["/"]]) {
    assert.ok(validateManifest({ ...base, permissions: ["returns"], contributes: { returns: bad } }).errors.length, JSON.stringify(bad));
  }
});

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

test("return page: sessionless, sends the browser on same-site with the query, nothing else", async (t) => {
  const service = {
    returnRoute: (id, path) => (id === "bank-link" && path === "/oauth/callback" ? `/api/plugins/${id}/routes${path}` : null),
    legacyRoute: (path) => (path === "/api/old/callback" ? { id: "bank-link", path: "/oauth/callback" } : null),
  };
  const app = express();
  const returns = pluginReturnRoutes({ service });
  app.get("/api/plugins/:id/return/*path", returns);
  app.get("/api/old/callback", returns);
  app.get("/api/old/other", returns);
  app.use((_request, response) => response.status(418).end());
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  onTeardown(t, () => closeServer(server));
  const root = `http://127.0.0.1:${server.address().port}`;

  let response = await fetch(`${root}/api/plugins/bank-link/return/oauth/callback?code=a%22b%3Cc&state=s1&x=1`, { redirect: "manual" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("content-security-policy"), "default-src 'none'; style-src 'unsafe-inline'");
  const page = await response.text();
  assert.ok(page.includes('content="0;url=/api/plugins/bank-link/routes/oauth/callback?code=a%22b%3Cc&amp;state=s1&amp;x=1"'), page);
  assert.ok(!/[<"]c/.test(page.split("url=")[1].split('"')[0]), "query stays encoded");

  response = await fetch(`${root}/api/old/callback?state=s2`);
  assert.ok((await response.text()).includes("url=/api/plugins/bank-link/routes/oauth/callback?state=s2"));
  assert.equal((await fetch(`${root}/api/plugins/bank-link/return/oauth/other`)).status, 404);
  assert.equal((await fetch(`${root}/api/plugins/other/return/oauth/callback`)).status, 404);
  assert.equal((await fetch(`${root}/api/old/other`)).status, 418, "an unknown former path goes on to the next handler");
  assert.equal((await fetch(`${root}/api/plugins/bank-link/return/oauth/callback?code=${"a".repeat(4100)}`)).status, 414);
});

test("return page: rate limited per address", async (t) => {
  const service = { returnRoute: () => "/api/plugins/bank-link/routes/cb", legacyRoute: () => null };
  const app = express();
  app.get("/api/plugins/:id/return/*path", pluginReturnRoutes({ service, limit: 3 }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  onTeardown(t, () => closeServer(server));
  const url = `http://127.0.0.1:${server.address().port}/api/plugins/bank-link/return/cb?state=s`;
  for (let index = 0; index < 3; index++) assert.equal((await fetch(url)).status, 200);
  const limited = await fetch(url);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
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

test("SDK testPlugin: a declared return route needs the account's own state, as on the server", async () => {
  const { testPlugin } = await import("../packages/plugin-sdk/index.js");
  let now = 0;
  const plugin = { routes: { "GET /start": async (_request, ctx) => ({ state: await ctx.returns.state() }), "GET /cb": async ({ query }) => ({ code: query.code }) } };
  const bench = testPlugin(plugin, { permissions: ["returns"], returns: ["/cb"], now: () => now });
  assert.equal((await bench.route("GET", "/cb", { query: { code: "x" } })).status, 403);
  const other = (await bench.route("GET", "/start", { as: "sam" })).body.state;
  assert.equal((await bench.route("GET", "/cb", { query: { code: "x", state: other } })).status, 403);
  const state = (await bench.route("GET", "/start")).body.state;
  assert.deepEqual(await bench.route("GET", "/cb", { query: { code: "x", state } }), { status: 200, body: { code: "x" } });
  assert.equal((await bench.route("GET", "/cb", { query: { code: "x", state } })).status, 403);
  const late = (await bench.route("GET", "/start")).body.state;
  now += 10 * 60_000;
  assert.equal((await bench.route("GET", "/cb", { query: { state: late } })).status, 403);
  await assert.rejects(testPlugin(plugin).route("GET", "/start"), /returns/);
});
