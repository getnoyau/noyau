// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { sharesFor } from "./shared-with-me.js";

const shares = [
  { kind: "files-folder", key: "files:project-atlas-abc123/Plans", ownerId: "alex", projectId: "project-atlas-abc123", label: "Atlas / Plans", mode: "users", users: [{ id: "sam", access: "read" }] },
  { kind: "files-folder", key: "files:project-orbit-def456/Maquettes", ownerId: "alex", projectId: "project-orbit-def456", label: "Orbit / Maquettes", mode: "everyone", users: [{ id: "*", access: "read" }] },
  { kind: "project", key: "project-atlas-abc123", ownerId: "alex", projectId: "project-atlas-abc123", label: "Atlas", mode: "users", users: [{ id: "sam", access: "write" }] },
  { kind: "todo-folder", key: "todo:sam/f1", ownerId: "sam", projectId: null, label: "Courses", mode: "users", users: [{ id: "alex", access: "write" }] },
  { kind: "todo-folder", key: "todo:lou/f2", ownerId: "lou", projectId: null, label: "Voyage", mode: "users", users: [{ id: "sam", access: "read" }] },
];
const names = { alex: "Alex", sam: "Sam", lou: "Lou" };
const options = { isActive: (id) => id !== "lou", nameOf: (id) => names[id] || id };

test("shared with me: own grant or everyone, owner name, no disabled owner, no folder of a project already received", () => {
  const { withMe, byMe } = sharesFor(shares, "sam", options);
  assert.deepEqual(withMe.map((share) => [share.kind, share.label, share.access, share.ownerName]), [["files-folder", "Orbit / Maquettes", "read", "Alex"], ["project", "Atlas", "write", "Alex"]]);
  assert.deepEqual(byMe.map((share) => [share.kind, share.folder, share.users.map((user) => user.name).join()]), [["todo-folder", "f1", "Alex"]]);
});

test("shared by me lists every person, everyone as a null name; a disabled viewer gets nothing", () => {
  const { withMe, byMe } = sharesFor(shares, "alex", options);
  assert.deepEqual(withMe.map((share) => share.key), ["todo:sam/f1"]);
  assert.deepEqual(byMe.map((share) => [share.folder, share.users.map((user) => user.name)]), [["Plans", ["Sam"]], ["Maquettes", [null]], [null, ["Sam"]]]);
  assert.deepEqual(sharesFor(shares, "lou", options), { withMe: [], byMe: [] });
});

test("someone who left an everyone share no longer receives it", () => {
  const list = [{ kind: "todo-folder", key: "todo:alex/f1", ownerId: "alex", projectId: null, label: "Voyage", mode: "everyone", users: [{ id: "*", access: "read" }], excluded: ["sam"] }];
  assert.deepEqual(sharesFor(list, "sam", options).withMe, []);
  assert.equal(sharesFor(list, "lou", { nameOf: (id) => id }).withMe.length, 1);
});
