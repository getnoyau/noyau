// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { accessError, folderAccessLevel, todoAccessLevel, visibleForeignFolders } from "./todo-access.js";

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

test("project folders follow the project; a project owner's grant is write, not owner", () => {
  const projects = { atlas: "write" };
  assert.equal(folderAccessLevel("f-atlas-dev", ctx("sam", { projects })), "write");
  assert.equal(todoAccessLevel({ id: "t", folderId: "f-atlas-dev" }, ctx("sam", { projects: { atlas: "read" } })), "read");
  assert.equal(todoAccessLevel({ id: "t", folderId: "f-atlas-dev", shared: false }, ctx("sam", { projects })), "write", "shared:false is the default, not a private flag");
});

test("tasks shared with everyone or assigned reach their people, and only them", () => {
  assert.equal(todoAccessLevel({ id: "t", folderId: "f-perso", assignee: "sam" }, ctx("sam")), "write");
  assert.equal(todoAccessLevel({ id: "t", folderId: "f-perso", assignee: "sam" }, ctx("kim")), null);
  assert.equal(todoAccessLevel({ id: "t", folderId: "root", shared: true }, ctx("kim")), "write");
  assert.equal(todoAccessLevel({ id: "t", folderId: "root", assignee: "all" }, ctx("kim")), "write");
});

test("visible foreign folders are re-rooted when their parent stays hidden", () => {
  const shares = { "alex/f-maison-jardin": { mode: "users", users: [{ id: "sam", access: "write" }] } };
  const visible = visibleForeignFolders(ctx("sam", { shares }));
  assert.deepEqual(visible.map((folder) => [folder.id, folder.parentId, folder.access]), [["f-maison-jardin", null, "write"]]);
});

test("accessError maps missing to 404 and read-only to 403", () => {
  assert.equal(accessError(null).statusCode, 404);
  assert.equal(accessError("read").statusCode, 403);
  assert.equal(accessError("read", "read"), null);
  assert.equal(accessError("write"), null);
});

test("a project tag counts only when the list's owner may write to that project", () => {
  // alex only reads (or never had) atlas: tagging his own tasks and folders with it must not push them onto atlas's board.
  const tagged = { ...ctx("sam", { projects: { atlas: "owner" } }), ownerWrites: () => false };
  assert.equal(folderAccessLevel("f-atlas", tagged), null);
  assert.equal(todoAccessLevel({ id: "t", folderId: "root", projectId: "atlas" }, tagged), null);
  assert.deepEqual(visibleForeignFolders(tagged), []);
  const writer = { ...ctx("sam", { projects: { atlas: "owner" } }), ownerWrites: (id) => id === "atlas" };
  assert.equal(todoAccessLevel({ id: "t", folderId: "root", projectId: "atlas" }, writer), "write");
});
