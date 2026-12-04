#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Opening a conversation: cold read, warm read and follow-up after an append, on a large transcript.
// Usage: node scripts/bench-transcript.mjs [transcript.jsonl] [--assistant claude] [--mb 60] [--runs 5]
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { transcriptEntries, clearConversationCache } from "../apps/server/agent-conversation.js";
import { readToolLog, clearToolLogs } from "../apps/server/tool-activity.js";

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : fallback; };
const given = args.find((arg, index) => !arg.startsWith("--") && !args[index - 1]?.startsWith("--"));
const assistant = option("assistant", "claude");
const runs = Number(option("runs", 5));
const agentMap = { transcriptEntries: async () => [] };

// Synthetic Claude transcript: a few human turns buried under large tool results, like a long autonomous agent.
async function synthetic(file, megabytes) {
  const handle = await fs.open(file, "w");
  const blob = "x".repeat(200 * 1024);
  let size = 0, turn = 0;
  const at = (n) => new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString();
  while (size < megabytes * 1024 * 1024) {
    const lines = [];
    if (turn % 40 === 0) lines.push({ type: "user", timestamp: at(turn), message: { role: "user", content: `Founder request ${turn}` } });
    lines.push({ type: "assistant", timestamp: at(turn), message: { role: "assistant", content: [{ type: "tool_use", id: `t${turn}`, name: "Bash", input: { command: "ls" } }] } });
    lines.push({ type: "user", timestamp: at(turn), message: { role: "user", content: [{ tool_use_id: `t${turn}`, type: "tool_result", content: blob }] } });
    if (turn % 40 === 39) lines.push({ type: "assistant", timestamp: at(turn), message: { role: "assistant", content: [{ type: "text", text: `Done ${turn}` }], stop_reason: "end_turn" } });
    const text = lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
    await handle.write(text);
    size += Buffer.byteLength(text);
    turn++;
  }
  await handle.close();
}

// Drop the file from the page cache when the platform allows it (Linux, unprivileged for clean pages).
async function evict(file) {
  const { spawnSync } = await import("node:child_process");
  spawnSync("python3", ["-I", "-c", "import os,sys\nfd=os.open(sys.argv[1],os.O_RDONLY)\nos.posix_fadvise(fd,0,0,os.POSIX_FADV_DONTNEED)\nos.close(fd)", file], { stdio: "ignore" });
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const time = async (fn) => { const start = performance.now(); await fn(); return performance.now() - start; };
const open = () => Promise.all([transcriptEntries(file, assistant, agentMap, { depth: 20 }), readToolLog(file, assistant)]);

let dir = null;
let file = given;
if (!file) {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-bench-"));
  file = path.join(dir, "transcript.jsonl");
  await synthetic(file, Number(option("mb", 60)));
}
try {
  const size = (await fs.stat(file)).size;
  const cold = [], warm = [], follow = [], concurrent = [];
  for (let run = 0; run < runs; run++) {
    clearConversationCache(); clearToolLogs(); await evict(file);
    cold.push(await time(open));
    warm.push(await time(open));
    clearConversationCache(); clearToolLogs();
    // Ten screens opening the same agent at once share one read.
    concurrent.push(await time(() => Promise.all(Array.from({ length: 10 }, open))));
    if (!given) {
      await fs.appendFile(file, JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "text", text: `appended ${run}` }], stop_reason: "end_turn" } }) + "\n");
      follow.push(await time(open));
    }
  }
  const [entries] = await open();
  const ms = (value) => `${value.toFixed(1)} ms`;
  console.log(`transcript ${(size / 1024 / 1024).toFixed(1)} MB, ${entries.length} entries, partial ${Boolean(entries.partial)}, median of ${runs}`);
  console.log(`  cold (page cache dropped, empty caches): ${ms(median(cold))}`);
  console.log(`  warm (unchanged file):                   ${ms(median(warm))}`);
  console.log(`  10 concurrent opens, empty caches:       ${ms(median(concurrent))}`);
  if (follow.length) console.log(`  after an append:                         ${ms(median(follow))}`);
} finally {
  if (dir) await fs.rm(dir, { recursive: true, force: true });
}
