// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentsMdRefresher, staleInstructionFiles } from "./agents-md-refresh.js";

async function repo(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agents-md-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, ".git"));
  await fs.mkdir(path.join(dir, "sub"));
  return dir;
}

test("fichier trop gros ou trop vieux signalé, fichier récent et court ignoré", async (t) => {
  const dir = await repo(t);
  await fs.writeFile(path.join(dir, "AGENTS.md"), "x".repeat(9000));
  await fs.writeFile(path.join(dir, "CLAUDE.md"), "court");
  let stale = await staleInstructionFiles(dir);
  assert.deepEqual(stale.map((item) => path.basename(item.file)), ["AGENTS.md"]);
  const old = new Date(Date.now() - 40 * 86_400_000);
  await fs.utimes(path.join(dir, "CLAUDE.md"), old, old);
  stale = await staleInstructionFiles(dir);
  assert.match(stale.find((item) => item.file.endsWith("CLAUDE.md")).reasons[0], /40 jours/);
});

test("un seul message par dépôt, pas de relance avant 14 jours", async (t) => {
  const dir = await repo(t);
  await fs.writeFile(path.join(dir, "AGENTS.md"), "x".repeat(9000));
  let saved = {}; const sent = [];
  const refresher = new AgentsMdRefresher({
    list: async () => [{ id: "a", assistant: "codex", cwd: path.join(dir, "sub") }, { id: "b", assistant: "claude", cwd: dir }, { id: "c", assistant: "shell", cwd: dir }],
    send: async (session, message) => sent.push({ id: session.id, message }),
    state: { get: () => saved, set: async (value) => { saved = value; } },
  });
  assert.equal(await refresher.run(), 1);
  assert.equal(sent[0].id, "a");
  assert.match(sent[0].message, /AGENTS\.md : 9 Ko/);
  assert.equal(await refresher.run(), 0);
  assert.equal(await refresher.run(Date.now() + 15 * 86_400_000), 1);
});
