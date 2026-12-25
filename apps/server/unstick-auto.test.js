// SPDX-License-Identifier: AGPL-3.0-only
// Automatic resend of a message the thread did not see: "unstick-result" answer on a real terminal, without duplicates.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import WebSocket from "ws";
import { hasTmux, startServer } from "./test-support/real-server.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, timeoutMs = 30_000) => { const deadline = Date.now() + timeoutMs; while (!check() && Date.now() < deadline) await sleep(50); };

test("unstick-auto: resend of text never typed, then refusal of an immediate second send", { skip: !hasTmux && "tmux absent" }, async (t) => {
  const { port, env, master, alex } = await startServer(t);
  const session = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Reprise" } });
  assert.equal(session.status, 201);
  const socket = new WebSocket(`wss://127.0.0.1:${port}/ws/terminal/${session.data.session.id}`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${master}`, origin: `https://127.0.0.1:${port}` } });
  t.after(() => socket.close());
  const results = [];
  const paneText = () => spawnSync("tmux", ["list-panes", "-a", "-F", "#{pane_id}"], { env, encoding: "utf8" }).stdout.split("\n").filter(Boolean)
    .map((id) => spawnSync("tmux", ["capture-pane", "-p", "-J", "-S", "-", "-t", id], { env, encoding: "utf8" }).stdout).join("\n");
  let screen = "";
  socket.on("message", (raw) => {
    const text = raw.toString();
    try { const message = JSON.parse(text); if (message.type === "unstick-result") results.push(message); else if (typeof message.data === "string") screen += message.data; } catch { screen += text; }
  });
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  // Wait for a shell prompt that runs commands: before it, zsh's first-run menu eats keys and typed text can land twice on the pane.
  for (let attempt = 0; attempt < 20 && !screen.includes("ready-2"); attempt += 1) {
    socket.send(JSON.stringify({ type: "input", data: "echo ready-$((1+1))\r" }));
    await until(() => screen.includes("ready-2"), 1500);
  }
  assert.ok(screen.includes("ready-2"), `shell never ready: ${JSON.stringify(screen.slice(-300))}`);
  const waitResult = async (count) => { await until(() => results.length >= count); return results[count - 1]; };
  socket.send(JSON.stringify({ type: "unstick-auto", data: "echo reprise-$((40+2))", submitId: "pending-a" }));
  assert.deepEqual(await waitResult(1), { type: "unstick-result", submitId: "pending-a", outcome: "resend" }, `écran : ${JSON.stringify(screen.slice(-400))}`);
  // Same text right away: it was just typed, the retry does not type it again.
  socket.send(JSON.stringify({ type: "unstick-auto", data: "echo reprise-$((40+2))", submitId: "pending-a" }));
  assert.notEqual((await waitResult(2)).outcome, "resend");
  // Escape on an idle agent stops nothing, so nothing is held back; on a working screen it is a stop.
  const other = "echo other-$((20+1))";
  socket.send(JSON.stringify({ type: "key", key: "Escape" }));
  socket.send(JSON.stringify({ type: "unstick-auto", data: other, submitId: "pending-b" }));
  assert.equal((await waitResult(3)).outcome, "resend");
  // ASCII only, and typed again when the shell lost keys: on macOS the shell did not always run it.
  const isWorkingShown = () => paneText().includes("(3s, esc to interrupt)");
  for (let attempt = 0; attempt < 10 && !isWorkingShown(); attempt += 1) {
    socket.send(JSON.stringify({ type: "input", data: "\u0015echo 'Working (3s, esc to' interrupt')'\r" }));
    await until(isWorkingShown, 1500);
  }
  assert.ok(isWorkingShown(), `working screen never shown: ${JSON.stringify(paneText().slice(-400))}`);
  socket.send(JSON.stringify({ type: "key", key: "Escape" }));
  socket.send(JSON.stringify({ type: "unstick-auto", data: "echo never-$((1+0))", submitId: "pending-c" }));
  assert.equal((await waitResult(4)).outcome, "stopped");
  // The test shell may open the zsh setup assistant: check the typing, not the execution.
  // Messages are handled in order: once the witness shows, any duplicate typing would already be on screen.
  socket.send(JSON.stringify({ type: "input", data: " #temoin" }));
  await until(() => screen.includes("#temoin"));
  assert.ok(screen.includes("#temoin"), `témoin jamais affiché : ${JSON.stringify(screen.slice(-300))}`);
  // Counted on the pane itself: tmux may redraw a line in the raw stream (macOS), which is not a second typing.
  const pane = paneText();
  assert.equal(pane.split("echo reprise-$((40+2))").length - 1, 1, `texte tapé une seule fois : ${JSON.stringify(pane.slice(-300))}`);
});
