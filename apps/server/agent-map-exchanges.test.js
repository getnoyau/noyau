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
