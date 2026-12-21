// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { findModule } from "./module-lookup.js";

const modules = [
  { id: "project-a--video-board", name: "Vidéo" },
  { id: "project-b--videos", name: "Vidéos & scripts" },
  { id: "plain", name: "Plain" },
];

test("module lookup: full id, manifest id and name all find the module", () => {
  assert.equal(findModule(modules, "project-a--video-board").name, "Vidéo");
  assert.equal(findModule(modules, "video-board").id, "project-a--video-board");
  assert.equal(findModule(modules, "vidéo").id, "project-a--video-board");
  assert.equal(findModule(modules, "plain").id, "plain");
  assert.equal(findModule(modules, "board"), null);
  assert.equal(findModule(modules, ""), null);
});
