// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { captureRepository } from "./capture.js";

test("one repository captured by several copies at once: each gets all of it", async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-capture-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const app = path.join(root, "app");
  await fs.mkdir(app);
  const git = (...args) => execFileSync("git", ["-C", app, "-c", "user.name=Dev", "-c", "user.email=dev@example.net", ...args], { encoding: "utf8" });
  await fs.writeFile(path.join(app, "main.js"), "one\n");
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "one");
  for (let i = 0; i < 40; i += 1) await fs.writeFile(path.join(app, `new-${i}.js`), `${i}\n`);
  const results = await Promise.all([1, 2, 3, 4].map((i) => captureRepository(app, path.join(root, `${i}.bundle`))));
  for (const [index, result] of results.entries()) {
    assert.ok(result.meta.worktrees[0].wip, "the uncommitted files");
    git("bundle", "verify", path.join(root, `${index + 1}.bundle`));
  }
  assert.equal(git("for-each-ref", "refs/noyau"), "");
});
