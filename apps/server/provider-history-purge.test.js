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
  const io = { readdir: async () => [{ name: "private.jsonl", isDirectory: () => false }], rm: async () => { throw denied; } };
  await assert.rejects(purgeProviderHistories({ home: "/home/test", io }), { code: "EACCES" });
});

test("clearing a transcript ignores only missing files and propagates permission failures", async () => {
  assert.equal(await truncateHistory("/missing/file.jsonl", ["/missing"]), "missing");
  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  await assert.rejects(truncateHistory("/denied", ["/"], { truncate: async () => { throw denied; } }), { code: "EACCES" });
});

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
