// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { hasTmux, startServer } from "./test-support/real-server.js";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "test-support", "fake-claude.mjs");
const WAIT_MS = 60_000;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// The real server, with every source of the rules wired. "Idle" lasts 6 seconds here and a pass comes every second.
test("an idle agent sleeps and wakes for a message; an open conversation or a planned wake-up keeps one awake", { skip: hasTmux ? false : "tmux is missing", timeout: 180_000 }, async (t) => {
  const files = {};
  const old = new Date(Date.now() - 86_400_000).toISOString();
  const server = await startServer(t, {
    env: { CLAUDE_BIN: FAKE, NOYAU_IDLE_SLEEP_MS: "6000", NOYAU_MEMORY_GUARD: "off" },
    prepare: async ({ dir, data }) => {
      const folder = path.join(dir, "home", ".claude", "projects", dir.replace(/[^a-zA-Z0-9]/g, "-"));
      await fs.mkdir(folder, { recursive: true });
      // Where the app's terminal starts.
      await fs.mkdir(path.join(dir, "home", "projects"), { recursive: true });
      const sessions = {};
      for (const name of ["plain", "timer", "opened"]) {
        files[name] = path.join(folder, `0000-${name}.jsonl`);
        const timer = name === "timer" ? { toolUseResult: { scheduledFor: Date.now() + 3_600_000 } } : {};
        await fs.writeFile(files[name], `${JSON.stringify({ type: "user", timestamp: old, message: { role: "user", content: "An older request" }, ...timer })}\n`);
        sessions[`noyau-agent-${name}`] = { name, profileId: "alex", assistant: "claude", cwd: dir, autoRestore: true, createdAt: old, hibernatedAt: old, agentState: "available", agentStateUpdatedAt: old, agentSessionId: `0000-${name}`, transcriptPath: files[name] };
      }
      await fs.writeFile(path.join(data, "sessions.json"), JSON.stringify(sessions));
    },
  });
  const awake = async () => (await server.alex("GET", "/api/sessions")).data.sessions.filter((session) => !session.agentStatus.hibernated).map((session) => session.name).sort();
  const awakeBecomes = async (expected) => {
    const deadline = Date.now() + WAIT_MS;
    while (String(await awake()) !== String(expected) && Date.now() < deadline) await sleep(300);
    assert.deepEqual(await awake(), expected);
  };
  const received = async (name) => (await fs.readFile(files[name], "utf8")).trim().split("\n").slice(1).map((line) => JSON.parse(line).message.content);
  const send = (name, text) => server.alex("POST", `/api/sessions/noyau-agent-${name}/message`, { json: { text }, timeoutMs: 40_000 });

  const socket = new WebSocket(`wss://127.0.0.1:${server.port}/ws/terminal/noyau-agent-opened`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${server.master}`, origin: `https://127.0.0.1:${server.port}` } });
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  const sent = await Promise.all(["plain", "timer", "opened"].map((name) => send(name, "First request")));
  assert.deepEqual(sent.map((answer) => answer.status), [200, 200, 200]);

  await awakeBecomes(["opened", "timer"]);
  await sleep(10_000);
  assert.equal(socket.readyState, WebSocket.OPEN);
  assert.deepEqual(await awake(), ["opened", "timer"], "still kept, several passes later");
  socket.close();
  await awakeBecomes(["timer"]);

  const startedAt = Date.now();
  assert.equal((await send("plain", "Second request")).status, 200);
  t.diagnostic(`asleep to delivered: ${Date.now() - startedAt} ms`);
  assert.deepEqual(await received("plain"), ["First request", "Second request"]);
  await awakeBecomes(["timer"]);
});
