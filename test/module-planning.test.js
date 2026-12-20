// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { planningConfig } from "../apps/server/module-planning.js";
import { ModuleService } from "../apps/server/module-service.js";

class MemoryStore {
  constructor() { this.data = {}; }
  get(id) { return this.data[id] || null; }
  all() { return this.data; }
  async set(id, value) { this.data[id] = value; }
  async remove(id) { delete this.data[id]; }
}

test("planningConfig confines queue files to home and rejects bad timers", () => {
  const [entry] = planningConfig([{ id: "tiktok", kind: "queue", label: "TikTok", channels: ["TikTok"], queue: { file: "~/q/queue.json" } }], "/home/u");
  assert.equal(entry.queue.file, "/home/u/q/queue.json");
  assert.deepEqual(entry.queue.pending, ["todo", "retry"]);
  assert.throws(() => planningConfig([{ id: "x", kind: "queue", queue: { file: "/etc/passwd.json" } }], "/home/u"));
  assert.throws(() => planningConfig([{ id: "x", unit: "foo.service" }], "/home/u"));
});

test("environment override survives refresh, removal hides the proposal", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-planning-"));
  const project = path.join(home, "demo");
  await fs.mkdir(path.join(project, ".noyau", "modules"), { recursive: true });
  await fs.writeFile(path.join(project, ".noyau", "modules", "social.json"), JSON.stringify({
    id: "social",
    project: "Demo",
    name: "Social",
    controlUnits: ["post.timer"],
    planning: [
      { id: "post", unit: "post.timer", label: "Post image", channels: ["X"] },
    ],
  }));
  const run = async () => ({ stdout: "" });
  const store = new MemoryStore();
  const service = new ModuleService({ workspaceRoot: home, store, homeDir: home, run });
  const projects = { p1: { name: "Demo" } };
  try {
    await service.install("p1--social", projects);
    let { modules } = await service.list(projects);
    assert.equal(modules[0].environment, "development");
    await service.setEnvironment("p1--social", "production");
    ({ modules } = await service.list(projects));
    assert.equal(modules[0].environment, "production");
    assert.equal(modules[0].defaultEnvironment, "development");

    await service.remove("p1--social");
    const after = await service.list(projects);
    assert.equal(after.modules.length, 0);
    assert.equal(after.proposals.length, 0);
    assert.equal(after.removed[0].id, "p1--social");
    await service.install("p1--social", projects);
    ({ modules } = await service.list(projects));
    assert.equal(modules[0].environment, "production");
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});
