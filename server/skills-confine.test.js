// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SkillsManager } from "./skills-manager.js";

// A member agent controls its project tree: no symlink there may lead the host-side server outside the project.
async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-skills-confine-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = path.join(root, "proj");
  const victim = path.join(root, "victim", "home1");
  await fs.mkdir(path.join(project, ".claude"), { recursive: true });
  await fs.mkdir(path.join(victim, ".ssh"), { recursive: true });
  await fs.writeFile(path.join(victim, ".ssh", "id_test"), "SECRET-KEY\n");
  const manager = new SkillsManager({ dataDir: path.join(root, "data"), home: path.join(root, "home"), projects: () => [{ id: "p1", name: "p", root: project }] });
  return { root, project, victim, manager };
}

test("project skills root relinked outside the project is refused for read, write and listing", async (t) => {
  const { root, project, victim, manager } = await setup(t);
  await fs.symlink(path.join(root, "victim"), path.join(project, ".claude", "skills"));
  await assert.rejects(manager.readFile("project:p1", 0, "home1", ".ssh/id_test"), (error) => error.status === 403);
  await assert.rejects(manager.writeFile("project:p1", 0, "home1", ".bashrc", { content: "echo pwned\n" }), (error) => error.status === 403);
  await assert.rejects(fs.access(path.join(victim, ".bashrc")));
  const scope = (await manager.list()).scopes.find((item) => item.id === "project:p1");
  assert.equal(scope.skills.length, 0);
});

test("a relinked .claude folder above the skills root is refused too", async (t) => {
  const { root, project, manager } = await setup(t);
  await fs.rm(path.join(project, ".claude"), { recursive: true });
  await fs.mkdir(path.join(root, "victim", "skills"), { recursive: true });
  await fs.symlink(path.join(root, "victim"), path.join(project, ".claude"));
  await fs.mkdir(path.join(root, "victim", "skills", "s1"));
  await fs.writeFile(path.join(root, "victim", "skills", "s1", "SKILL.md"), "secret");
  await assert.rejects(manager.read("project:p1", 0, "s1"), (error) => error.status === 403);
});

test("symlinked files and folders inside a project skill are neither read nor written through", async (t) => {
  const { project, victim, manager } = await setup(t);
  await manager.create("project:p1", 0, { name: "s1" });
  const skill = path.join(project, ".claude", "skills", "s1");
  await fs.symlink(path.join(victim, ".ssh", "id_test"), path.join(skill, "key"));
  await fs.symlink(victim, path.join(skill, "home"));
  await assert.rejects(manager.readFile("project:p1", 0, "s1", "key"), (error) => error.status === 403);
  await assert.rejects(manager.readFile("project:p1", 0, "s1", "home/.ssh/id_test"), (error) => error.status === 403);
  await assert.rejects(manager.writeFile("project:p1", 0, "s1", "home/.bashrc", { content: "x" }), (error) => error.status === 403);
  await assert.rejects(fs.access(path.join(victim, ".bashrc")));
  // SKILL.md swapped for a link to a secret reads as empty, not as the secret.
  await fs.rm(path.join(skill, "SKILL.md"));
  await fs.symlink(path.join(victim, ".ssh", "id_test"), path.join(skill, "SKILL.md"));
  assert.equal((await manager.read("project:p1", 0, "s1")).content, "");
});

test("a hard link to a file outside the skill is not overwritten", async (t) => {
  const { root, project, manager } = await setup(t);
  await manager.create("project:p1", 0, { name: "s1" });
  const outside = path.join(root, "outside.txt");
  await fs.writeFile(outside, "keep");
  await fs.link(outside, path.join(project, ".claude", "skills", "s1", "linked.txt"));
  await assert.rejects(manager.writeFile("project:p1", 0, "s1", "linked.txt", { content: "pwned" }), (error) => error.status === 403);
  assert.equal(await fs.readFile(outside, "utf8"), "keep");
});

test("ordinary project skill files still read and write", async (t) => {
  const { manager } = await setup(t);
  await manager.create("project:p1", 0, { name: "s1", description: "d" });
  await manager.writeFile("project:p1", 0, "s1", "docs/notes.md", { content: "hello" });
  assert.equal((await manager.readFile("project:p1", 0, "s1", "docs/notes.md")).content, "hello");
  await manager.writeFile("project:p1", 0, "s1", "docs/notes.md", { content: "hi" });
  assert.equal((await manager.readFile("project:p1", 0, "s1", "docs/notes.md")).content, "hi");
  assert.match((await manager.read("project:p1", 0, "s1")).content, /name: s1/);
});
