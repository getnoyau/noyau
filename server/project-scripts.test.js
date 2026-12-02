// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { ProjectScriptsService } from "./project-scripts.js";

test("script avec {port} derrière la passerelle Host : commande sur le port interne, aperçu sur le port public", async () => {
  const spawned = [];
  const gates = [];
  const spawnProcess = (cmd, args, options) => { const child = new EventEmitter(); child.pid = 999997; child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {}; spawned.push({ cmd, args, options, child }); return child; };
  const service = new ProjectScriptsService({
    spawnProcess, isOpen: async (port) => port === 6101,
    innerPort: async () => 6101,
    gate: async ({ port, target }) => { const gate = { port, target, closed: false, close() { this.closed = true; } }; gates.push(gate); return gate; },
  });
  const script = { id: "web", name: "Web", command: "serve --listen {port}", previewUrl: "http://localhost:{port}/" };
  const view = await service.start({ scope: "s", script, cwd: process.cwd() });
  assert.equal(view.port, 5400);
  assert.equal(view.previewUrl, "http://localhost:5400/");
  assert.deepEqual(spawned[0].args, ["-c", "serve --listen 6101"]);
  assert.deepEqual([spawned[0].options.env.PORT, spawned[0].options.env.HOST], ["6101", "127.0.0.1"]);
  assert.deepEqual([gates[0].port, gates[0].target], [5400, 6101]);
  await service.runs.get("s::web").ready;
  assert.equal(service.status("s", "web").state, "ready");
  spawned[0].child.emit("exit", 0);
  assert.equal(gates[0].closed, true);
});

test("script sans {port} : ni passerelle ni port", async () => {
  const gates = [];
  const spawnProcess = () => { const child = new EventEmitter(); child.pid = 999996; child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); return child; };
  const service = new ProjectScriptsService({ spawnProcess, innerPort: async () => 1, gate: async (value) => { gates.push(value); return { close() {} }; } });
  const view = await service.start({ scope: "s", script: { id: "lint", name: "Lint", command: "npm run lint" }, cwd: process.cwd() });
  assert.equal(view.port, null);
  assert.equal(gates.length, 0);
});
