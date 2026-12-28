// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createProjectAccess } from "./project-access.js";

class MemoryStore {
  constructor(data = {}) { this.data = data; }
  all() { return this.data; }
  get(id) { return this.data[id] || null; }
  async set(id, value) { this.data[id] = value; }
  async setMany(entries) { for (const [id, value] of entries) this.data[id] = value; }
}

function setup({ projects = {}, sessions = {}, disabled = [], fullAccess = ["alex"], sandboxed = ["sam", "kim"] } = {}) {
  const ids = ["alex", "sam", "kim"];
  const profiles = {
    list: () => ids.map((id) => ({ id })),
    isActive: (id) => ids.includes(id) && !disabled.includes(id),
    can: (id, grant) => grant !== "fullAccess" || fullAccess.includes(id),
  };
  const projectStore = new MemoryStore(projects);
  const access = createProjectAccess({ projects: projectStore, sessions: new MemoryStore(sessions), profiles, primaryProfileId: () => "alex", sandboxed: (id) => sandboxed.includes(id) });
  return { access, projectStore };
}

test("legacy shared:true keeps every current profile, with write access", async () => {
  const { access, projectStore } = setup({ projects: { atlas: { name: "Atlas", profileId: "alex", shared: true }, orbit: { name: "Orbit", profileId: "alex", shared: false } } });
  assert.equal(await access.migrateLegacySharing(), 2);
  assert.deepEqual(projectStore.get("atlas").sharing, { mode: "users", users: [{ id: "sam", access: "write" }, { id: "kim", access: "write" }] });
  assert.equal(projectStore.get("atlas").shared, true);
  assert.equal(access.projectAccessLevel("sam", "atlas"), "write");
  assert.equal(access.projectVisible("sam", "orbit"), false);
  assert.equal(await access.migrateLegacySharing(), 0, "migration runs once");
});

test("a project shared with one user stays hidden from the others, admins included", () => {
  const { access } = setup({ projects: { atlas: { profileId: "sam", sharing: { mode: "users", users: [{ id: "kim", access: "read" }] } } } });
  assert.equal(access.projectAccessLevel("sam", "atlas"), "owner");
  assert.equal(access.projectAccessLevel("kim", "atlas"), "read");
  assert.equal(access.projectWritable("kim", "atlas"), false);
  assert.equal(access.projectVisible("alex", "atlas"), false);
  assert.deepEqual(Object.keys(access.scopedProjects("alex")), []);
  assert.deepEqual([...access.foreignSharedProjects("kim").keys()], ["sam"]);
});

test("a disabled profile loses every grant", () => {
  const { access } = setup({ projects: { atlas: { profileId: "alex", sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } } }, disabled: ["sam"] });
  assert.equal(access.projectVisible("sam", "atlas"), false);
});

test("project agents follow the project's sharing, not their old shared flag", () => {
  const { access } = setup({
    projects: { atlas: { profileId: "alex", sharing: { mode: "users", users: [{ id: "sam", access: "read" }] } } },
    sessions: { a1: { profileId: "alex", projectId: "atlas", shared: true }, a2: { profileId: "alex", shared: true }, a3: { profileId: "alex" } },
  });
  assert.equal(access.sessionVisible("sam", "a1"), true);
  assert.equal(access.sessionWritable("sam", "a1"), false);
  assert.equal(access.sessionVisible("kim", "a1"), false, "shared flag no longer leaks a project agent");
  assert.equal(access.sessionVisible("kim", "a2"), true, "an agent outside any project keeps its shared flag");
  assert.equal(access.sessionVisible("kim", "a3"), false);
});

test("driving someone else's full-access agent needs the full-access right yourself", () => {
  const atlas = { profileId: "alex", sharing: { mode: "users", users: [{ id: "sam", access: "write" }, { id: "kim", access: "write" }] } };
  const { access } = setup({
    fullAccess: ["alex", "kim"],
    projects: { atlas },
    sessions: { yolo: { profileId: "alex", projectId: "atlas", permissionMode: "full" }, legacy: { profileId: "alex", projectId: "atlas", yolo: true }, calm: { profileId: "alex", projectId: "atlas", permissionMode: "supervised" } },
  });
  assert.equal(access.sessionWritable("sam", "yolo"), false, "write share, no full access: read only");
  assert.equal(access.sessionWritable("sam", "legacy"), false);
  assert.equal(access.sessionVisible("sam", "yolo"), true, "still visible");
  assert.equal(access.sessionWritable("sam", "calm"), false, "a supervised host agent still runs what its driver types");
  assert.equal(access.sessionWritable("kim", "yolo"), true, "a member with the right drives it");
  assert.equal(access.sessionWritable("alex", "yolo"), true, "the owner always does");
});

test("an agent outside a project can be shared with chosen people, read or write", () => {
  const { access } = setup({ sandboxed: ["alex", "sam", "kim"], sessions: { solo: { profileId: "alex", sharing: { mode: "users", users: [{ id: "sam", access: "write" }, { id: "kim", access: "read" }] } }, open: { profileId: "alex", sharing: { mode: "everyone", access: "read", users: [] } } } });
  assert.equal(access.sessionWritable("sam", "solo"), true);
  assert.equal(access.sessionVisible("kim", "solo"), true);
  assert.equal(access.sessionWritable("kim", "solo"), false);
  assert.equal(access.sessionVisible("sam", "open"), true);
  assert.equal(access.sessionWritable("sam", "open"), false);
});

test("a member without full access never drives an agent running on the host", () => {
  const atlas = { profileId: "alex", sharing: { mode: "users", users: [{ id: "sam", access: "write" }, { id: "kim", access: "write" }] } };
  const orbit = { profileId: "kim", sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } };
  const sessions = {
    shell: { profileId: "alex", projectId: "atlas", assistant: "shell", permissionMode: "supervised" },
    auto: { profileId: "alex", projectId: "atlas", permissionMode: "auto" },
    edits: { profileId: "alex", projectId: "atlas", permissionMode: "accept-edits" },
    legacy: { projectId: "atlas", permissionMode: "supervised" },
    member: { profileId: "kim", projectId: "orbit", permissionMode: "auto" },
  };
  const { access } = setup({ fullAccess: ["alex", "kim"], projects: { atlas, orbit }, sessions });
  for (const id of ["shell", "auto", "edits", "legacy"]) {
    assert.equal(access.sessionWritable("sam", id), false, `${id}: refused`);
    assert.equal(access.sessionVisible("sam", id), true, `${id}: still visible`);
  }
  assert.equal(access.sessionWritable("kim", "shell"), true, "the full-access right allows it");
  assert.equal(access.sessionWritable("alex", "auto"), true);
  assert.equal(access.sessionWritable("sam", "member"), true, "a sandboxed member agent stays drivable by writers");
  const { access: noBwrap } = setup({ projects: { orbit }, sessions, sandboxed: [] });
  assert.equal(noBwrap.sessionWritable("sam", "member"), false, "without bwrap a member agent runs on the host too");
});

test("a project agent can be shared directly without sharing the project, and paused/resumed", () => {
  const { access } = setup({
    sandboxed: ["alex", "sam"],
    projects: { secret: { profileId: "alex", sharing: { mode: "private", users: [] } } },
    sessions: {
      active: { profileId: "alex", projectId: "secret", sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } },
      paused: { profileId: "alex", projectId: "secret", sharing: { mode: "users", users: [{ id: "sam", access: "write" }], paused: true } },
    },
  });
  assert.equal(access.projectVisible("sam", "secret"), false, "project stays private");
  assert.equal(access.sessionVisible("sam", "active"), true, "directly shared agent is visible");
  assert.equal(access.sessionWritable("sam", "active"), true, "directly shared agent is writable");
  assert.equal(access.sessionVisible("sam", "paused"), false, "paused share hides the agent immediately");
  assert.equal(access.sessionWritable("sam", "paused"), false, "paused share blocks writing");
  assert.equal(access.sessionVisible("alex", "paused"), true, "owner still sees paused agent");
});

test("an agent Noyau gave the screen to is its owner's alone until it is taken back", () => {
  const project = { atlas: { profileId: "alex", sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } } };
  const agent = { profileId: "alex", projectId: "atlas" };
  const { access } = setup({
    projects: project, fullAccess: ["alex", "sam"],
    sessions: { given: { ...agent, screenControl: true, screenControlRun: "acs-1" }, unowned: { projectId: "atlas", screenControl: true, screenControlRun: "r1" }, back: agent, own: { ...agent, screenControl: true } },
  });
  assert.equal(access.sessionWritable("sam", "given"), false);
  assert.equal(access.sessionWritable("sam", "unowned"), false, "an agent with no owner recorded is the computer owner's");
  assert.equal(access.sessionWritable("alex", "given"), true);
  assert.equal(access.sessionVisible("sam", "given"), true);
  assert.equal(access.sessionWritable("sam", "back"), true);
  assert.equal(access.sessionWritable("sam", "own"), true, "a permission the owner set themself is their own choice");
});
