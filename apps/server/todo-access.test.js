// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { folderAccessLevel, todoAccessLevel } from "./todo-access.js";

const folders = [
  { id: "root", name: "Racine", parentId: null, projectId: null },
  { id: "f-atlas", name: "Atlas", parentId: null, projectId: "atlas" },
  { id: "f-atlas-dev", name: "Dev", parentId: "f-atlas", projectId: null },
  { id: "f-maison", name: "Maison", parentId: null, projectId: null },
  { id: "f-maison-jardin", name: "Jardin", parentId: "f-maison", projectId: null },
  { id: "f-perso", name: "Perso", parentId: null, projectId: null },
];

function ctx(viewerId, { projects = {}, shares = {} } = {}) {
  return {
    ownerId: "alex",
    viewerId,
    folders,
    projectLevel: (id) => projects[id] || null,
    folderSharing: (ownerId, folderId) => shares[`${ownerId}/${folderId}`] || null,
  };
}

test("the owner reaches everything, a stranger nothing", () => {
  assert.equal(folderAccessLevel("f-perso", ctx("alex")), "owner");
  assert.equal(todoAccessLevel({ id: "t", folderId: "f-perso" }, ctx("alex")), "owner");
  assert.equal(folderAccessLevel("f-perso", ctx("sam")), null);
  assert.equal(todoAccessLevel({ id: "t", folderId: "f-perso" }, ctx("sam")), null);
  assert.equal(todoAccessLevel({ id: "t", folderId: "root" }, ctx("sam")), null);
});

test("a shared folder carries its sub-folders and tasks, with its access level", () => {
  const shares = { "alex/f-maison": { mode: "users", users: [{ id: "sam", access: "read" }] } };
  assert.equal(folderAccessLevel("f-maison-jardin", ctx("sam", { shares })), "read");
  assert.equal(todoAccessLevel({ id: "t", folderId: "f-maison-jardin" }, ctx("sam", { shares })), "read");
  assert.equal(folderAccessLevel("f-maison", ctx("kim", { shares })), null);
  assert.equal(todoAccessLevel({ id: "t", folderId: "f-perso" }, ctx("sam", { shares })), null);
});

test("tasks shared with everyone or assigned reach their people, and only them", () => {
  assert.equal(todoAccessLevel({ id: "t", folderId: "f-perso", assignee: "sam" }, ctx("sam")), "write");
  assert.equal(todoAccessLevel({ id: "t", folderId: "f-perso", assignee: "sam" }, ctx("kim")), null);
  assert.equal(todoAccessLevel({ id: "t", folderId: "root", shared: true }, ctx("kim")), "write");
  assert.equal(todoAccessLevel({ id: "t", folderId: "root", assignee: "all" }, ctx("kim")), "write");
});
