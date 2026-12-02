// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { demoteAgents, descendants, parseStat } from "./process-priority.js";

async function fakeProc(processes) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-proc-"));
  for (const { pid, ppid, comm = "node", tids = [pid], oom = 200 } of processes) {
    await fs.mkdir(path.join(root, String(pid), "task"), { recursive: true });
    await fs.writeFile(path.join(root, String(pid), "stat"), `${pid} (${comm}) S ${ppid} 1 1 0`);
    await fs.writeFile(path.join(root, String(pid), "oom_score_adj"), String(oom));
    for (const tid of tids) await fs.mkdir(path.join(root, String(pid), "task", String(tid)), { recursive: true });
  }
  return root;
}

test("parseStat lit le parent même avec un nom contenant parenthèses et espaces", () => {
  assert.deepEqual(parseStat("42 (next-server (v1) S 7 1 1"), { comm: "next-server (v1", ppid: 7 });
});

test("descendants suit tout l'arbre sans boucler", () => {
  const children = new Map([[10, [11, 12]], [11, [13]], [13, [10]]]);
  assert.deepEqual([...descendants([10], children)].sort(), [10, 11, 12, 13]);
});

test("les agents passent derrière Noyau : tous leurs threads, jamais Noyau ni un processus étranger", async () => {
  const proc = await fakeProc([
    { pid: 100, ppid: 1, comm: "tmux: server" },
    { pid: 101, ppid: 100, comm: "claude", tids: [101, 102, 103] },
    { pid: 104, ppid: 101, comm: "chrome", oom: 300 },
    { pid: 105, ppid: 104, comm: "chrome", oom: 900 },
    { pid: 200, ppid: 1, comm: "node" },
    { pid: 300, ppid: 1, comm: "gnome-shell" },
  ]);
  const nice = new Map([[102, 7]]);
  const result = await demoteAgents([100, 101], {
    proc,
    protect: [200],
    getPriority: (tid) => nice.get(tid) ?? 0,
    setPriority: (tid, value) => nice.set(tid, value),
  });
  // chrome et ses enfants : niveau des tâches lourdes.
  assert.deepEqual([...nice.entries()].sort((a, b) => a[0] - b[0]), [[100, 5], [101, 5], [102, 7], [103, 5], [104, 10], [105, 10]]);
  assert.equal(await fs.readFile(path.join(proc, "101", "oom_score_adj"), "utf8"), "500");
  assert.equal(await fs.readFile(path.join(proc, "105", "oom_score_adj"), "utf8"), "900");
  assert.equal(await fs.readFile(path.join(proc, "200", "oom_score_adj"), "utf8"), "200");
  assert.equal(result.reniced, 4);
  await fs.rm(proc, { recursive: true, force: true });
});

test("backgroundCommands finds a tester running under an idle agent, not its helpers", async () => {
  const { backgroundCommands } = await import("./process-priority.js");
  const fsm = await import("node:fs/promises"); const osm = await import("node:os"); const pathm = await import("node:path");
  const proc = await fsm.mkdtemp(pathm.join(osm.tmpdir(), "proc-"));
  const add = async (pid, ppid, comm, args) => { await fsm.mkdir(pathm.join(proc, String(pid))); await fsm.writeFile(pathm.join(proc, String(pid), "stat"), `${pid} (${comm}) S ${ppid} 0`); await fsm.writeFile(pathm.join(proc, String(pid), "cmdline"), args.join("\0")); };
  await add(10, 1, "claude", ["claude"]);
  await add(11, 10, "sh", ["/bin/sh", "-c", "node server/claude-statusline.js"]);
  await add(20, 1, "node", ["node", "codex.js"]);
  await add(21, 20, "codex", ["/x/@openai/codex/vendor/codex"]);
  assert.deepEqual(await backgroundCommands(10, { proc }), []);
  assert.deepEqual(await backgroundCommands(20, { proc }), []);
  await add(12, 10, "bash", ["/bin/bash", "-c", "flock /tmp/orbit-heavy.lock node testeur.js"]);
  assert.equal((await backgroundCommands(10, { proc })).length, 1);
  assert.deepEqual(await backgroundCommands(null, { proc }), []);
});
