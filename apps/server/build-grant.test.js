// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createProjectFileGrant, verifyProjectFileGrant } from "./build-grant.js";

test("project file grant signs, verifies and expires", () => {
  const secret = Buffer.alloc(32, 7);
  const now = 1_000_000;
  const token = createProjectFileGrant(secret, {
    projectId: "project-123",
    filename: "test.png",
    profileId: "alex",
    expiresAt: now + 5000,
  });
  const verified = verifyProjectFileGrant(secret, token, now);
  assert.equal(verified?.projectId, "project-123");
  assert.equal(verified?.filename, "test.png");
  assert.equal(verified?.profileId, "alex");

  // Rejects after expiry
  assert.equal(verifyProjectFileGrant(secret, token, now + 6000), null);
  // Rejects tampering
  assert.equal(verifyProjectFileGrant(secret, `${token}x`, now), null);
});
