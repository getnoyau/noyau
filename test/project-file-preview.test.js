// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { attachFileDeliveries, mergeFiles } from "../apps/web/src/project-file-utils.js";

test("attachFileDeliveries links each deposit to the reply that follows it", () => {
  const messages = [{ direction: "in", at: 100, stableId: "a" }, { direction: "out", at: 200, stableId: "b" }, { direction: "out", at: 400, stableId: "c" }];
  const deliveries = [{ projectId: "p", name: "old.pdf", at: 50 }, { projectId: "p", name: "mid.pdf", at: 300 }, { projectId: "p", name: "late.pdf", at: 500 }];
  const live = { projectId: "p", name: "mid.pdf", size: 9 };
  const attached = attachFileDeliveries(messages, deliveries, [live]);
  // late.pdf waits for the reply that follows: attaching it to an older reply showed it in the wrong place.
  assert.deepEqual([...attached.keys()], ["c"]);
  assert.deepEqual(attached.get("c").map((file) => file.name), ["mid.pdf"]);
  assert.equal(attached.get("c")[0], live);
  assert.deepEqual(mergeFiles([{ name: "mid.pdf" }], attached.get("c")).map((file) => file.name), ["mid.pdf"]);
});
