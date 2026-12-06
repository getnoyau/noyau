// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createDirectoryAllowed } from "./directory-access.js";
import { scratchOwner } from "./thread-organization.js";

test("a member's own scratch space stays open when the data folder sits inside the admin's repository", async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "dir-access-")));
  const repo = path.join(root, "projects", "noyau");
  const dataDir = path.join(repo, ".data");
  const own = path.join(dataDir, "scratch", scratchOwner("anna"), "noyau");
  const other = path.join(dataDir, "scratch", scratchOwner("ben"), "noyau");
  await Promise.all([own, other, path.join(repo, "src")].map((dir) => fs.mkdir(dir, { recursive: true })));
  const allowed = createDirectoryAllowed({
    isAdmin: () => false,
    allProjects: () => ({ core: { root: repo } }),
    projectRootOf: (project) => project.root,
    projectWritable: () => false,
    allSessions: () => ({}),
    dataDir,
    scratchOwner,
    workspaceRoot: path.join(root, "projects"),
  });
  assert.equal(allowed("anna", own), true);
  assert.equal(allowed("anna", other), false);
  assert.equal(allowed("anna", path.join(repo, "src")), false);
  assert.equal(allowed("anna", repo), false);
  await fs.rm(root, { recursive: true, force: true });
});
