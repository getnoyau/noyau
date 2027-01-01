// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeShare, safeShareName } from "./share-intake.js";

test("normalizeShare rejects invalid ids and empty shares", () => {
  assert.equal(normalizeShare({ id: "a/b", text: "x" }), null);
  assert.equal(normalizeShare({ id: "ok" }), null);
  assert.equal(normalizeShare(null), null);
  assert.equal(normalizeShare({ id: "ok", files: [{ id: "bad id" }] }), null);
});

test("safeShareName strips paths and control characters", () => {
  assert.equal(safeShareName("../../etc/passwd"), "passwd");
  assert.equal(safeShareName("a\u0000b<c>.pdf"), "abc.pdf");
  assert.equal(safeShareName(".hidden"), "hidden");
  assert.equal(safeShareName("", "image/png", 2), "image-3.png");
  const long = safeShareName(`${"x".repeat(200)}.jpeg`);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith(".jpeg"));
});
