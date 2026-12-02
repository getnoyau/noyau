// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { fileFolderAccess, scopedFilesListing } from "./files-access.js";

const listing = {
  folders: ["Maquettes", "Contrats"],
  files: [{ name: "logo.png", folder: "Maquettes" }, { name: "bail.pdf", folder: "Contrats" }, { name: "notes.md", folder: null }],
};
const shares = { Maquettes: { mode: "users", users: [{ id: "sam", access: "read" }] } };
const ctx = (viewerId, projectLevel = null) => ({ ownerId: "alex", viewerId, projectLevel, sharingOf: (folder) => shares[folder] || null });

test("project access reaches every folder and the root", () => {
  assert.equal(fileFolderAccess(ctx("kim", "write"), "Contrats"), "write");
  assert.equal(fileFolderAccess(ctx("kim", "write"), null), "write");
  const view = scopedFilesListing(listing, ctx("alex", "owner"));
  assert.equal(view.files.length, 3);
  assert.deepEqual(view.folderSharing, { Maquettes: shares.Maquettes }, "only the owner sees folder sharing");
  assert.equal(scopedFilesListing(listing, ctx("kim", "write")).folderSharing, undefined);
});

test("a shared folder alone shows only its files, at its level", () => {
  assert.equal(fileFolderAccess(ctx("sam"), "Maquettes"), "read");
  assert.equal(fileFolderAccess(ctx("sam"), "Contrats"), null);
  assert.equal(fileFolderAccess(ctx("sam"), null), null, "the project root stays hidden");
  const view = scopedFilesListing(listing, ctx("sam"));
  assert.deepEqual(view.files.map((file) => file.name), ["logo.png"]);
  assert.deepEqual(view.folders, ["Maquettes"]);
  assert.deepEqual(view.folderAccess, { Maquettes: "read" });
  assert.equal(view.folderSharing, undefined);
});

test("no project and no folder: nothing at all", () => {
  assert.equal(scopedFilesListing(listing, ctx("kim")), null);
});
