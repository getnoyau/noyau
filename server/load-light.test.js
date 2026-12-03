// SPDX-License-Identifier: AGPL-3.0-only
// Charge légère sur un vrai serveur : la version longue (10 min, mesure de fuite) est scripts/load-soak.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { performance } from "node:perf_hooks";
import WebSocket from "ws";
import { ATLAS, hasTmux, request, startServer } from "./test-support/real-server.js";

const fds = async (pid) => (await fs.readdir(`/proc/${pid}/fd`)).length;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, timeoutMs = 30_000) => { const deadline = Date.now() + timeoutMs; while (!(await check()) && Date.now() < deadline) await sleep(100); };

test("charge légère : connexions en rafale, gros envoi, 50 WebSocket, descripteurs rendus", { skip: !hasTmux && "tmux absent" }, async (t) => {
  const { port, pid, master, alex } = await startServer(t);

  // 30 connexions simultanées : toutes acceptées, et une requête ordinaire n'attend pas la fin de la rafale.
  const started = performance.now();
  const burst = Promise.all(Array.from({ length: 30 }, () => request(port, "", "POST", "/api/auth", { json: { identifier: "sam", password: "motdepasse-test-1" } })));
  await sleep(20);
  const pingStarted = performance.now();
  assert.equal((await alex("GET", "/api/auth/session")).status, 200);
  const ping = performance.now() - pingStarted;
  const results = await burst;
  const total = performance.now() - started;
  assert.deepEqual([...new Set(results.map((result) => result.status))], [200]);
  assert.ok(ping < total * 0.6, `requête bloquée par la rafale : ${Math.round(ping)} ms sur ${Math.round(total)} ms`);

  const content = Buffer.alloc(20 * 1048576, 1);
  const uploaded = await request(port, master, "POST", `/api/projects/${ATLAS}/files`, { form: { file: { name: "charge.bin", content } } });
  assert.equal(uploaded.status, 201);
  assert.equal(uploaded.data.file.size, content.length);
  assert.equal((await request(port, master, "DELETE", `/api/projects/${ATLAS}/files/${encodeURIComponent(uploaded.data.file.name)}`)).status, 204);

  const session = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Charge" } });
  assert.equal(session.status, 201);
  const before = await fds(pid);
  const sockets = [];
  t.after(() => { for (const socket of sockets) socket.terminate(); });
  // Keep all 50 sockets open while limiting concurrent TLS handshakes under host contention.
  for (let batch = 0; batch < 5; batch += 1) {
    await Promise.all(Array.from({ length: 10 }, () => new Promise((resolve, reject) => {
      const socket = new WebSocket(`wss://127.0.0.1:${port}/ws/terminal/${session.data.session.id}`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${master}`, origin: `https://127.0.0.1:${port}` } });
      sockets.push(socket);
      const timer = setTimeout(() => { socket.terminate(); reject(new Error("WebSocket did not receive a terminal message within 30 seconds")); }, 30_000);
      socket.once("message", (raw) => { clearTimeout(timer); const { type } = JSON.parse(raw.toString()); if (type === "output") resolve(); else reject(new Error(`first terminal message is ${type}, not output`)); });
      socket.once("error", (error) => { clearTimeout(timer); reject(error); });
      socket.once("close", () => { clearTimeout(timer); reject(new Error("WebSocket closed before receiving a terminal message")); });
    })));
  }
  assert.equal(sockets.filter((socket) => socket.readyState === WebSocket.OPEN).length, 50);
  assert.ok(await fds(pid) >= before + 50, "chaque WebSocket tient un descripteur");
  await Promise.all(sockets.map((socket) => new Promise((resolve) => { socket.once("close", resolve); socket.close(); })));
  let after;
  await until(async () => (after = await fds(pid)) <= before + 3);
  assert.ok(after <= before + 3, `descripteurs non rendus : ${before} avant, ${after} après`);
});
