// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { ProfileService } from "./profile-service.js";
import { createReminderTarget } from "./reminder-target.js";

class MemoryStore {
  constructor(data = {}) { this.data = data; }
  all() { return this.data; }
  get(id) { return this.data[id] || null; }
  async set(id, value) { this.data[id] = value; }
  async setMany(entries) { for (const [id, value] of entries) this.data[id] = value; }
  async remove(id) { delete this.data[id]; }
}

test("a task reminder resolves to the task's title, project and page", async () => {
  const profileService = new ProfileService({ store: new MemoryStore(), dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await profileService.initialize();
  const tasks = [{ id: "t1", text: "Call Paul", status: "todo", projectId: "p1" }, { id: "t2", text: "Old", status: "done", projectId: null }];
  // Like the real task view, which opens the profile's own task file by its id.
  const todosView = async (profile) => {
    if (!profile?.id) throw new Error("Profile not found.");
    return { todos: tasks };
  };
  const target = createReminderTarget({
    notes: { notes: new Map(), notebooks: new Map() },
    profileService,
    todosView,
    projects: new Map([["p1", { name: "Harbor" }]]),
    projectVisible: () => true,
  });
  assert.deepEqual(await target("admin", { kind: "todo", id: "t1" }), { title: "Call Paul", detail: "Harbor", url: "/?view=todos&todo=t1" });
  assert.equal(await target("admin", { kind: "todo", id: "t2" }), null);
  assert.equal(await target("admin", { kind: "todo", id: "missing" }), null);
  assert.equal(await target("ghost", { kind: "todo", id: "t1" }), null);
});
