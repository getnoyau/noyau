// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { PluginService } from "../apps/server/plugins/service.js";
import { projectMediaRoutes } from "../apps/server/routes/project-media.js";

const temps = [];
const tempDir = async (prefix) => { const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix))); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const write = async (root, files) => {
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
};

test("the route gives the proved profiles of the asked project, to the accounts that see it", async () => {
  const [mine, other] = ["project-abc-0a1b2c", "project-def-0a1b2c"];
  const asked = [];
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") }; next(); });
  app.use(projectMediaRoutes({ projectImages: { roots: () => [] }, projectLogos: {}, projectVisible: (profile, id) => profile === "sam" && id === mine, projects: new Map([[mine, {}], [other, {}]]), provenProfiles: (id) => { asked.push(id); return ["https://www.youtube.com/@atlas.tv"]; } }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const ask = (profile, id, hosts = "youtube.com") => fetch(`http://127.0.0.1:${server.address().port}/api/projects/${id}/links?hosts=${hosts}`, { headers: { "x-profile": profile } });
    assert.deepEqual([(await ask("lea", mine)).status, (await ask("sam", other)).status, (await ask("sam", mine, "")).status, asked], [404, 404, 400, []]);
    assert.deepEqual((await (await ask("sam", mine)).json()).links.map(({ url, source }) => [url, source]), [["https://www.youtube.com/@atlas.tv", "playbook"]]);
    assert.deepEqual((await (await ask("sam", mine, "x.com")).json()).links, []);
    assert.deepEqual(asked, [mine, mine]);
  } finally { server.close(); }
});

const manifest = { manifestVersion: 1, id: "daily", name: "Daily", version: "1.0.0", description: "x", author: { name: "A" }, license: "MIT", noyau: ">=0.229.0", server: "server.js", permissions: ["schedules", "secrets:account"], contributes: { schedules: [{ id: "snap", every: "6h", scope: "account" }] } };

test("an account-scoped task runs once per account with data, isolated, and one failure stops nobody", async () => {
  const src = await tempDir("noyau-daily-src-");
  await write(src, {
    "noyau-plugin.json": JSON.stringify(manifest),
    "server.js": `import { definePlugin } from "@getnoyau/plugin-sdk";
export default definePlugin({
  actions: {
    start: async (payload, ctx) => { await ctx.storage.set("runs", 0); if (payload.key) await ctx.accountSecrets.set("key", payload.key); },
    runs: async (_payload, ctx) => ({ runs: await ctx.storage.get("runs"), seen: await ctx.storage.get("seen") }),
    now: async (_payload, ctx) => ctx.schedules.run("snap"),
  },
  schedules: { snap: async (ctx) => {
    const key = await ctx.accountSecrets.get("key");
    if (!key) throw new Error("no key for " + ctx.profile.id);
    await ctx.storage.set("seen", [ctx.profile.id, key]);
    await ctx.storage.set("runs", (await ctx.storage.get("runs")) + 1);
  } },
});`,
  });
  let now = Date.now();
  const accounts = [{ id: "alex", admin: true }, { id: "sam", admin: false }, { id: "lea", admin: false }, { id: "new", admin: false }];
  const svc = new PluginService({ pluginsDir: path.join(src, "none"), dataDir: await tempDir("noyau-daily-"), version: "0.229.1", adminIds: () => ["alex"], accounts: () => accounts, clock: () => now });
  await svc.load();
  try {
    const preview = await svc.stage({ kind: "folder", path: src });
    await svc.confirm(preview.token, { accepted: manifest.permissions });
    await svc.update("daily", { enabled: true, availability: "members" });
    const act = async (id, name, payload = {}) => svc.invoke("daily", "action", name, { payload }, { profileId: id, admin: id === "alex" });
    await act("alex", "start");
    await act("sam", "start", { key: "sam-key" });
    await act("lea", "start", { key: "lea-key" });
    await Promise.all(svc.runDueSchedules());
    // Alex has no key: that run fails, is reported, and the two others still get theirs.
    assert.match(svc.scheduleRuns.get("daily/snap").error, /no key for alex/);
    assert.deepEqual(await act("sam", "runs"), { runs: 1, seen: ["sam", "sam-key"] });
    assert.deepEqual(await act("lea", "runs"), { runs: 1, seen: ["lea", "lea-key"] });
    assert.equal(await svc.storageStore.hasData("daily", "new"), false, "an account that never used the plugin is left alone");
    assert.equal(svc.runDueSchedules().length, 0);

    // Asked by one account: only that account runs.
    assert.deepEqual(await act("sam", "now"), { started: true });
    await Promise.all(svc.scheduleRunning.values());
    assert.equal((await act("sam", "runs")).runs, 2);
    assert.equal((await act("lea", "runs")).runs, 1);

    // Closed to members: their tasks stop.
    await svc.update("daily", { availability: "admins" });
    now += 7 * 3_600_000;
    await Promise.all(svc.runDueSchedules());
    await svc.update("daily", { availability: "members" });
    assert.equal((await act("sam", "runs")).runs, 2);
  } finally { svc.stopAll(); }
});

test("Git install: only github.com/getnoyau repositories may use the reserved prefix", async () => {
  const asked = [];
  const stage = async (source, _dir, options) => { asked.push(options.official); throw Object.assign(new Error("stop"), { statusCode: 422 }); };
  const svc = new PluginService({ pluginsDir: "/nonexistent", dataDir: await tempDir("noyau-git-"), version: "0.229.1", registry: { stage } });
  await svc.load();
  const urls = ["https://github.com/getnoyau/noyau-plugin-social.git", "https://github.com/getnoyau.evil/x", "https://github.com/evil/getnoyau", "https://evil.org/https://github.com/getnoyau/x"];
  for (const url of urls) await assert.rejects(svc.stage({ kind: "git", url }), /stop/);
  await assert.rejects(svc.stage({ kind: "folder", path: "/x", url: urls[0] }), /stop/);
  assert.deepEqual(asked, [true, false, false, false, false]);
});
