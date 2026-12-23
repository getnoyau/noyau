// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { commitLanded } from "./commit-landed.js";

const run = promisify(execFile);

test("a commit counts as merged when it is on the default branch, under its own SHA or replayed under another", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-landed-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const must = async (...args) => (await run("git", ["-C", dir, "-c", "user.name=Dev", "-c", "user.email=dev@example.com", "-c", "core.hooksPath=/dev/null", ...args])).stdout.trim();
  const git = (args) => must(...args).catch(() => null);
  const commit = async (file, message) => {
    await fs.writeFile(path.join(dir, file), message);
    await must("add", file);
    await must("commit", "-q", "-m", message);
    return must("rev-parse", "HEAD");
  };
  const publish = () => must("update-ref", "refs/remotes/origin/main", "main");
  await must("init", "-q", "-b", "main");
  const first = await commit("a", "feat: a");
  await must("checkout", "-q", "-b", "work");
  const work = await commit("b", "feat: b");
  await must("checkout", "-q", "main");
  await commit("c", "feat: c");
  await publish();

  assert.equal(await commitLanded(git, first), true);
  assert.equal(await commitLanded(git, work), false, "still on its branch");
  assert.equal(await commitLanded(git, "deadbeef"), false, "unknown here: not merged");

  await must("cherry-pick", work);
  assert.equal(await commitLanded(git, work), false, "on the local main only");
  await publish();
  assert.notEqual(await must("rev-parse", "main"), work);
  assert.equal(await commitLanded(git, work), true, "replayed under another SHA");
  assert.equal(await commitLanded(git, work.slice(0, 8)), true, "short SHA");

  await must("checkout", "-q", "work");
  await fs.writeFile(path.join(dir, "b"), "feat: b, fixed");
  await must("commit", "-q", "-a", "--amend", "--no-edit");
  assert.equal(await commitLanded(git, "work"), false, "amended after its first version was merged: the fix is not on main");

  await fs.writeFile(path.join(dir, "image"), Buffer.from([0, 1, 2]));
  await must("add", "image");
  await must("commit", "-q", "-m", "feat: image");
  await must("checkout", "-q", "main");
  await must("cherry-pick", "work");
  await publish();
  assert.equal(await commitLanded(git, "work"), true, "a binary file, replayed");
  await must("checkout", "-q", "work");
  await fs.writeFile(path.join(dir, "image"), Buffer.from([0, 1, 3]));
  await must("commit", "-q", "-a", "--amend", "--no-edit");
  assert.equal(await commitLanded(git, "work"), false, "a binary file, amended");

  await fs.writeFile(path.join(dir, "d"), "d");
  await must("add", "d");
  await must("commit", "-q", "-m", "feat: b", "--date", "2020-01-01T00:00:00Z");
  assert.equal(await commitLanded(git, "work"), false, "the same subject alone is not enough");
});

test("a commit replayed where the lines around it moved is still the same commit", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-landed-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const must = async (...args) => (await run("git", ["-C", dir, "-c", "user.name=Dev", "-c", "user.email=dev@example.com", "-c", "core.hooksPath=/dev/null", ...args])).stdout.trim();
  const save = async (lines, message) => {
    await fs.writeFile(path.join(dir, "list"), `${lines.join("\n")}\n`);
    await must("add", "list");
    await must("commit", "-q", "-m", message);
  };
  await must("init", "-q", "-b", "main");
  await save(["one", "two", "three", "four", "five", "six"], "feat: list");
  await must("checkout", "-q", "-b", "work");
  await save(["one", "two", "three", "four", "five", "SIX"], "feat: six");
  await must("checkout", "-q", "main");
  await save(["zero", "one", "two", "THREE", "four", "five", "six"], "feat: three");
  await must("cherry-pick", "work");
  await must("update-ref", "refs/remotes/origin/main", "main");
  assert.match(await must("cherry", "main", "work"), /^\+/, "git cherry does not see it");
  assert.equal(await commitLanded((args) => must(...args).catch(() => null), "work"), true);
});
