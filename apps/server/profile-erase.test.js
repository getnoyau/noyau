// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eraseProfileData } from "./profile-erase.js";

const memoryStore = (initial) => {
  const map = new Map(Object.entries(initial));
  return { all: () => Object.fromEntries(map), get: (id) => map.get(id), set: async (id, value) => { map.set(id, value); }, remove: async (id) => { map.delete(id); } };
};

async function setup() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-erase-"));
  const profilesDir = path.join(dir, "profiles");
  for (const id of ["leaver", "stayer"]) {
    await fs.mkdir(path.join(profilesDir, id), { recursive: true });
    await fs.writeFile(path.join(profilesDir, id, "TO DO.md"), "- [ ] task\n");
  }
  const store = memoryStore({
    "noyau-a": { profileId: "leaver", projectId: "p-leaver" },
    "noyau-core": { profileId: "leaver", core: true },
    "noyau-b": { profileId: "stayer", projectId: "p-leaver" },
    "noyau-c": { profileId: "stayer", projectId: "p-stayer" },
  });
  const projects = memoryStore({ "p-leaver": { profileId: "leaver", gitRemote: { url: "x" } }, "p-stayer": { profileId: "stayer" } });
  let archived = [{ id: "arch-1", profileId: "leaver" }, { id: "arch-2", profileId: "stayer" }];
  const archives = { list: async ({ profileId }) => archived.filter((item) => item.profileId === profileId), remove: async (id) => { archived = archived.filter((item) => item.id !== id); } };
  const stopped = []; const forgotten = [];
  const stopAgent = async (id) => { stopped.push(id); await store.remove(id); };
  const forgetProject = async (id, project) => { forgotten.push([id, Boolean(project?.gitRemote)]); };
  return { dir, profilesDir, store, projects, archives, stopAgent, forgetProject, stopped, forgotten, archived: () => archived };
}

test("erasing an account stops its agents and removes its archives, projects and task folder only", async (t) => {
  const ctx = await setup();
  t.after(() => fs.rm(ctx.dir, { recursive: true, force: true }));
  const result = await eraseProfileData("leaver", ctx);
  assert.deepEqual(result, { agents: 2, projects: 1 });
  assert.deepEqual(ctx.stopped.sort(), ["noyau-a", "noyau-core"]);
  assert.deepEqual(Object.keys(ctx.store.all()).sort(), ["noyau-b", "noyau-c"]);
  // Another person's agent filed under the removed project stays, unfiled.
  assert.equal(ctx.store.get("noyau-b").projectId, null);
  assert.equal(ctx.store.get("noyau-c").projectId, "p-stayer");
  assert.deepEqual(Object.keys(ctx.projects.all()), ["p-stayer"]);
  assert.deepEqual(ctx.forgotten, [["p-leaver", true]]);
  assert.deepEqual(ctx.archived().map((item) => item.id), ["arch-2"]);
  await assert.rejects(fs.access(path.join(ctx.profilesDir, "leaver")));
  await fs.access(path.join(ctx.profilesDir, "stayer", "TO DO.md"));
});

test("an agent that fails to stop does not keep the rest of the account", async (t) => {
  const ctx = await setup();
  t.after(() => fs.rm(ctx.dir, { recursive: true, force: true }));
  const warnings = [];
  await eraseProfileData("leaver", { ...ctx, stopAgent: async () => { throw new Error("tmux gone"); }, log: { warn: (message) => warnings.push(message) } });
  assert.equal(warnings.length, 2);
  assert.deepEqual(Object.keys(ctx.projects.all()), ["p-stayer"]);
  await assert.rejects(fs.access(path.join(ctx.profilesDir, "leaver")));
});

test("a failing archive or project store still erases everything else and counts the failures", async (t) => {
  const ctx = await setup();
  t.after(() => fs.rm(ctx.dir, { recursive: true, force: true }));
  const warnings = [];
  const archives = { ...ctx.archives, remove: async () => { throw new Error("disk full"); } };
  const projects = { ...ctx.projects, remove: async () => { throw new Error("read-only"); } };
  const result = await eraseProfileData("leaver", { ...ctx, archives, projects, log: { warn: (message) => warnings.push(message) } });
  assert.deepEqual(result, { agents: 2, projects: 1, failures: 2 });
  assert.equal(warnings.length, 2);
  assert.deepEqual(ctx.stopped.sort(), ["noyau-a", "noyau-core"]);
  await assert.rejects(fs.access(path.join(ctx.profilesDir, "leaver")));
});

test("a profile id that escapes the profiles folder never deletes anything outside it", async (t) => {
  const ctx = await setup();
  t.after(() => fs.rm(ctx.dir, { recursive: true, force: true }));
  await eraseProfileData("..", ctx);
  await fs.access(ctx.profilesDir);
  await assert.rejects(eraseProfileData("", ctx), /profileId required/);
});
