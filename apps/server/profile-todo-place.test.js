// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ProfileService } from "./profile-service.js";
import { SessionStore } from "./session-store.js";
import { TodoService } from "./todo-service.js";

const NAS = "/run/user/1000/gvfs/smb-share:server=nas.local,share=vault/TO DO.md";

async function service(t, profiles, files = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-todo-place-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dataDir, name)), { recursive: true });
    await fs.writeFile(path.join(dataDir, name), text);
  }
  const store = new SessionStore(path.join(dataDir, "profiles.json"));
  await store.setMany(Object.entries(profiles));
  const profileService = new ProfileService({ store, dataDir, primaryTodoFile: path.join(dataDir, "TO DO.md") });
  await profileService.initialize();
  return { dataDir, store, profileService };
}

test("a member's list left at the old data folder is shown again, the chosen NAS place is kept", async (t) => {
  const { dataDir, store, profileService } = await service(t, {
    ada: { name: "Ada", primary: true, todoFile: NAS },
    sam: { name: "Sam", todoFile: "/nowhere/noyau/.data/profiles/sam/TO DO.md" },
  }, { "profiles/sam/TO DO.md": "## Inbox\n\n- [ ] Bread\n" });
  assert.equal(store.get("sam").todoFile, null);
  assert.equal(profileService.get("sam").todoFile, path.join(dataDir, "profiles", "sam", "TO DO.md"));
  assert.equal(profileService.getPublic("sam").todoFile, profileService.get("sam").todoFile);
  assert.equal(profileService.get("ada").todoFile, NAS);
  const list = await new TodoService({ file: profileService.get("sam").todoFile }).readDocument();
  assert.equal(list.tasks.length, 1);
  const before = JSON.stringify(store.all());
  await profileService.initialize();
  assert.equal(JSON.stringify(store.all()), before, "a second start changes nothing");
});

test("an old default place is left alone while the new file is missing, and says it cannot be reached", async (t) => {
  const { profileService } = await service(t, { sam: { name: "Sam", primary: true, todoFile: "/nowhere/.data/TO DO.md" } });
  assert.equal(profileService.get("sam").todoFile, "/nowhere/.data/TO DO.md");
  await assert.rejects(new TodoService({ file: profileService.get("sam").todoFile }).readDocument(), { publicCode: "todo-unreachable", statusCode: 409 });
});

test("default places are never saved as absolute paths", async (t) => {
  const { dataDir, store, profileService } = await service(t, {});
  const kim = await profileService.create({ name: "Kim" });
  assert.equal(store.get("admin").todoFile, null);
  assert.equal(store.get(kim.id).todoFile, null);
  assert.equal(kim.todoFile, path.join(dataDir, "profiles", kim.id, "TO DO.md"));
  await profileService.update("admin", { todoFile: NAS });
  assert.equal(store.get("admin").todoFile, NAS);
  await profileService.update("admin", { todoFile: "" });
  assert.equal(store.get("admin").todoFile, null);
  assert.equal(profileService.get("admin").todoFile, path.join(dataDir, "TO DO.md"));
});
