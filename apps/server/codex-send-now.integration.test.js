// SPDX-License-Identifier: AGPL-3.0-only
// "Send now" on a real server with a Codex that keeps turns, a queue and a conversation: the turn answering the message stays.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { hasTmux, startServer } from "./test-support/real-server.js";

const FAKE_CODEX = fileURLToPath(new URL("./test-support/fake-codex-turns.mjs", import.meta.url));
async function until(check, label, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { const value = await check(); if (value) return value; await new Promise((resolve) => { setTimeout(resolve, 100); }); }
  throw new Error(`Timed out: ${label}`);
}

test("Codex: a forced send never cuts the turn that answers it, and interrupts another one once", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const server = await startServer(t, { env: { CODEX_BIN: FAKE_CODEX, NOYAU_WORKSPACE_ROOT: os.tmpdir() } });
  const created = await server.alex("POST", "/api/sessions", { json: { name: "Icons", assistant: "codex", cwd: server.dir } });
  assert.ok(created.data?.session?.id, JSON.stringify(created.data));
  const { id } = created.data.session;
  const log = async () => (await fs.readFile(path.join(server.dir, "home", "fake-codex.log"), "utf8").catch(() => "")).split("\n").filter(Boolean);
  const socket = new WebSocket(`wss://127.0.0.1:${server.port}/ws/terminal/${id}`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${server.master}`, origin: `https://127.0.0.1:${server.port}` } });
  t.after(() => socket.terminate());
  const acks = [];
  socket.on("message", (raw) => { try { const message = JSON.parse(raw.toString()); if (message.type === "key-ack") acks.push(message.key); } catch { /* terminal output */ } });
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  const send = (type, data) => socket.send(JSON.stringify({ type, data }));

  // Tapped while the message was still on its way: the order waits, and comes out once the agent has started on it.
  send("submit", "Draw the icon again");
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  send("force-submit", "Draw the icon again");
  await until(async () => (await log()).includes("answered Draw the icon again"), "first answer");
  await until(() => acks.includes("force-submit"), "forced send acknowledged");
  assert.deepEqual(await log(), ["taken Draw the icon again", "answered Draw the icon again"]);

  send("submit", "A long task");
  await until(async () => (await log()).includes("taken A long task"), "long task");
  send("submit", "Use the rounded version");
  send("force-submit", "Use the rounded version");
  await until(async () => (await log()).includes("answered Use the rounded version"), "second answer");
  assert.deepEqual((await log()).slice(2), ["taken A long task", "cut A long task", "taken Use the rounded version", "answered Use the rounded version"]);
});
