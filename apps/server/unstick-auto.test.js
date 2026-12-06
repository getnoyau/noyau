// SPDX-License-Identifier: AGPL-3.0-only
// Automatic resend of a message the thread did not see: "unstick-result" answer on a real terminal, without duplicates.
import test from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { hasTmux, startServer } from "./test-support/real-server.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, timeoutMs = 30_000) => { const deadline = Date.now() + timeoutMs; while (!check() && Date.now() < deadline) await sleep(50); };

test("unstick-auto: resend of text never typed, then refusal of an immediate second send", { skip: !hasTmux && "tmux absent" }, async (t) => {
  const { port, master, alex } = await startServer(t);
  const session = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Reprise" } });
  assert.equal(session.status, 201);
  const socket = new WebSocket(`wss://127.0.0.1:${port}/ws/terminal/${session.data.session.id}`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${master}`, origin: `https://127.0.0.1:${port}` } });
  t.after(() => socket.close());
  const results = [];
  let screen = "";
  socket.on("message", (raw) => {
    const text = raw.toString();
    try { const message = JSON.parse(text); if (message.type === "unstick-result") results.push(message); else if (typeof message.data === "string") screen += message.data; } catch { screen += text; }
  });
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  await until(() => screen.length > 0);
  const waitResult = async (count) => { await until(() => results.length >= count); return results[count - 1]; };
  socket.send(JSON.stringify({ type: "unstick-auto", data: "echo reprise-$((40+2))", submitId: "pending-a" }));
  assert.deepEqual(await waitResult(1), { type: "unstick-result", submitId: "pending-a", outcome: "resend" }, `écran : ${JSON.stringify(screen.slice(-400))}`);
  // Same text right away: it was just typed, the retry does not type it again.
  socket.send(JSON.stringify({ type: "unstick-auto", data: "echo reprise-$((40+2))", submitId: "pending-a" }));
  assert.notEqual((await waitResult(2)).outcome, "resend");
  // The test shell may open the zsh setup assistant: check the typing, not the execution.
  // Messages are handled in order: once the witness shows, any duplicate typing would already be on screen.
  socket.send(JSON.stringify({ type: "input", data: " #temoin" }));
  await until(() => screen.includes("#temoin"));
  assert.ok(screen.includes("#temoin"), `témoin jamais affiché : ${JSON.stringify(screen.slice(-300))}`);
  assert.equal(screen.split("echo reprise-$((40+2))").length - 1, 1, `texte tapé une seule fois : ${JSON.stringify(screen.slice(-300))}`);
});
