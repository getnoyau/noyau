// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PreviewService, previewCommand } from "./agent-preview.js";

test("commande d'aperçu: port imposé selon l'outil", () => {
  assert.deepEqual(previewCommand({ scripts: { dev: "vite" } }, 5310).args, ["run", "dev", "--", "--host", "0.0.0.0", "--port", "5310", "--strictPort"]);
  assert.deepEqual(previewCommand({ scripts: { dev: "next dev" } }, 5311).args, ["run", "dev", "--", "-H", "0.0.0.0", "-p", "5311"]);
  assert.deepEqual(previewCommand({ scripts: { start: "node server.js" } }, 5312).args, ["run", "start"]);
  assert.equal(previewCommand({ scripts: { build: "x" } }, 1), null);
});

test("aperçu: lancement, prêt quand le port répond, arrêt", async (t) => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-preview-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  await fs.writeFile(path.join(cwd, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
  await fs.mkdir(path.join(cwd, "node_modules"));
  const open = new Set();
  const spawned = [];
  const spawnProcess = (cmd, args, options) => { const child = new EventEmitter(); child.pid = 999999; child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {}; spawned.push({ cmd, args, options }); setTimeout(() => open.add(5310), 10); return child; };
  const service = new PreviewService({ spawnProcess, isOpen: async (port) => open.has(port) });
  const started = await service.start("a", cwd);
  assert.equal(started.port, 5310);
  assert.equal(spawned[0].cmd, "npm");
  assert.equal(spawned[0].options.env.PORT, "5310");
  await service.items.get("a").ready;
  assert.equal(service.status("a").state, "ready");
  assert.equal((await service.start("a", cwd)).port, 5310);
  service.stop("a");
  assert.equal(service.status("a").running, false);
  await assert.rejects(service.start("b", os.tmpdir()), /package.json/);
});

test("aperçu derrière la passerelle Host : serveur de dev sur 127.0.0.1 au port interne, passerelle sur le port public", async (t) => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-preview-gate-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  await fs.writeFile(path.join(cwd, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
  await fs.mkdir(path.join(cwd, "node_modules"));
  const spawned = [];
  const gates = [];
  const spawnProcess = (cmd, args, options) => { const child = new EventEmitter(); child.pid = 999998; child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {}; spawned.push({ cmd, args, options }); return child; };
  const service = new PreviewService({
    spawnProcess, isOpen: async (port) => port === 6001,
    innerPort: async () => 6001,
    gate: async ({ port, target }) => { const gate = { port, target, closed: false, close() { this.closed = true; } }; gates.push(gate); return gate; },
  });
  const started = await service.start("a", cwd);
  assert.equal(started.port, 5310);
  assert.deepEqual(spawned[0].args, ["run", "dev", "--", "--host", "127.0.0.1", "--port", "6001", "--strictPort"]);
  assert.equal(spawned[0].options.env.HOST, "127.0.0.1");
  assert.deepEqual([gates[0].port, gates[0].target], [5310, 6001]);
  await service.items.get("a").ready;
  assert.equal(service.status("a").state, "ready");
  service.stop("a");
  assert.equal(gates[0].closed, true);
});
