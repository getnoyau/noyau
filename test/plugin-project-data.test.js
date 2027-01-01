// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { testPlugin } from "../packages/plugin-sdk/index.js";
import { runNoyauCall } from "../apps/server/plugins/capabilities.js";
import { readPluginData } from "../apps/server/projects/plugin-data.js";
import { projectMediaRoutes } from "../apps/server/routes/project-media.js";

const temps = [];
const tempDir = async () => { const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-data-"))); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const leave = async (root, name, text) => {
  await fs.mkdir(path.join(root, ".noyau", "plugins"), { recursive: true });
  await fs.writeFile(path.join(root, ".noyau", "plugins", name), text);
};

test("a data file is refused when broken or too big, and ignored through a link", async () => {
  const [root, outside] = [await tempDir(), await tempDir()];
  await leave(root, "daily.json", "{");
  await assert.rejects(readPluginData([root], "daily"), { statusCode: 422 });
  await leave(root, "daily.json", JSON.stringify("x".repeat(2 * 1024 * 1024)));
  await assert.rejects(readPluginData([root], "daily"), { statusCode: 413 });
  await leave(outside, "daily.json", "{\"secret\":1}");
  await fs.rm(path.join(root, ".noyau", "plugins", "daily.json"));
  await fs.symlink(path.join(outside, ".noyau", "plugins", "daily.json"), path.join(root, ".noyau", "plugins", "daily.json"));
  assert.equal((await readPluginData([root], "daily")).data, null);
  await fs.rm(path.join(root, ".noyau"), { recursive: true });
  await fs.symlink(path.join(outside, ".noyau"), path.join(root, ".noyau"));
  assert.equal((await readPluginData([root], "daily")).data, null);
});

test("the route answers the accounts that see the project only", async () => {
  const root = await tempDir();
  await leave(root, "daily.json", "[1]");
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") }; next(); });
  app.use(projectMediaRoutes({ projectImages: { roots: () => [root] }, projectLogos: {}, projectVisible: (profile) => profile === "sam", projects: new Map([["project-abc-0a1b2c", {}]]) }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const ask = (profile) => fetch(`http://127.0.0.1:${server.address().port}/api/projects/project-abc-0a1b2c/plugin-data/daily`, { headers: { "x-profile": profile } });
    assert.equal((await ask("lea")).status, 404);
    assert.deepEqual((await (await ask("sam")).json()).data, [1]);
  } finally { server.close(); }
});

test("ctx.noyau.projects.data: needs its permission, a real project id, and reads the calling plugin's file only", async () => {
  const asked = [];
  const base = { pluginId: "daily", pluginName: "Daily", profileId: "sam", notify: async () => {}, noyauApi: () => async (...args) => { asked.push(args); return { data: null, updatedAt: null }; } };
  const args = { projectId: "project-abc-0a1b2c", pluginId: "other", plugin: "other" };
  await assert.rejects(runNoyauCall({ ...base, granted: ["projects:read", "projects:brand"] }, { name: "projects.data", args }), { statusCode: 403 });
  const granted = ["projects:data"];
  await assert.rejects(runNoyauCall({ ...base, granted }, { name: "projects.data", args: { projectId: "../admin" } }), { statusCode: 404 });
  await runNoyauCall({ ...base, granted }, { name: "projects.data", args });
  assert.deepEqual(asked, [["GET", "/api/projects/project-abc-0a1b2c/plugin-data/daily", undefined]]);
  const bench = testPlugin({ actions: { go: (_payload, ctx) => ctx.noyau.projects.data(args) } }, { permissions: granted, noyau: { projects: { data: ({ projectId }) => ({ data: projectId }) } } });
  assert.equal((await bench.action("go")).data, "project-abc-0a1b2c");
});
