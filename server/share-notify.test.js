// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { newGrants, sharingAsShare, shareNotice } from "./share-notify.js";

const activeIds = ["alex", "sam", "kim", "lou"];
const todo = (users, extra = {}) => ({ kind: "todo-folder", key: "todo:alex/f1", ownerId: "alex", projectId: null, label: "Voyage", users, ...extra });

test("only people who newly gain access are announced, owner and inactive accounts never", () => {
  assert.deepEqual(newGrants([], [todo([{ id: "sam", access: "read" }])], { activeIds }).map((grant) => [grant.userId, grant.access]), [["sam", "read"]]);
  assert.deepEqual(newGrants([todo([{ id: "sam", access: "read" }])], [todo([{ id: "sam", access: "write" }, { id: "kim", access: "read" }])], { activeIds }).map((grant) => grant.userId), ["kim"]);
  assert.deepEqual(newGrants([], [todo([{ id: "*", access: "read" }], { excluded: ["kim"] })], { activeIds: ["alex", "sam", "kim"] }).map((grant) => grant.userId), ["sam"]);
  assert.deepEqual(newGrants([todo([{ id: "sam", access: "read" }])], [], { activeIds }), []);
});

test("a Files folder is not announced to someone who already has the whole project", () => {
  const project = { kind: "project", key: "project-atlas-abc123", ownerId: "alex", projectId: "project-atlas-abc123", label: "Atlas", users: [{ id: "sam", access: "write" }] };
  const folder = { kind: "files-folder", key: "files:project-atlas-abc123/Plans", ownerId: "alex", projectId: "project-atlas-abc123", label: "Atlas / Plans", users: [{ id: "sam", access: "read" }, { id: "kim", access: "read" }] };
  assert.deepEqual(newGrants([project], [project, folder], { activeIds }).map((grant) => grant.userId), ["kim"]);
});

test("notice: owner name, label, kind and rights, link to the share", () => {
  const [grant] = newGrants([], [todo([{ id: "sam", access: "write" }])], { activeIds });
  const notice = shareNotice(grant, "Alex", 1);
  assert.equal(notice.title, "Alex a partagé « Voyage » avec vous");
  assert.equal(notice.body, "Liste Todo · modification");
  assert.equal(notice.url, "/?view=shared&share=todo%3Aalex%2Ff1");
  const [note] = newGrants([{ kind: "note", key: "n1", ...sharingAsShare(null, "alex") }], [{ kind: "note", key: "n1", label: "Idées", ...sharingAsShare({ mode: "everyone", access: "read" }, "alex") }], { activeIds: ["alex", "sam"] });
  assert.equal(shareNotice(note, "Alex").url, "/?view=notes&note=n1");
});
