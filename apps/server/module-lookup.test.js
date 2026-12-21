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

test("module lookup: a repeated manifest id picks the caller's project, else refuses and lists the ids", () => {
  const twins = [
    { id: "project-a--videos", name: "Videos", projectId: "project-a" },
    { id: "project-b--videos", name: "Videos", projectId: "project-b" },
  ];
  assert.equal(findModule(twins, "videos", { projectId: "project-b" }).id, "project-b--videos");
  assert.equal(findModule(twins, "project-a--videos").id, "project-a--videos");
  assert.throws(() => findModule(twins, "videos"), /Several modules match 'videos': use the full id \(project-a--videos, project-b--videos\)/);
  assert.throws(() => findModule(twins, "videos", { projectId: "project-c" }), /Several modules match/);
  const dirs = [{ ...twins[0], workingDirectory: "/work/a" }, { ...twins[1], workingDirectory: "/work/b" }];
  assert.equal(findModule(dirs, "Videos", { cwd: "/work/b/scripts" }).id, "project-b--videos");
});
