// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { sharesFor } from "./shared-with-me.js";

const names = { alex: "Alex", sam: "Sam", lou: "Lou" };
const options = { isActive: (id) => id !== "lou", nameOf: (id) => names[id] || id };

test("someone who left an everyone share no longer receives it", () => {
  const list = [{ kind: "todo-folder", key: "todo:alex/f1", ownerId: "alex", projectId: null, label: "Voyage", mode: "everyone", users: [{ id: "*", access: "read" }], excluded: ["sam"] }];
  assert.deepEqual(sharesFor(list, "sam", options).withMe, []);
  assert.equal(sharesFor(list, "lou", { nameOf: (id) => id }).withMe.length, 1);
});
