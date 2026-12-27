// SPDX-License-Identifier: AGPL-3.0-only
// Paired Noyau for tests: each keeper is a real HTTPS server on loopback with a data folder of its own.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import express from "express";
import { applyRestore } from "../backup/apply.js";
import { Repository } from "../backup/repository.js";
import { describeSnapshot, stage } from "../backup/restore.js";
import { ensureLocalTls } from "../local-tls.js";
import { certificatePin } from "../runner-routes.js";
import { PeerKeeper } from "../peer/keeper.js";
import { peerKeeperRoutes } from "../peer/keeper-routes.js";
import { PeerSource } from "../peer/source.js";

const MB = 1024 * 1024;

export async function peerWorld(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-many-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const env = {};
  await ensureLocalTls(path.join(base, "tls"), env);
  const cert = await fs.readFile(env.NOYAU_TLS_CERT, "utf8"), key = await fs.readFile(env.NOYAU_TLS_KEY, "utf8");

  /** `hang` holds back every upload until released. */
  async function keeper(name, options = {}) {
    const box = { name, data: path.join(base, name), held: [], hanging: false };
    box.keeper = new PeerKeeper({ dataDir: box.data, instanceId: `keeper-${name}`, name, spki: async () => certificatePin(cert).replace("sha256//", ""), freeBytes: async () => 100_000 * MB, ...options });
    const app = express();
    app.use((request, response, next) => (box.hanging && request.method === "PUT" ? box.held.push(next) : next()));
    app.use(peerKeeperRoutes({ keeper: box.keeper, address: (request) => request.socket.remoteAddress, allowLoopback: true }));
    const server = https.createServer({ cert, key }, app);
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    box.port = server.address().port;
    box.release = () => { box.hanging = false; for (const next of box.held.splice(0)) next(); };
    t.after(() => { server.closeAllConnections(); server.close(); });
    return box;
  }

  async function source(name) {
    const home = path.join(base, name), data = path.join(home, "data");
    await fs.mkdir(path.join(data, "uploads"), { recursive: true });
    await fs.writeFile(path.join(data, "instance-id"), `${name}-instance`);
    await fs.writeFile(path.join(data, "sessions.json"), "{}");
    await fs.writeFile(path.join(data, "uploads", "a-1-abc.png"), crypto.randomBytes(256 * 1024));
    const made = new PeerSource({ dataDir: data, home, instanceId: `${name}-instance`, name, projects: () => [] });
    return { name, data, source: made };
  }

  async function pair(from, to) {
    await to.keeper.openWindow();
    const started = await from.source.pairStart({ address: `127.0.0.1:${to.port}` });
    const request = to.keeper.windowStatus().request;
    to.keeper.confirm({ pairingId: request.id, digits: started.code });
    const ready = await from.source.pairConfirm({ digits: request.code });
    const status = await from.source.pairActivate({ confirmation: ready.recoveryKey.split("-")[ready.askGroup - 1] });
    const { id } = status.destinations.find((item) => item.name === to.name);
    return { id, recoveryKey: ready.recoveryKey };
  }

  /** Restores the copy one keeper holds into an empty place and compares it with the source. */
  async function restored(from, to, { id, recoveryKey }) {
    const pairing = (await to.keeper.pairings()).find((item) => item.id === id);
    const repository = await Repository.open(pairing.root, { recoveryKey });
    const latest = (await repository.readAll()).snapshots.sort((a, b) => a.manifest.createdAt.localeCompare(b.manifest.createdAt)).at(-1);
    const home = path.join(base, `restored-${from.name}-${to.name}`);
    const target = { home, dataDir: path.join(home, "data"), workspaceRoot: path.join(home, "code") };
    await fs.mkdir(target.dataDir, { recursive: true });
    await stage(repository, await describeSnapshot(repository, latest.name), { type: "all" }, target, { signIns: true });
    assert.deepEqual((await applyRestore(target.dataDir, { home })).failed, []);
    assert.deepEqual(await fs.readFile(path.join(target.dataDir, "uploads", "a-1-abc.png")), await fs.readFile(path.join(from.data, "uploads", "a-1-abc.png")), `${from.name} from ${to.name}`);
  }

  return { base, keeper, source, pair, restored };
}

export async function until(check, ms = 30_000) {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await new Promise((done) => setTimeout(done, 25))) if (await check()) return;
  assert.fail("not in time");
}
