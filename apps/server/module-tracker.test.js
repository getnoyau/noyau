// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ModuleTrackerStore, trackerConfig } from "./module-tracker.js";

const gallery = trackerConfig({
  view: "gallery", titleField: "title",
  fields: [
    { id: "title", label: "Title", type: "text", required: true },
    { id: "status", label: "Status", type: "select", options: ["Ready", "Published"] },
    { id: "description", label: "Description", type: "longtext" },
    { id: "cover", label: "Cover", type: "image" },
    { id: "video", label: "Video", type: "video" },
  ],
});

test("tracker merge: manual fields win over agent upserts, release gives them back", async () => {
  const store = new ModuleTrackerStore(await fs.mkdtemp(path.join(os.tmpdir(), "tracker-")));
  const { item, created } = await store.upsert("m", gallery, "welcome", { title: "Welcome", description: "agent text" });
  assert.equal(created, true);
  await store.edit("m", gallery, item.id, { title: "My title" });
  const again = (await store.upsert("m", gallery, "welcome", { title: "Agent title", description: "newer agent text", status: "Published" })).item;
  assert.deepEqual([again.title, again.description, again.status, again.id], ["My title", "newer agent text", "Published", item.id]);
  assert.deepEqual(again.manual, ["title"]);
  await store.edit("m", gallery, item.id, { _release: ["title"] });
  assert.equal((await store.upsert("m", gallery, "welcome", { title: "Agent title" })).item.title, "Agent title");
  assert.equal((await store.list("m")).length, 1);
  await assert.rejects(store.upsert("m", gallery, "../x", {}), { publicCode: "tracker-key-invalid" });
});
