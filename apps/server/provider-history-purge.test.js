// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { purgeProviderHistories } from "./provider-history-purge.js";

test("purge stays inside the history folders", async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-purge-links-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const project = path.join(home, ".claude", "projects", "a");
  const kept = path.join(home, "work", "data.jsonl");
  await fs.mkdir(project, { recursive: true });
  await fs.mkdir(path.dirname(kept));
  await fs.writeFile(kept, "keep me");
  await fs.symlink(path.dirname(kept), path.join(project, "linked"));
  await fs.symlink(kept, path.join(home, ".claude", "history.jsonl"));
  await purgeProviderHistories({ home });
  assert.equal(await fs.readFile(kept, "utf8"), "keep me");
});
