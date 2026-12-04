// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { SkillsManager } from "../apps/server/skills-manager.js";
import { registerSkillsRoutes } from "../apps/server/skills-routes.js";

async function server() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "skills-routes-"));
  await fs.mkdir(path.join(base, "home", ".claude"), { recursive: true });
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") || "main" }; next(); });
  registerSkillsRoutes(app, { manager: new SkillsManager({ dataDir: path.join(base, "data"), home: path.join(base, "home") }), isPrimary: (request) => request.profile.id === "main" });
  const listener = await new Promise((resolve) => { const it = app.listen(0, "127.0.0.1", () => resolve(it)); });
  const url = `http://127.0.0.1:${listener.address().port}`;
  const call = async (route, { method = "GET", body, profile = "main", headers = {} } = {}) => {
    const response = await fetch(url + route, { method, headers: { "x-profile": profile, ...(body && !Buffer.isBuffer(body) ? { "content-type": "application/json" } : {}), ...headers }, body: body ? (Buffer.isBuffer(body) ? body : JSON.stringify(body)) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { base, call, close: async () => { listener.close(); await fs.rm(base, { recursive: true, force: true }); } };
}

test("routes skills : profil principal seulement, cycle complet", async () => {
  const { base, call, close } = await server();
  try {
    assert.equal((await call("/api/skills", { profile: "invite" })).status, 403);
    assert.equal((await call("/api/skills/global/0", { method: "POST", body: { name: "x" }, profile: "invite" })).status, 403);
    assert.equal((await call("/api/skills/global/0", { method: "POST", body: { name: "deploy", description: "Met en ligne" } })).status, 200);
    assert.equal((await call("/api/skills/global/0", { method: "POST", body: { name: "../x" } })).status, 400);
    const read = await call("/api/skills/global/0/deploy");
    assert.match(read.body.content, /Met en ligne/);
    // SKILL.md larger than Noyau's general JSON limit (32 KB).
    const big = `---\nname: deploy\n---\n${"x".repeat(100_000)}`;
    assert.equal((await call("/api/skills/global/0/deploy", { method: "PUT", body: { content: big } })).status, 200);
    assert.equal((await call(`/api/skills/global/0/deploy/file?path=${encodeURIComponent("../../secret")}`)).status, 400);
    const toggled = await call("/api/skills/global/0/deploy/targets", { method: "POST", body: { target: "engine:claude", enabled: true } });
    assert.equal(toggled.body.targets["engine:claude"], "installed");
    assert.equal((await call(`/api/skills/${encodeURIComponent("engine:claude")}/0/deploy/targets`, { method: "POST", body: { target: "all", enabled: true } })).status, 400);
    const list = await call("/api/skills");
    assert.equal(list.body.scopes.find((scope) => scope.id === "engine:claude").skills[0].linked, "global");

    await fs.mkdir(path.join(base, "z", "zipped"), { recursive: true });
    await fs.writeFile(path.join(base, "z", "zipped", "SKILL.md"), "---\nname: zipped\n---\n");
    execFileSync("zip", ["-qr", path.join(base, "z.zip"), "zipped"], { cwd: path.join(base, "z") });
    const imported = await call("/api/skills/global/0/import-zip?name=z.zip", { method: "POST", body: await fs.readFile(path.join(base, "z.zip")), headers: { "content-type": "application/zip" } });
    assert.deepEqual(imported.body.names, ["zipped"]);

    const removed = await call("/api/skills/global/0/deploy", { method: "DELETE" });
    assert.ok(removed.body.trashed);
    assert.equal((await call("/api/skills/trash")).body.items.length, 1);
    assert.equal((await call(`/api/skills/trash/${removed.body.trashed}/restore`, { method: "POST" })).status, 200);
    assert.equal((await call("/api/skills/trash/..%2F..%2Fetc", { method: "DELETE" })).status, 404);
  } finally { await close(); }
});
