// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { UnsentDrafts } from "./unsent-drafts.js";

test("each device's list replaces its own, survives a restart and expires", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-unsent-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "unsent-drafts.json");
  let now = 1_000;
  const drafts = await new UnsentDrafts({ file, now: () => now }).load();
  await drafts.report("alex", "device-laptop", ["noyau-agent-a", "not an id!"]);
  await drafts.report("sam", "device-phone", ["noyau-agent-b"]);
  assert.deepEqual([drafts.has(["noyau-agent-a"]), drafts.has(["old", "noyau-agent-b"]), drafts.has(["noyau-agent-c"])], [true, true, false]);
  await drafts.report("alex", "device-laptop", []);
  const reread = await new UnsentDrafts({ file, now: () => now }).load();
  assert.deepEqual([reread.has(["noyau-agent-a"]), reread.has(["noyau-agent-b"])], [false, true]);
  now += 61 * 24 * 60 * 60_000;
  assert.equal(reread.has(["noyau-agent-b"]), false);
  await assert.rejects(drafts.report("alex", "../x", []), (error) => error.statusCode === 400);
  await assert.rejects(drafts.report("alex", "device-laptop", "a"), (error) => error.statusCode === 400);
});

test("a list that cannot be read is an error, never an empty answer", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-unsent-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "unsent-drafts.json");
  await fs.mkdir(file);
  const drafts = new UnsentDrafts({ file });
  await assert.rejects(drafts.load());
  assert.throws(() => drafts.has(["noyau-agent-a"]), /could not be read/);
});
