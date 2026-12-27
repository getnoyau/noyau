// SPDX-License-Identifier: AGPL-3.0-only
// Two Noyau over a real HTTPS server on loopback: pair, copy, change, copy again, restore elsewhere and compare.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { applyRestore } from "../backup/apply.js";
import { Repository } from "../backup/repository.js";
import { describeSnapshot, stage } from "../backup/restore.js";
import { ensureLocalTls } from "../local-tls.js";
import { certificatePin } from "../runner-routes.js";
import { PeerKeeper } from "./keeper.js";
import { peerKeeperRoutes } from "./keeper-routes.js";
import { PeerSource } from "./source.js";

const MB = 1024 * 1024;
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=Dev", "-c", "user.email=dev@example.net", ...args], { encoding: "utf8" });
const write = async (root, relative, content) => {
  const file = path.join(root, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
};

async function everyFile(dir) {
  const out = new Map();
  for (const entry of await fs.readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) out.set(path.relative(dir, path.join(entry.parentPath, entry.name)), await fs.readFile(path.join(entry.parentPath, entry.name)));
  }
  return out;
}

// Names only tell seconds apart: the manifest says which run came last.
const newest = async (repository) => (await repository.readAll()).snapshots.sort((a, b) => a.manifest.createdAt.localeCompare(b.manifest.createdAt)).at(-1);

async function world(t, { role = "keep", now, discover } = {}) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-pair-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const home = path.join(base, "alice"), data = path.join(home, "data"), app = path.join(home, "projects", "app");
  await write(data, "instance-id", "source-instance");
  await write(data, "projects.json", JSON.stringify({ p1: { name: "App", rootPath: app } }));
  await write(data, "sessions.json", "{}");
  await write(data, "conversation-history/a.jsonl", "{\"n\":1}\n");
  await write(data, "uploads/a-1-abc.png", crypto.randomBytes(2 * MB));
  await write(data, "vault/store.json", "{\"made\":\"up\"}");
  await write(home, ".claude/projects/-app/c.jsonl", "{\"type\":\"user\"}\n");
  await write(home, ".claude/.credentials.json", "{\"made\":\"up\"}");
  await write(app, "main.js", "one\n");
  git(app, "init", "-q", "-b", "main");
  git(app, "add", ".");
  git(app, "commit", "-qm", "one");

  const env = {};
  await ensureLocalTls(path.join(base, "tls"), env);
  const cert = await fs.readFile(env.NOYAU_TLS_CERT, "utf8");
  const tlsFiles = { cert, key: await fs.readFile(env.NOYAU_TLS_KEY, "utf8") };
  const keeperData = path.join(base, "keeper");
  const makeKeeper = () => new PeerKeeper({ dataDir: keeperData, instanceId: "keeper-instance", name: "Home server", spki: async () => certificatePin(cert).replace("sha256//", ""), freeBytes: async () => 100_000 * MB });
  const w = { base, home, data, app, keeperData, keeper: makeKeeper(), restarts: 0, cut: null, received: 0 };
  const serve = async (port = 0) => {
    const server = express();
    server.use((request, response, next) => {
      if (request.method === "PUT") { w.received += Number(request.headers["content-length"] || 0); if (w.cut?.(request)) return request.socket.destroy(); }
      next();
    });
    server.use((request, response, next) => w.routes(request, response, next));
    w.server = https.createServer(tlsFiles, server);
    w.routes = peerKeeperRoutes({ keeper: w.keeper, address: (request) => request.socket.remoteAddress, allowLoopback: true });
    await new Promise((done) => w.server.listen(port, "127.0.0.1", done));
    w.port = w.server.address().port;
  };
  w.stop = () => new Promise((done) => { w.server.closeAllConnections(); w.server.close(done); });
  w.restartKeeper = async () => { await w.stop(); w.keeper = makeKeeper(); await serve(w.port); };
  w.restart = serve;
  await serve();
  t.after(() => w.stop().catch(() => {}));
  /** Another HTTPS server, with a certificate of its own, where the keeper used to be. */
  w.impostor = async (port) => {
    const other = {};
    await ensureLocalTls(path.join(base, "other-tls"), other);
    let asked = 0;
    const server = https.createServer({ cert: await fs.readFile(other.NOYAU_TLS_CERT, "utf8"), key: await fs.readFile(other.NOYAU_TLS_KEY, "utf8") }, (_request, response) => { asked += 1; response.end("{}"); });
    await new Promise((done) => server.listen(port, "127.0.0.1", done));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return { asked: () => asked, port: server.address().port, stop: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) };
  };
  w.firstPack = async () => {
    const [pairing] = await w.keeper.pairings();
    const [shard] = await fs.readdir(path.join(pairing.root, "packs"));
    return path.join(pairing.root, "packs", shard, (await fs.readdir(path.join(pairing.root, "packs", shard)))[0]);
  };
  w.alerts = [];
  const makeSource = () => new PeerSource({ dataDir: data, home, instanceId: "source-instance", name: "Laptop", now,
    projects: () => [{ id: "p1", name: "App", root: app }], notify: (entry) => w.alerts.push(entry), discover });
  w.source = makeSource();
  w.restartSource = () => { w.source = makeSource(); };

  w.pair = async () => {
    await w.keeper.openWindow();
    const started = await w.source.pairStart({ address: `127.0.0.1:${w.port}`, role, consent: role === "takeover" });
    const request = w.keeper.windowStatus().request;
    assert.equal(started.code.length, 6);
    w.keeper.confirm({ pairingId: request.id, digits: started.code });
    const ready = await w.source.pairConfirm({ digits: request.code });
    assert.equal(ready.state, "key");
    w.recoveryKey = ready.recoveryKey;
    const status = await w.source.pairActivate({ confirmation: ready.recoveryKey.split("-")[ready.askGroup - 1] });
    w.id = status.destinations[0].id;
  };
  w.destination = async () => (await w.source.status()).destinations[0];
  w.open = async () => {
    const [pairing] = await w.keeper.pairings();
    return Repository.open(pairing.root, { recoveryKey: w.recoveryKey });
  };
  return w;
}

test("paired copy: only what changed travels, and it restores elsewhere item by item", async (t) => {
  const w = await world(t);
  await w.pair();
  const running = w.source.run(w.id);
  assert.equal((await w.source.status()).progress?.id, w.id, "seen at once");
  assert.equal(await w.source.run(w.id), false, "never two at a time");
  assert.equal(await running, true);
  let destination = await w.destination();
  assert.equal(destination.lastError, null);
  assert.equal(destination.last.status, "complete");
  const first = w.received;
  assert.ok(first > 2 * MB);

  await write(w.data, "conversation-history/a.jsonl", "{\"n\":1}\n{\"n\":2}\n");
  await w.source.run(w.id);
  assert.ok(w.received - first < 200_000, `${w.received - first} bytes sent for one changed line`);

  const repository = await w.open();
  const latest = await newest(repository);
  assert.deepEqual(latest.manifest.machine, { instanceId: "source-instance", epoch: 1 });
  const paths = latest.manifest.files.map((entry) => entry.p);
  assert.ok(!paths.some((item) => item.startsWith("peers/")), "neither tokens nor keys");
  assert.ok(!paths.includes(".claude/.credentials.json"), "the sign-in stays on the machine");
  assert.equal(latest.manifest.excluded.find((item) => item.p === ".claude/.credentials.json")?.reason, "signInStays");

  const target = { home: path.join(w.base, "bob"), dataDir: path.join(w.base, "bob", "data"), workspaceRoot: path.join(w.base, "bob", "code") };
  await fs.mkdir(target.dataDir, { recursive: true });
  await stage(repository, await describeSnapshot(repository, latest.name), { type: "all" }, target, { signIns: true });
  const report = await applyRestore(target.dataDir, { home: target.home });
  assert.deepEqual(report.failed, []);
  const [source, restored] = await Promise.all([everyFile(w.data), everyFile(target.dataDir)]);
  // A restore writes JSON files back in its own layout: same content.
  for (const name of ["sessions.json", "vault/store.json"]) assert.deepEqual(JSON.parse(restored.get(name)), JSON.parse(source.get(name)), name);
  for (const name of ["conversation-history/a.jsonl", "uploads/a-1-abc.png"]) assert.deepEqual(restored.get(name), source.get(name), name);
  assert.equal((await fs.readFile(path.join(target.home, "projects", "app", "main.js"), "utf8").catch(() => fs.readFile(path.join(target.workspaceRoot, "app", "main.js"), "utf8"))), "one\n");
});

test("keeps my copy: nothing on the keeper opens it", async (t) => {
  const w = await world(t);
  await w.pair();
  await w.source.run(w.id);
  const [saved] = JSON.parse(await fs.readFile(path.join(w.data, "peers", "source.json"), "utf8")).destinations;
  const key = Buffer.from(saved.key, "base64");
  const forms = [key, Buffer.from(saved.key), Buffer.from(key.toString("hex")), Buffer.from(w.recoveryKey)];
  for (const [name, bytes] of await everyFile(w.keeperData)) for (const form of forms) assert.ok(!bytes.includes(form), name);
  assert.ok(!JSON.stringify([w.keeper.window, [...w.keeper.usage], [...w.keeper.locks]]).includes(saved.key));
  const [pairing] = await w.keeper.pairings();
  await assert.rejects(Repository.open(pairing.root), { code: "needs-key" });
});

test("can take over: the keeper holds the key, only after consent", async (t) => {
  const w = await world(t, { role: "takeover" });
  await assert.rejects(w.source.pairStart({ address: `127.0.0.1:${w.port}`, role: "takeover" }), { code: "consent" });
  await w.pair();
  const kept = (await fs.readFile(path.join(w.keeperData, "peers", "keys", w.id), "utf8")).trim();
  const [pairing] = await w.keeper.pairings();
  await Repository.open(pairing.root, { key: Buffer.from(kept, "base64") });
  await w.keeper.revoke(w.id);
  await assert.rejects(fs.stat(path.join(w.keeperData, "peers", "keys", w.id)), { code: "ENOENT" });
});

test("a different code pairs nothing on either side", async (t) => {
  const w = await world(t);
  await w.keeper.openWindow();
  const started = await w.source.pairStart({ address: `127.0.0.1:${w.port}` });
  const request = w.keeper.windowStatus().request;
  w.keeper.confirm({ pairingId: request.id, digits: started.code });
  const wrong = String((Number(request.code) + 1) % 1_000_000).padStart(6, "0");
  await assert.rejects(w.source.pairConfirm({ digits: wrong }), { code: "wrong-digits" });
  assert.deepEqual(await w.keeper.pairings(), []);
  assert.deepEqual((await w.source.status()).destinations, []);
  assert.deepEqual(w.keeper.windowStatus(), { open: false, request: null, refused: true });
  assert.equal((await w.source.pairStatus()).state, "refused");
});

test("a wrong half typed on the keeper ends the request on the source too", async (t) => {
  const w = await world(t);
  await w.keeper.openWindow();
  const started = await w.source.pairStart({ address: `127.0.0.1:${w.port}` });
  assert.equal((await w.source.pairStatus()).state, "code");
  const request = w.keeper.windowStatus().request;
  const wrong = String((Number(started.code) + 1) % 1_000_000).padStart(6, "0");
  assert.throws(() => w.keeper.confirm({ pairingId: request.id, digits: wrong }), { code: "wrong-digits" });
  assert.equal((await w.source.pairStatus()).state, "refused");
  await assert.rejects(w.source.pairConfirm({ digits: request.code }), { code: "not-ready" });
  assert.deepEqual(await w.keeper.pairings(), []);
});

test("no token and no key leave before both halves passed", async (t) => {
  const w = await world(t, { role: "takeover" });
  await w.keeper.openWindow();
  const started = await w.source.pairStart({ address: `127.0.0.1:${w.port}`, role: "takeover", consent: true });
  const request = w.keeper.windowStatus().request;
  // The source's half alone: the keeper keeps the token.
  assert.equal((await w.source.pairConfirm({ digits: request.code })).state, "waiting");
  assert.deepEqual(await w.keeper.pairings(), []);
  await assert.rejects(w.source.pairActivate({ confirmation: "AAAA" }), { code: "not-ready" });
  w.keeper.confirm({ pairingId: request.id, digits: started.code });
  assert.equal((await w.source.pairStatus()).state, "key");
  await assert.rejects(fs.stat(path.join(w.keeperData, "peers", "keys")), { code: "ENOENT" });
});

test("a cut link, a restarted keeper and a restarted source: the last copy stays readable and the next run finishes", async (t) => {
  const w = await world(t);
  await w.pair();
  await w.source.run(w.id);
  const before = await newest(await w.open());

  await write(w.data, "uploads/b-1-abc.png", crypto.randomBytes(MB));
  w.cut = (request) => request.url.includes("snapshots");
  await w.source.run(w.id);
  assert.equal((await w.destination()).lastError.code, "unreachable");
  let latest = await newest(await w.open());
  assert.equal(latest.name, before.name);

  w.cut = null;
  await w.restartKeeper();
  w.restartSource();
  const sent = w.received;
  await w.source.run(w.id);
  assert.equal((await w.destination()).lastError, null);
  assert.ok(w.received - sent < MB / 2, "the attachment that had arrived is not sent again");
  latest = await newest(await w.open());
  assert.notEqual(latest.name, before.name);
  assert.ok(latest.manifest.files.some((entry) => entry.p === "uploads/b-1-abc.png"));
});

test("revoked on the keeper: the source stops and says so; unpaired on the source: the keeper is told", async (t) => {
  const w = await world(t);
  await w.pair();
  await w.keeper.revoke(w.id);
  await w.source.run(w.id);
  let destination = await w.destination();
  assert.equal(destination.stopped, "revoked");
  assert.equal(destination.nextTryAt, null);

  await w.pair();
  const id = w.id;
  await w.stop();
  await w.source.unpair(id);
  const token = () => fs.readFile(path.join(w.data, "peers", "source.json"), "utf8").then((text) => JSON.parse(text).removed.length);
  assert.equal(await token(), 1);
  await w.restart(w.port);
  await w.source.tellRemoved();
  assert.equal(await token(), 0);
  assert.equal((await w.keeper.received()).find((item) => item.id === id).revoked, true);
});

test("a copy that is too old raises one alert a day, not while paused", async (t) => {
  let at = Date.now();
  const w = await world(t, { now: () => at });
  await w.pair();
  await w.source.alerts();
  assert.equal(w.alerts.length, 0);
  at += 25 * 3_600_000;
  await w.source.alerts();
  await w.source.alerts();
  assert.equal(w.alerts.length, 1);
  await w.source.pause(w.id, true);
  at += 25 * 3_600_000;
  await w.source.alerts();
  assert.equal(w.alerts.length, 1);
});

test("another machine at the keeper's address gets nothing, and the copy goes on once the keeper is back", async (t) => {
  const w = await world(t);
  await w.pair();
  await w.source.run(w.id);
  const port = w.port;
  await w.stop();
  const impostor = await w.impostor(port);
  assert.equal(await w.source.run(w.id), false);
  let destination = await w.destination();
  assert.equal(destination.lastError.code, "certificate-changed");
  assert.equal(destination.stopped, null);
  assert.ok(destination.nextTryAt);
  assert.equal(impostor.asked(), 0, "not one request reached it");
  await impostor.stop();
  await w.restart(port);
  assert.equal(await w.source.run(w.id), true);
});

test("unpairing while another machine answers keeps the removal to tell the keeper", async (t) => {
  const w = await world(t);
  await w.pair();
  const port = w.port;
  await w.stop();
  const impostor = await w.impostor(port);
  await w.source.unpair(w.id);
  const removed = async () => JSON.parse(await fs.readFile(path.join(w.data, "peers", "source.json"), "utf8")).removed.length;
  assert.equal(await removed(), 1);
  await impostor.stop();
  await w.restart(port);
  await w.source.tellRemoved();
  assert.equal(await removed(), 0);
});

test("the keeper is found again at a new address, by discovery or typed by the owner", async (t) => {
  let announced = [];
  const w = await world(t, { discover: async () => announced });
  await w.pair();
  await w.source.run(w.id);
  await w.stop();
  await w.restart(0);
  announced = [{ address: `127.0.0.1:${w.port}` }];
  assert.equal(await w.source.run(w.id), true);
  assert.equal((await w.destination()).addresses[0].port, w.port);
  announced = [];
  await w.stop();
  await w.restart(0);
  assert.equal(await w.source.run(w.id), false);
  const impostor = await w.impostor(0);
  await assert.rejects(w.source.setAddress(w.id, `127.0.0.1:${impostor.port}`), { code: "certificate-changed" });
  await w.source.setAddress(w.id, `127.0.0.1:${w.port}`);
  assert.equal(await w.source.run(w.id), true);
});

test("a ledger that cannot be read does not block the next copies", async (t) => {
  const w = await world(t);
  await w.pair();
  const ledger = path.join(w.data, "peers", "sent", `${w.id}.json`);
  await fs.rm(ledger);
  await fs.mkdir(ledger);
  await w.source.run(w.id).catch(() => {});
  assert.equal(w.source.progress, null);
});

test("what was sent is in the ledger before the run ends", async (t) => {
  const w = await world(t);
  await w.pair();
  let seen = null;
  w.cut = (request) => {
    if (request.url.includes("snapshots")) seen = readFileSync(path.join(w.data, "peers", "sent", `${w.id}.json`), "utf8");
    return false;
  };
  await w.source.run(w.id);
  assert.ok(Object.keys(JSON.parse(seen)).some((name) => name.startsWith("packs/")), "a killed sender still knows what it sent");
});

test("a failed key transfer can be tried again", async (t) => {
  const w = await world(t, { role: "takeover" });
  let failures = 1;
  w.cut = (request) => request.url.endsWith("/key") && failures-- > 0;
  await assert.rejects(w.pair(), { code: "unreachable" });
  const pending = await w.source.pairStatus();
  const status = await w.source.pairActivate({ confirmation: pending.recoveryKey.split("-")[pending.askGroup - 1] });
  assert.equal(status.destinations.length, 1);
});

test("an incomplete copy says how many files are missing, not that it is old", async (t) => {
  let at = Date.now();
  const w = await world(t, { now: () => at });
  await w.pair();
  await fs.chmod(path.join(w.data, "uploads", "a-1-abc.png"), 0o000);
  at += 25 * 3_600_000;
  await w.source.run(w.id);
  await w.source.alerts();
  assert.match(w.alerts[0].body, /1 file is missing/);
});

test("a damaged pack found by the weekly check is sent again", async (t) => {
  let at = Date.now();
  const w = await world(t, { now: () => at });
  await w.pair();
  await w.source.run(w.id);
  const file = await w.firstPack();
  const bytes = await fs.readFile(file);
  bytes[bytes.length >> 1] ^= 1;
  await fs.writeFile(file, bytes);
  at += 8 * 86_400_000;
  assert.equal(await w.source.run(w.id), false);
  assert.equal((await w.destination()).lastError.code, "damaged");
  assert.equal(await w.source.run(w.id), true);
  assert.deepEqual(await (await w.open()).check({ all: true, complete: true }), []);
});

test("a damaged version or repository header found by the weekly check does not fail every run after", async (t) => {
  let at = Date.now();
  const w = await world(t, { now: () => at });
  await w.pair();
  await w.source.run(w.id);
  const [pairing] = await w.keeper.pairings();
  const [name] = await fs.readdir(path.join(pairing.root, "snapshots"));
  // A second version that reads: the damaged one is the older.
  await write(w.data, "conversation-history/a.jsonl", "{\"n\":2}\n");
  await w.source.run(w.id);
  const file = path.join(pairing.root, "snapshots", name);
  const bytes = await fs.readFile(file);
  bytes[bytes.length >> 1] ^= 1;
  await fs.writeFile(file, bytes);
  await fs.appendFile(path.join(pairing.root, "repo.json"), "\n");
  // No hash for it (a sender killed before writing its list): only reading the version tells.
  const listed = path.join(w.data, "peers", "sent", `${w.id}.json`);
  const ledger = JSON.parse(await fs.readFile(listed, "utf8"));
  delete ledger[`snapshots/${name}`];
  await fs.writeFile(listed, JSON.stringify(ledger));
  at += 8 * 86_400_000;
  assert.equal(await w.source.run(w.id), false);
  assert.equal(await w.source.run(w.id), true, (await w.destination()).lastError?.message);
});
