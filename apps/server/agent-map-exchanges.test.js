// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentMapService } from "./agent-map.js";

const at = (minute) => new Date(Date.now() - (60 - minute) * 60_000).toISOString();
const asked = (minute, from, text) => `${JSON.stringify({ type: "user", timestamp: at(minute), message: { role: "user", content: `[Message inter-agent de « ${from} »] ${text}` } })}\n`;
const replied = (minute, text) => `${JSON.stringify({ type: "assistant", timestamp: at(minute), message: { role: "assistant", content: [{ type: "text", text }], stop_reason: "end_turn" } })}\n`;

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-map-exchanges-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "worker.jsonl");
  await fs.writeFile(file, asked(1, "Lead", "Fix the menu") + replied(2, "Menu fixed."));
  const sessions = {
    lead: { name: "Lead", assistant: "shell", profileId: "alex" },
    worker: { name: "Worker", assistant: "claude", profileId: "alex", transcriptPath: file },
  };
  let now = Date.now();
  const service = new AgentMapService({
    store: { all: () => sessions }, projects: { get: () => null }, tmux: { list: async () => [] }, archives: { list: async () => [] },
    handover: {}, moduleService: { store: { all: () => ({}) } }, workspaceRoot: dir, run: async () => ({ stdout: "" }), now: () => now,
  });
  const ask = (viewer = "alex") => service.exchanges({ window: "24h", visibleProjects: {}, viewer, sessionVisible: (id) => sessions[id].profileId === viewer });
  return { ask, file, service, wait: (ms) => { now += ms; } };
}

test("another profile with the same projects never gets a private agent's messages from the cache", async (t) => {
  const { ask } = await setup(t);
  assert.deepEqual((await ask("alex")).map((item) => item.text), ["Fix the menu"]);
  assert.deepEqual(await ask("sam"), []);
});

// Bytes read from disk while `run` works.
async function bytesRead(t, run) {
  const open = fs.open.bind(fs);
  let bytes = 0;
  const mock = t.mock.method(fs, "open", async (...args) => {
    const handle = await open(...args);
    const read = handle.read.bind(handle);
    handle.read = async (...readArgs) => { const result = await read(...readArgs); bytes += result.bytesRead; return result; };
    return handle;
  });
  try { await run(); } finally { mock.mock.restore(); }
  return bytes;
}

test("a transcript that grows is read from where the last read stopped", async (t) => {
  const { ask, file, wait } = await setup(t);
  await ask();
  const half = asked(4, "Lead", "Not finished yet").slice(0, 60);
  const added = asked(3, "Lead", "Add a footer") + replied(4, "Footer added.");
  await fs.appendFile(file, added + half);
  wait(5000);
  let list;
  assert.equal(await bytesRead(t, async () => { list = await ask(); }), Buffer.byteLength(added + half));
  assert.deepEqual(list.map((item) => [item.text, item.reply]), [["Fix the menu", "Menu fixed."], ["Add a footer", "Footer added."]]);
  await fs.writeFile(file, asked(5, "Lead", "New file"));
  wait(5000);
  assert.deepEqual((await ask()).map((item) => item.text), ["New file"], "a file replaced in place is read again");
});

test("clients asking at the same time share one computation", async (t) => {
  const { ask, service } = await setup(t);
  const files = t.mock.method(service, "transcriptFile");
  const [first, second] = await Promise.all([ask(), ask()]);
  assert.equal(files.mock.callCount(), 1);
  assert.deepEqual(first, second);
});

test("a transcript last written before the window is not opened", async (t) => {
  const { ask, file } = await setup(t);
  const old = new Date(Date.now() - 2 * 86_400_000);
  await fs.utimes(file, old, old);
  assert.equal(await bytesRead(t, async () => { assert.deepEqual(await ask(), []); }), 0);
});
