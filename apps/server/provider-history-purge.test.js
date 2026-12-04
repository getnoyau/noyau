// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { purgeProviderHistories, truncateHistory } from "./provider-history-purge.js";

test("purge removes provider histories and ignores absent providers", async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-purge-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const project = path.join(home, ".claude", "projects", "a");
  await fs.mkdir(project, { recursive: true });
  await fs.writeFile(path.join(project, "one.jsonl"), "private");
  await fs.writeFile(path.join(home, ".claude", "history.jsonl"), "private");
  await fs.writeFile(path.join(project, "two.jsonl.gz"), "archive");
  assert.equal(await purgeProviderHistories({ home }), 2);
  await assert.rejects(fs.stat(path.join(project, "two.jsonl.gz")), { code: "ENOENT" });
  await assert.rejects(fs.stat(path.join(project, "one.jsonl")), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(home, ".claude", "history.jsonl"), "utf8"), "");
});

test("purge reports read and delete failures rather than claiming success", async () => {
  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  await assert.rejects(purgeProviderHistories({ home: "/home/test", io: { readdir: async () => { throw denied; } } }), { code: "EACCES" });
  const io = { readdir: async () => ["private.jsonl"], rm: async () => { throw denied; } };
  await assert.rejects(purgeProviderHistories({ home: "/home/test", io }), { code: "EACCES" });
});

test("clearing a transcript ignores only missing files and propagates permission failures", async () => {
  const missing = Object.assign(new Error("missing"), { code: "ENOENT" });
  await assert.doesNotReject(truncateHistory("/missing", { io: { truncate: async () => { throw missing; } } }));
  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  await assert.rejects(truncateHistory("/denied", { io: { truncate: async () => { throw denied; } } }), { code: "EACCES" });
});
